/**
 * Pure helpers for the admin Locations page, the Office planner settings card and the admin
 * inbox office request item. No database, no Prisma, safe for client components.
 */
import type { AdminInboxItem } from "../admin-inbox";
import { UNASSIGNED_LOCATION_NAME } from "./office-points";
import {
  MAX_POINTS_PER_DAY,
  validateAdminNote,
  validateLocationName,
  validateOfficeName,
  validatePointsPerDay,
  type Validation,
} from "./office-validation";

export const OFFICE_REQUESTS_ADMIN_HREF = "/admin/locations";

/** Parse a points-per-day text field. Accepts digits only, then applies the 1 to 8 rule. */
export function parsePointsInput(text: string): Validation<number> {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Points per day must be a whole number from 1 to ${MAX_POINTS_PER_DAY}`,
    };
  }
  return validatePointsPerDay(Number(trimmed));
}

export type AdminOfficeRow = {
  id: string;
  name: string;
  locationId: string;
  active: boolean;
  /** Managed by the Office Presence sync: name, points and active are read-only. */
  synced?: boolean;
  /** Effective points per day (own value, else the location's). */
  pointsPerDay?: number;
  radiusMeters?: number | null;
  addressLabel?: string | null;
};
export type AdminLocationRow = {
  id: string;
  name: string;
  pointsPerDay: number;
  active: boolean;
  offices: AdminOfficeRow[];
};

/**
 * Active synced offices that still sit in the "Unassigned" holding location. An admin picks
 * their city once, and the sync never changes it afterwards.
 */
export function officesNeedingCity(
  locations: readonly AdminLocationRow[],
): Array<{ office: AdminOfficeRow; addressLabel: string | null }> {
  const result: Array<{ office: AdminOfficeRow; addressLabel: string | null }> = [];
  for (const location of locations) {
    if (location.name.trim().toLowerCase() !== UNASSIGNED_LOCATION_NAME.toLowerCase()) continue;
    for (const office of location.offices) {
      if (office.synced && office.active) {
        result.push({ office, addressLabel: office.addressLabel ?? null });
      }
    }
  }
  return result.sort((a, b) => a.office.name.localeCompare(b.office.name));
}

/** True when the office's name, points and active state come from Office Presence. */
export function isOfficeReadOnly(office: Pick<AdminOfficeRow, "synced">): boolean {
  return office.synced === true;
}

/** Short detail line for a synced office, e.g. "3 points per day, radius 150 m". */
export function describeSyncedOffice(office: AdminOfficeRow): string {
  const parts: string[] = [];
  if (office.pointsPerDay !== undefined) {
    parts.push(`${office.pointsPerDay} ${office.pointsPerDay === 1 ? "point" : "points"} per day`);
  }
  if (office.radiusMeters) parts.push(`radius ${office.radiusMeters} m`);
  return parts.join(", ");
}

/** "2 active of 3 offices" style count for the location header. */
export function describeOfficeCounts(offices: readonly { active: boolean }[]): string {
  const active = offices.filter((office) => office.active).length;
  const unit = offices.length === 1 ? "office" : "offices";
  return `${active} active of ${offices.length} ${unit}`;
}

/** Active locations first, then inactive, each group sorted by name. Does not mutate the input. */
export function sortLocationsForAdmin<T extends { name: string; active: boolean }>(
  locations: readonly T[],
): T[] {
  return [...locations].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** Group a flat office list under location ids. Offices whose location is unknown are dropped. */
export function groupOfficesByLocation<
  L extends { id: string },
  O extends { locationId: string },
>(locations: readonly L[], offices: readonly O[]): Array<L & { offices: O[] }> {
  const byLocation = new Map<string, O[]>();
  for (const office of offices) {
    const list = byLocation.get(office.locationId) ?? [];
    list.push(office);
    byLocation.set(office.locationId, list);
  }
  return locations.map((location) => ({
    ...location,
    offices: byLocation.get(location.id) ?? [],
  }));
}

export type ApproveFormInput = {
  mode: "existing" | "new";
  locationId: string;
  newLocationName: string;
  newLocationPoints: string;
  officeName: string;
  adminNote: string;
};

export type ApproveRequestBody = {
  action: "approve";
  locationId?: string;
  newLocation?: { name: string; pointsPerDay: number };
  officeName?: string;
  adminNote?: string;
};

/** Build the POST body for /api/admin/office-requests/[id] (approve). Exactly one location source. */
export function buildApproveRequestBody(input: ApproveFormInput): Validation<ApproveRequestBody> {
  const body: ApproveRequestBody = { action: "approve" };

  if (input.mode === "existing") {
    if (input.locationId.trim() === "") return { ok: false, error: "Choose a location" };
    body.locationId = input.locationId.trim();
  } else {
    const name = validateLocationName(input.newLocationName);
    if (!name.ok) return name;
    const points = parsePointsInput(input.newLocationPoints);
    if (!points.ok) return points;
    body.newLocation = { name: name.value, pointsPerDay: points.value };
  }

  if (input.officeName.trim() !== "") {
    const officeName = validateOfficeName(input.officeName);
    if (!officeName.ok) return officeName;
    body.officeName = officeName.value;
  }

  const note = validateAdminNote(input.adminNote);
  if (!note.ok) return note;
  if (note.value) body.adminNote = note.value;

  return { ok: true, value: body };
}

export type RejectRequestBody = { action: "reject"; adminNote?: string };

export function buildRejectRequestBody(adminNote: string): Validation<RejectRequestBody> {
  const note = validateAdminNote(adminNote);
  if (!note.ok) return note;
  return {
    ok: true,
    value: note.value ? { action: "reject", adminNote: note.value } : { action: "reject" },
  };
}

export type PlannerSettingsInput = {
  monthlyPointsTarget: number;
  pointsStartMonthKey: string;
  plannerReleasedToAll: boolean;
};

/** Validate the Office planner card and return the fields for PATCH /api/admin/config. */
export function buildPlannerSettingsPatch(
  input: PlannerSettingsInput,
): Validation<PlannerSettingsInput> {
  const target = input.monthlyPointsTarget;
  if (typeof target !== "number" || !Number.isInteger(target) || target < 1 || target > 31) {
    return { ok: false, error: "Monthly points target must be a whole number from 1 to 31" };
  }
  const month = input.pointsStartMonthKey.trim();
  if (month !== "") {
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    const monthNumber = match ? Number(match[2]) : 0;
    if (!match || monthNumber < 1 || monthNumber > 12) {
      return { ok: false, error: "Points start month must be a month like 2026-10, or empty" };
    }
  }
  return {
    ok: true,
    value: {
      monthlyPointsTarget: target,
      pointsStartMonthKey: month,
      plannerReleasedToAll: input.plannerReleasedToAll === true,
    },
  };
}

export type OfficeRequestInboxRow = {
  id: string;
  createdAt: Date;
  name: string;
  locationName: string;
  user: { id: string; email: string; name: string | null };
};

/** One admin inbox item for an open office request. Links to the Locations page. */
export function buildOfficeRequestInboxItem(row: OfficeRequestInboxRow): AdminInboxItem {
  return {
    id: row.id,
    kind: "office_request",
    label: "Office request",
    summary: `${row.name} (${row.locationName})`,
    userId: row.user.id,
    userName: row.user.name,
    userEmail: row.user.email,
    createdAt: row.createdAt.toISOString(),
    href: OFFICE_REQUESTS_ADMIN_HREF,
  };
}
