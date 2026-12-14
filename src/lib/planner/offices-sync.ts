/**
 * Office Presence office sync. Office Presence is the source of truth for an office's name,
 * position, radius and points per day. This module pulls its export, plans the change as a
 * pure function, and applies it. It never deletes an office, never creates a real city and
 * never changes the city (locationId) of an office that is already synced.
 *
 * Contract (read-only, server to server):
 *   GET {OFFICE_PRESENCE_URL}/api/cron/offices-export
 *   Authorization: Bearer {OFFICE_PRESENCE_EXPORT_SECRET}
 *   { ok: true, generatedAt, offices: [{ id, name, latitude, longitude, radiusMeters,
 *     pointsPerVisitDay, addressLabel, status, deletedAt, updatedAt }] }
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { logAuditEvent } from "../audit-log";
import {
  MAX_POINTS_PER_DAY,
  validateOfficeName,
  type Validation,
} from "./office-validation";
import type { ServiceResult } from "./office-service";
import {
  OFFICE_PRESENCE_SOURCE,
  UNASSIGNED_LOCATION_NAME,
  isSyncedOffice,
} from "./office-points";

export { OFFICE_PRESENCE_SOURCE, UNASSIGNED_LOCATION_NAME, isSyncedOffice };
export const DEFAULT_OFFICE_PRESENCE_URL = "https://office-presence-psi.vercel.app";
export const OFFICES_EXPORT_PATH = "/api/cron/offices-export";

export const FETCH_TIMEOUT_MS = 10_000;
/** Response size sanity cap (bytes). The real export is a few KB. */
export const MAX_RESPONSE_BYTES = 1_000_000;
/** Most offices accepted in one payload. */
export const MAX_INCOMING_OFFICES = 2_000;
const MAX_ID_LENGTH = 100;
const MAX_ADDRESS_LENGTH = 300;
const MAX_RADIUS_METERS = 100_000;
const MAX_REPORTED_SKIPS = 25;

function fail(error: string, status = 400): { ok: false; error: string; status: number } {
  return { ok: false, error, status };
}

/* ------------------------------------------------------------------ */
/* Parsing (pure)                                                       */
/* ------------------------------------------------------------------ */

export type PresenceOffice = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  pointsPerDay: number;
  addressLabel: string | null;
  /** true only for status "active" with no deletedAt. */
  active: boolean;
};

export type SkippedRow = { id: string | null; reason: string };

export type ParsedPresenceOffices = {
  offices: PresenceOffice[];
  skipped: SkippedRow[];
  /** Ids of rows that were present but unusable. A skipped office is never deactivated. */
  skippedIds: string[];
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseOneOffice(raw: unknown): Validation<PresenceOffice> & { id?: string | null } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "not an object", id: null };
  }
  const row = raw as Record<string, unknown>;
  const rawId = typeof row.id === "string" ? row.id.trim() : "";
  if (rawId === "" || rawId.length > MAX_ID_LENGTH) {
    return { ok: false, error: "missing or invalid id", id: null };
  }
  const id = rawId;
  const bad = (error: string) => ({ ok: false as const, error, id });

  if (row.status !== "active" && row.status !== "inactive") {
    return bad("status is not active or inactive");
  }
  if (row.deletedAt !== null && row.deletedAt !== undefined) {
    if (typeof row.deletedAt !== "string" || Number.isNaN(new Date(row.deletedAt).getTime())) {
      return bad("deletedAt is not a date");
    }
  }

  const name = validateOfficeName(row.name);
  if (!name.ok) return bad("invalid name");

  if (!isFiniteNumber(row.latitude) || row.latitude < -90 || row.latitude > 90) {
    return bad("latitude out of range");
  }
  if (!isFiniteNumber(row.longitude) || row.longitude < -180 || row.longitude > 180) {
    return bad("longitude out of range");
  }
  if (!isFiniteNumber(row.radiusMeters) || row.radiusMeters <= 0 || row.radiusMeters > MAX_RADIUS_METERS) {
    return bad("radiusMeters out of range");
  }
  const radiusMeters = Math.max(1, Math.round(row.radiusMeters));
  if (
    !isFiniteNumber(row.pointsPerVisitDay) ||
    !Number.isInteger(row.pointsPerVisitDay) ||
    row.pointsPerVisitDay < 1 ||
    row.pointsPerVisitDay > MAX_POINTS_PER_DAY
  ) {
    return bad(`pointsPerVisitDay must be a whole number from 1 to ${MAX_POINTS_PER_DAY}`);
  }

  let addressLabel: string | null = null;
  if (row.addressLabel !== null && row.addressLabel !== undefined) {
    if (typeof row.addressLabel !== "string") return bad("addressLabel is not text");
    const trimmed = row.addressLabel.trim().replace(/\s+/g, " ").slice(0, MAX_ADDRESS_LENGTH);
    addressLabel = trimmed === "" ? null : trimmed;
  }

  const deleted = row.deletedAt !== null && row.deletedAt !== undefined;
  return {
    ok: true,
    id,
    value: {
      id,
      name: name.value,
      latitude: row.latitude,
      longitude: row.longitude,
      radiusMeters,
      pointsPerDay: row.pointsPerVisitDay,
      addressLabel,
      active: row.status === "active" && !deleted,
    },
  };
}

/**
 * Strict parse of the Office Presence export. A bad payload as a whole is an error. A bad
 * row is skipped and reported, and never aborts the rest.
 */
export function parsePresenceOffices(json: unknown): Validation<ParsedPresenceOffices> {
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return { ok: false, error: "Office Presence returned an unexpected response" };
  }
  const body = json as Record<string, unknown>;
  if (body.ok !== true) {
    return { ok: false, error: "Office Presence did not report success" };
  }
  if (!Array.isArray(body.offices)) {
    return { ok: false, error: "Office Presence response has no offices list" };
  }
  if (body.offices.length > MAX_INCOMING_OFFICES) {
    return {
      ok: false,
      error: `Office Presence returned too many offices (more than ${MAX_INCOMING_OFFICES})`,
    };
  }

  const offices: PresenceOffice[] = [];
  const skipped: SkippedRow[] = [];
  const skippedIds = new Set<string>();
  const seen = new Set<string>();
  for (const raw of body.offices) {
    const parsed = parseOneOffice(raw);
    if (!parsed.ok) {
      skipped.push({ id: parsed.id ?? null, reason: parsed.error });
      if (parsed.id) skippedIds.add(parsed.id);
      continue;
    }
    if (seen.has(parsed.value.id)) {
      skipped.push({ id: parsed.value.id, reason: "duplicate id" });
      continue;
    }
    seen.add(parsed.value.id);
    offices.push(parsed.value);
  }
  // An id that is also valid elsewhere in the list is not "skipped" for deactivation purposes.
  for (const id of seen) skippedIds.delete(id);
  return { ok: true, value: { offices, skipped, skippedIds: [...skippedIds] } };
}

/* ------------------------------------------------------------------ */
/* City matching and planning (pure)                                    */
/* ------------------------------------------------------------------ */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole word, case-insensitive: "Pune" matches "Hinjewadi, Pune 411057" but not "Punekar". */
export function locationNameMatches(locationName: string, addressLabel: string): boolean {
  const name = locationName.trim();
  if (name === "") return false;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`,
    "iu",
  );
  return pattern.test(addressLabel);
}

export type SyncLocation = { id: string; name: string; active: boolean };

/**
 * The location for a new synced office. Exactly one active location name found in the
 * address wins. No match, or several, gives null (the caller uses "Unassigned").
 * The holding location itself is never a match target.
 */
export function matchLocationForAddress(
  addressLabel: string | null,
  locations: readonly SyncLocation[],
): SyncLocation | null {
  if (!addressLabel) return null;
  const matches = locations.filter(
    (location) =>
      location.active &&
      location.name.trim().toLowerCase() !== UNASSIGNED_LOCATION_NAME.toLowerCase() &&
      locationNameMatches(location.name, addressLabel),
  );
  return matches.length === 1 ? matches[0]! : null;
}

export type ExistingSyncOffice = {
  id: string;
  name: string;
  locationId: string;
  active: boolean;
  externalSource: string | null;
  externalId: string | null;
  pointsPerDay: number | null;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number | null;
  addressLabel: string | null;
};

export type OfficeSyncFields = {
  name: string;
  pointsPerDay: number;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  addressLabel: string | null;
};

export type OfficeSyncAction =
  | {
      kind: "create";
      externalId: string;
      name: string;
      /** null means the "Unassigned" holding location (created on demand when applying). */
      locationId: string | null;
      fields: OfficeSyncFields;
    }
  | {
      kind: "adopt";
      officeId: string;
      name: string;
      externalId: string;
      fields: OfficeSyncFields;
      active: boolean;
    }
  | {
      kind: "update" | "deactivate" | "reactivate";
      officeId: string;
      name: string;
      fields: Partial<OfficeSyncFields>;
      active?: boolean;
      reason?: string;
    }
  | { kind: "unchanged"; officeId: string; name: string }
  | { kind: "skipped"; externalId: string | null; name: string | null; reason: string };

export type OfficeSyncCounts = {
  create: number;
  update: number;
  adopt: number;
  deactivate: number;
  reactivate: number;
  unchanged: number;
  skipped: number;
};

export type OfficeSyncPlan = {
  actions: OfficeSyncAction[];
  counts: OfficeSyncCounts;
  /** Synced offices before this run, and how many of them are active. */
  existingSynced: number;
  existingSyncedActive: number;
  /** True when a created office needs the "Unassigned" holding location. */
  needsUnassigned: boolean;
};

function fieldsOf(office: PresenceOffice): OfficeSyncFields {
  return {
    name: office.name,
    pointsPerDay: office.pointsPerDay,
    latitude: office.latitude,
    longitude: office.longitude,
    radiusMeters: office.radiusMeters,
    addressLabel: office.addressLabel,
  };
}

function diffFields(existing: ExistingSyncOffice, incoming: OfficeSyncFields): Partial<OfficeSyncFields> {
  const diff: Partial<OfficeSyncFields> = {};
  if (existing.name !== incoming.name) diff.name = incoming.name;
  if (existing.pointsPerDay !== incoming.pointsPerDay) diff.pointsPerDay = incoming.pointsPerDay;
  if (existing.latitude !== incoming.latitude) diff.latitude = incoming.latitude;
  if (existing.longitude !== incoming.longitude) diff.longitude = incoming.longitude;
  if (existing.radiusMeters !== incoming.radiusMeters) diff.radiusMeters = incoming.radiusMeters;
  if (existing.addressLabel !== incoming.addressLabel) diff.addressLabel = incoming.addressLabel;
  return diff;
}

/**
 * Pure plan. Matching order for each incoming office: an already synced office with the same
 * external id; else a manual (unlinked) office with the same name when exactly one exists
 * (adopt, keeps its city); else create. Synced offices that Office Presence no longer lists
 * (and did not list as an unusable row) are deactivated. Nothing is ever deleted.
 */
export function planOfficesSync(
  existing: readonly ExistingSyncOffice[],
  locations: readonly SyncLocation[],
  incoming: readonly PresenceOffice[],
  options: { skippedIds?: readonly string[] } = {},
): OfficeSyncPlan {
  const skippedIds = new Set(options.skippedIds ?? []);
  const synced = existing.filter(isSyncedOffice);
  const byExternalId = new Map(synced.map((office) => [office.externalId!, office]));
  const unlinked = existing.filter((office) => !office.externalSource && !office.externalId);
  const adoptedOfficeIds = new Set<string>();
  const incomingIds = new Set(incoming.map((office) => office.id));

  const actions: OfficeSyncAction[] = [];
  let needsUnassigned = false;

  for (const office of incoming) {
    const fields = fieldsOf(office);
    const match = byExternalId.get(office.id);

    if (match) {
      const diff = diffFields(match, fields);
      const hasDiff = Object.keys(diff).length > 0;
      if (office.active !== match.active) {
        actions.push({
          kind: office.active ? "reactivate" : "deactivate",
          officeId: match.id,
          name: office.name,
          fields: diff,
          active: office.active,
          reason: office.active ? undefined : "inactive or deleted in Office Presence",
        });
      } else if (hasDiff) {
        actions.push({ kind: "update", officeId: match.id, name: office.name, fields: diff });
      } else {
        actions.push({ kind: "unchanged", officeId: match.id, name: office.name });
      }
      continue;
    }

    if (!office.active) {
      actions.push({
        kind: "skipped",
        externalId: office.id,
        name: office.name,
        reason: "inactive in Office Presence, not imported",
      });
      continue;
    }

    const sameName = unlinked.filter(
      (candidate) =>
        !adoptedOfficeIds.has(candidate.id) &&
        candidate.name.trim().toLowerCase() === office.name.toLowerCase(),
    );
    if (sameName.length === 1) {
      const target = sameName[0]!;
      adoptedOfficeIds.add(target.id);
      actions.push({
        kind: "adopt",
        officeId: target.id,
        name: office.name,
        externalId: office.id,
        fields,
        active: true,
      });
      continue;
    }

    const location = matchLocationForAddress(office.addressLabel, locations);
    if (!location) needsUnassigned = true;
    actions.push({
      kind: "create",
      externalId: office.id,
      name: office.name,
      locationId: location ? location.id : null,
      fields,
    });
  }

  for (const office of synced) {
    if (incomingIds.has(office.externalId!) || skippedIds.has(office.externalId!)) continue;
    if (!office.active) {
      actions.push({ kind: "unchanged", officeId: office.id, name: office.name });
      continue;
    }
    actions.push({
      kind: "deactivate",
      officeId: office.id,
      name: office.name,
      fields: {},
      active: false,
      reason: "missing from Office Presence",
    });
  }

  const counts: OfficeSyncCounts = {
    create: 0,
    update: 0,
    adopt: 0,
    deactivate: 0,
    reactivate: 0,
    unchanged: 0,
    skipped: 0,
  };
  for (const action of actions) counts[action.kind] += 1;

  return {
    actions,
    counts,
    existingSynced: synced.length,
    existingSyncedActive: synced.filter((office) => office.active).length,
    needsUnassigned,
  };
}

/**
 * Safety checks before writing. Returns an error message when the apply must be refused
 * without force: Office Presence sent no usable offices while synced offices exist, or more
 * than half of the currently active synced offices would be deactivated.
 */
export function evaluateGuardrails(
  plan: OfficeSyncPlan,
  incomingCount: number,
): { ok: true } | { ok: false; message: string } {
  if (incomingCount === 0 && plan.existingSynced > 0) {
    return {
      ok: false,
      message: `Office Presence returned no usable offices but ${plan.existingSynced} synced offices exist. Nothing was changed. Use force to apply anyway.`,
    };
  }
  if (plan.existingSyncedActive > 0 && plan.counts.deactivate * 2 > plan.existingSyncedActive) {
    return {
      ok: false,
      message: `This would deactivate ${plan.counts.deactivate} of ${plan.existingSyncedActive} active synced offices (more than half). Nothing was changed. Use force to apply anyway.`,
    };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Fetch (env at call time, mockable fetch)                             */
/* ------------------------------------------------------------------ */

export type EnvLike = Record<string, string | undefined>;

export function isOfficePresenceConfigured(env: EnvLike = process.env): boolean {
  return !!env.OFFICE_PRESENCE_EXPORT_SECRET?.trim();
}

/** The export URL, from env only. https required (http only for localhost development). */
export function resolveExportUrl(env: EnvLike = process.env): Validation<string> {
  const base = (env.OFFICE_PRESENCE_URL?.trim() || DEFAULT_OFFICE_PRESENCE_URL).replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(`${base}${OFFICES_EXPORT_PATH}`);
  } catch {
    return { ok: false, error: "OFFICE_PRESENCE_URL is not a valid URL" };
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    return { ok: false, error: "OFFICE_PRESENCE_URL must use https" };
  }
  return { ok: true, value: url.toString() };
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type PresenceFetchResult =
  | { status: "not_configured" }
  | { status: "ok"; json: unknown }
  | { status: "error"; error: string };

async function readCappedText(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!response.body) {
    const text = await response.text();
    return text.length > maxBytes ? null : text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/**
 * Fetch the export. Env is read here, at call time. No secret means "not configured" with no
 * network call. 10 second timeout, no redirects (the bearer token must not travel), size cap.
 * Errors never include the secret.
 */
export async function fetchPresenceExport(
  options: { env?: EnvLike; fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<PresenceFetchResult> {
  const env = options.env ?? process.env;
  const secret = env.OFFICE_PRESENCE_EXPORT_SECRET?.trim();
  if (!secret) return { status: "not_configured" };

  const url = resolveExportUrl(env);
  if (!url.ok) return { status: "error", error: url.error };

  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url.value, {
      method: "GET",
      headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      signal: controller.signal,
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) {
      return { status: "error", error: `Office Presence returned HTTP ${response.status}` };
    }
    const text = await readCappedText(response, MAX_RESPONSE_BYTES);
    if (text === null) {
      return { status: "error", error: "Office Presence response is too large" };
    }
    try {
      return { status: "ok", json: JSON.parse(text) };
    } catch {
      return { status: "error", error: "Office Presence returned invalid JSON" };
    }
  } catch (error) {
    if (controller.signal.aborted) {
      return { status: "error", error: "Office Presence did not answer within 10 seconds" };
    }
    const name = error instanceof Error ? error.name : "Error";
    return { status: "error", error: `Could not reach Office Presence (${name})` };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Run (orchestration with injectable dependencies)                     */
/* ------------------------------------------------------------------ */

export type OfficesSyncSource = "admin" | "cron";

export type OfficesSyncStatus =
  | "not_configured"
  | "dry_run"
  | "applied"
  | "aborted"
  | "fetch_failed";

export type OfficesSyncReport = {
  status: OfficesSyncStatus;
  message: string;
  dryRun: boolean;
  forced: boolean;
  counts: OfficeSyncCounts | null;
  skipped: SkippedRow[];
  needsCity: number;
  generatedAt: string | null;
  /** Human readable lines for Preview (capped). */
  changes: string[];
};

export type OfficesSyncDeps = {
  fetchExport: () => Promise<PresenceFetchResult>;
  loadState: () => Promise<{ offices: ExistingSyncOffice[]; locations: SyncLocation[] }>;
  applyPlan: (plan: OfficeSyncPlan, now: Date) => Promise<{ unassignedCreated: boolean }>;
  record: (entry: {
    status: OfficesSyncStatus;
    source: OfficesSyncSource;
    report: OfficesSyncReport;
  }) => Promise<void>;
  now: () => Date;
};

const MAX_REPORTED_CHANGES = 60;

export function describePlanChanges(plan: OfficeSyncPlan): string[] {
  const lines: string[] = [];
  for (const action of plan.actions) {
    if (action.kind === "unchanged" || action.kind === "skipped") continue;
    switch (action.kind) {
      case "create":
        lines.push(
          `Create ${action.name} (${action.locationId ? "city matched" : "Needs a city"}, ${action.fields.pointsPerDay} pts)`,
        );
        break;
      case "adopt":
        lines.push(`Adopt existing office ${action.name} (${action.fields.pointsPerDay} pts)`);
        break;
      case "update":
        lines.push(`Update ${action.name}: ${Object.keys(action.fields).join(", ")}`);
        break;
      case "deactivate":
        lines.push(`Deactivate ${action.name}${action.reason ? ` (${action.reason})` : ""}`);
        break;
      case "reactivate":
        lines.push(`Reactivate ${action.name}`);
        break;
    }
  }
  if (lines.length > MAX_REPORTED_CHANGES) {
    const extra = lines.length - MAX_REPORTED_CHANGES;
    return [...lines.slice(0, MAX_REPORTED_CHANGES), `...and ${extra} more`];
  }
  return lines;
}

function summarizeCounts(counts: OfficeSyncCounts): string {
  return (
    `${counts.create} new, ${counts.update} updated, ${counts.adopt} adopted, ` +
    `${counts.deactivate} deactivated, ${counts.reactivate} reactivated, ` +
    `${counts.unchanged} unchanged, ${counts.skipped} skipped`
  );
}

/**
 * Fetch, plan, check guardrails and (unless dryRun) apply. A dry run never writes. Failures
 * come back as ServiceResult errors (502 for Office Presence problems, 409 for a refused
 * apply). "Not configured" is a normal, successful result with no network call.
 *
 * This does not look at DISABLE_CRON_JOBS: scheduled runs reach it through runCronJob, which
 * holds that guard, while an admin pressing Preview or Sync now is an explicit action.
 */
export async function runOfficesSyncWith(
  deps: OfficesSyncDeps,
  options: { dryRun?: boolean; force?: boolean; source?: OfficesSyncSource } = {},
): Promise<ServiceResult<{ report: OfficesSyncReport }>> {
  const dryRun = options.dryRun === true;
  const forced = options.force === true && !dryRun;
  const source = options.source ?? "admin";
  const base = { dryRun, forced, counts: null, skipped: [], needsCity: 0, generatedAt: null, changes: [] };

  const recordSafely = async (status: OfficesSyncStatus, report: OfficesSyncReport) => {
    // Dry runs and "not configured" never write anything, not even an audit row.
    if (dryRun || status === "not_configured") return;
    try {
      await deps.record({ status, source, report });
    } catch (error) {
      console.error("[offices-sync] could not record the run", error);
    }
  };

  const fetched = await deps.fetchExport();
  if (fetched.status === "not_configured") {
    return {
      ok: true,
      report: {
        ...base,
        status: "not_configured",
        message: "Office Presence sync is not configured (OFFICE_PRESENCE_EXPORT_SECRET is not set).",
      },
    };
  }
  if (fetched.status === "error") {
    await recordSafely("fetch_failed", {
      ...base,
      status: "fetch_failed",
      message: fetched.error,
    });
    return fail(fetched.error, 502);
  }

  const parsed = parsePresenceOffices(fetched.json);
  if (!parsed.ok) {
    await recordSafely("fetch_failed", { ...base, status: "fetch_failed", message: parsed.error });
    return fail(parsed.error, 502);
  }
  const generatedAt =
    typeof (fetched.json as { generatedAt?: unknown }).generatedAt === "string"
      ? (fetched.json as { generatedAt: string }).generatedAt.slice(0, 40)
      : null;

  const state = await deps.loadState();
  const plan = planOfficesSync(state.offices, state.locations, parsed.value.offices, {
    skippedIds: parsed.value.skippedIds,
  });
  const skipped = [
    ...parsed.value.skipped,
    ...plan.actions
      .filter((a): a is Extract<OfficeSyncAction, { kind: "skipped" }> => a.kind === "skipped")
      .map((a) => ({ id: a.externalId, reason: a.reason })),
  ].slice(0, MAX_REPORTED_SKIPS);
  const counts = { ...plan.counts, skipped: plan.counts.skipped + parsed.value.skipped.length };
  const needsCityBefore = state.offices.filter(
    (office) =>
      isSyncedOffice(office) &&
      office.active &&
      state.locations.some(
        (location) =>
          location.id === office.locationId &&
          location.name.trim().toLowerCase() === UNASSIGNED_LOCATION_NAME.toLowerCase(),
      ),
  ).length;
  const needsCity =
    needsCityBefore + plan.actions.filter((a) => a.kind === "create" && a.locationId === null).length;
  const common = { dryRun, forced, counts, skipped, needsCity, generatedAt, changes: describePlanChanges(plan) };

  if (dryRun) {
    return {
      ok: true,
      report: {
        ...common,
        status: "dry_run",
        message: `Preview only, nothing was written: ${summarizeCounts(counts)}.`,
      },
    };
  }

  const guard = evaluateGuardrails(plan, parsed.value.offices.length);
  if (!guard.ok && !forced) {
    const report: OfficesSyncReport = { ...common, status: "aborted", message: guard.message };
    await recordSafely("aborted", report);
    return fail(guard.message, 409);
  }

  const now = deps.now();
  await deps.applyPlan(plan, now);
  const report: OfficesSyncReport = {
    ...common,
    status: "applied",
    message: `Synced: ${summarizeCounts(counts)}.${!guard.ok ? " Guardrail overridden with force." : ""}`,
  };
  await recordSafely("applied", report);
  return { ok: true, report };
}

/* ------------------------------------------------------------------ */
/* Prisma-backed pieces                                                 */
/* ------------------------------------------------------------------ */

async function loadState(): Promise<{ offices: ExistingSyncOffice[]; locations: SyncLocation[] }> {
  const [offices, locations] = await Promise.all([
    prisma.office.findMany({
      select: {
        id: true,
        name: true,
        locationId: true,
        active: true,
        externalSource: true,
        externalId: true,
        pointsPerDay: true,
        latitude: true,
        longitude: true,
        radiusMeters: true,
        addressLabel: true,
      },
    }),
    prisma.location.findMany({ select: { id: true, name: true, active: true } }),
  ]);
  return { offices, locations };
}

/** The "Unassigned" holding location, created on demand (active, 1 point per day). */
async function ensureUnassignedLocation(): Promise<string> {
  const find = () =>
    prisma.location.findFirst({
      where: { name: { equals: UNASSIGNED_LOCATION_NAME, mode: "insensitive" } },
      select: { id: true, active: true },
    });
  const existing = await find();
  if (existing) {
    if (!existing.active) {
      await prisma.location.update({ where: { id: existing.id }, data: { active: true } });
    }
    return existing.id;
  }
  try {
    const created = await prisma.location.create({
      data: { name: UNASSIGNED_LOCATION_NAME, pointsPerDay: 1, active: true },
      select: { id: true },
    });
    return created.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await find();
      if (raced) return raced.id;
    }
    throw error;
  }
}

async function applyPlan(
  plan: OfficeSyncPlan,
  now: Date,
): Promise<{ unassignedCreated: boolean }> {
  const unassignedId = plan.needsUnassigned ? await ensureUnassignedLocation() : null;
  const ops: Prisma.PrismaPromise<unknown>[] = [];

  for (const action of plan.actions) {
    switch (action.kind) {
      case "create":
        ops.push(
          prisma.office.create({
            data: {
              name: action.fields.name,
              locationId: action.locationId ?? unassignedId!,
              active: true,
              externalSource: OFFICE_PRESENCE_SOURCE,
              externalId: action.externalId,
              pointsPerDay: action.fields.pointsPerDay,
              latitude: action.fields.latitude,
              longitude: action.fields.longitude,
              radiusMeters: action.fields.radiusMeters,
              addressLabel: action.fields.addressLabel,
              syncedAt: now,
            },
          }),
        );
        break;
      case "adopt":
        // The city (locationId) of the adopted office is kept.
        ops.push(
          prisma.office.update({
            where: { id: action.officeId },
            data: {
              name: action.fields.name,
              active: action.active,
              externalSource: OFFICE_PRESENCE_SOURCE,
              externalId: action.externalId,
              pointsPerDay: action.fields.pointsPerDay,
              latitude: action.fields.latitude,
              longitude: action.fields.longitude,
              radiusMeters: action.fields.radiusMeters,
              addressLabel: action.fields.addressLabel,
              syncedAt: now,
            },
          }),
        );
        break;
      case "update":
      case "deactivate":
      case "reactivate":
        // Never touches locationId.
        ops.push(
          prisma.office.update({
            where: { id: action.officeId },
            data: {
              ...action.fields,
              ...(action.active === undefined ? {} : { active: action.active }),
              syncedAt: now,
            },
          }),
        );
        break;
      default:
        break;
    }
  }

  if (ops.length > 0) await prisma.$transaction(ops);
  return { unassignedCreated: unassignedId !== null };
}

async function recordRun(
  actorId: string | null,
  entry: { status: OfficesSyncStatus; source: OfficesSyncSource; report: OfficesSyncReport },
): Promise<void> {
  // The audit log needs a real user as actor. Scheduled runs use the first admin, like the
  // heartbeat purge. With no admin there is nothing to attach to, so the run is not recorded.
  let actor = actorId;
  if (!actor) {
    const admin = await prisma.user.findFirst({ where: { role: "admin" }, select: { id: true } });
    actor = admin?.id ?? null;
  }
  if (!actor) return;
  await logAuditEvent({
    actorId: actor,
    action: "offices_sync",
    details: {
      status: entry.status,
      source: entry.source,
      forced: entry.report.forced,
      message: entry.report.message.slice(0, 300),
      counts: entry.report.counts,
      needsCity: entry.report.needsCity,
      skipped: entry.report.skipped.length,
      generatedAt: entry.report.generatedAt,
    },
  });
}

function defaultDeps(actorId: string | null): OfficesSyncDeps {
  return {
    fetchExport: () => fetchPresenceExport(),
    loadState,
    applyPlan,
    record: (entry) => recordRun(actorId, entry),
    now: () => new Date(),
  };
}

/** Admin entry point (Preview and Sync now). Not guarded by DISABLE_CRON_JOBS. */
export async function runOfficesSync(params: {
  adminId: string;
  dryRun?: boolean;
  force?: boolean;
}): Promise<ServiceResult<{ report: OfficesSyncReport }>> {
  return runOfficesSyncWith(defaultDeps(params.adminId), {
    dryRun: params.dryRun,
    force: params.force,
    source: "admin",
  });
}

/**
 * Scheduled entry point, called from the agent-alerts job. Throws on failure so the caller
 * can report it, and returns a compact summary for the cron result otherwise.
 */
export async function runOfficesSyncScheduled(): Promise<Record<string, unknown>> {
  const result = await runOfficesSyncWith(defaultDeps(null), { source: "cron" });
  if (!result.ok) throw new Error(result.error);
  const { report } = result;
  return {
    status: report.status,
    message: report.message,
    counts: report.counts,
    needsCity: report.needsCity,
  };
}

export type OfficesSyncLastRun = {
  at: string;
  source: string;
  status: string;
  message: string;
  counts: OfficeSyncCounts | null;
  needsCity: number;
  actorEmail: string | null;
};

/** The latest recorded apply attempt, read back from the audit log. */
export async function getOfficesSyncStatus(
  env: EnvLike = process.env,
): Promise<{ configured: boolean; lastRun: OfficesSyncLastRun | null }> {
  const row = await prisma.auditLog.findFirst({
    where: { action: "offices_sync" },
    orderBy: { createdAt: "desc" },
    include: { actor: { select: { email: true } } },
  });
  return { configured: isOfficePresenceConfigured(env), lastRun: row ? toLastRun(row) : null };
}

export function toLastRun(row: {
  createdAt: Date;
  details: string | null;
  actor?: { email: string } | null;
}): OfficesSyncLastRun {
  let details: Record<string, unknown> = {};
  try {
    details = row.details ? (JSON.parse(row.details) as Record<string, unknown>) : {};
  } catch {
    details = {};
  }
  return {
    at: row.createdAt.toISOString(),
    source: typeof details.source === "string" ? details.source : "unknown",
    status: typeof details.status === "string" ? details.status : "unknown",
    message: typeof details.message === "string" ? details.message : "",
    counts:
      details.counts && typeof details.counts === "object"
        ? (details.counts as OfficeSyncCounts)
        : null,
    needsCity: typeof details.needsCity === "number" ? details.needsCity : 0,
    actorEmail: row.actor?.email ?? null,
  };
}
