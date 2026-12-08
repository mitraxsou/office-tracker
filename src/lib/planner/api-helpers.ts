/**
 * Small glue shared by the /api/planner routes: feature flag plus session check, JSON body
 * parsing, and query string parsing. Business rules stay in the services and validators.
 */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { DEFAULT_TIMEZONE } from "@/lib/constants";
import { requirePlannerEnabled } from "./feature-flags";
import { isValidMonthKey } from "./plan-validation";

export type PlannerSessionUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

export type PlannerUserResult =
  | { ok: true; user: PlannerSessionUser; timezone: string }
  | { ok: false; response: NextResponse };

/**
 * Every planner user route starts here. The flag is checked first, so a route that is off
 * answers 404 even to a signed-out caller. Then the session is required.
 */
export async function requirePlannerUser(): Promise<PlannerUserResult> {
  const off = requirePlannerEnabled();
  if (off) return { ok: false, response: off };

  const user = await getCurrentUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { ok: true, user, timezone: user.timezone || DEFAULT_TIMEZONE };
}

export type JsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; response: NextResponse };

/** Read a JSON object body. Anything else (bad JSON, array, string, null) is a 400. */
export async function readJsonObject(request: Request): Promise<JsonBodyResult> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON" }, { status: 400 }),
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Send a JSON object" }, { status: 400 }),
    };
  }
  return { ok: true, body: parsed as Record<string, unknown> };
}

export function badRequest(error: string): NextResponse {
  return NextResponse.json({ error }, { status: 400 });
}

export function serviceFailure(result: { error: string; status: number }): NextResponse {
  return NextResponse.json({ error: result.error }, { status: result.status });
}

/** A required non-empty string field from a JSON body, trimmed. */
export function readRequiredString(
  body: Record<string, unknown>,
  key: string,
): string | null {
  const value = body[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** ?month=YYYY-MM. Missing means the default. Present but malformed is an error. */
export function parseMonthParam(
  raw: string | null,
  defaultMonth: string,
): { ok: true; month: string } | { ok: false; error: string } {
  if (raw === null || raw.trim() === "") return { ok: true, month: defaultMonth };
  const value = raw.trim();
  if (!isValidMonthKey(value)) return { ok: false, error: "Month must be in YYYY-MM format" };
  return { ok: true, month: value };
}

/** ?weekday=0..6. Returns null when missing, NaN-safe, and rejects non-integers. */
export function parseWeekdayParam(
  raw: string | null,
): { ok: true; weekday: number | null } | { ok: false; error: string } {
  if (raw === null || raw.trim() === "") return { ok: true, weekday: null };
  if (!/^\d$/.test(raw.trim())) {
    return { ok: false, error: "Weekday must be a number from 0 (Sunday) to 6 (Saturday)" };
  }
  const weekday = Number(raw.trim());
  if (weekday < 0 || weekday > 6) {
    return { ok: false, error: "Weekday must be a number from 0 (Sunday) to 6 (Saturday)" };
  }
  return { ok: true, weekday };
}

/** "soumitra.m@pwc.com" becomes "so***@pwc.com". Used for people the viewer does not follow. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at);
  return `${local.slice(0, Math.min(2, local.length))}***${domain}`;
}

/** The `entries` array of a day plan body. */
export function readEntriesArray(
  body: Record<string, unknown>,
): { ok: true; entries: Record<string, unknown>[] } | { ok: false; error: string } {
  const raw = body.entries;
  if (!Array.isArray(raw)) return { ok: false, error: "entries must be a list" };
  if (raw.length > 10) return { ok: false, error: "A day can have at most 10 entries" };
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "Each entry must be an object" };
    }
  }
  return { ok: true, entries: raw as Record<string, unknown>[] };
}
