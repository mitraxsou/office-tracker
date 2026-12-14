/**
 * Glue for the admin planner routes: admin check, JSON body, and the office request
 * approve/reject body parser. Rules stay in office-service and office-validation.
 */
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";

export type PlannerAdmin = NonNullable<Awaited<ReturnType<typeof requireAdmin>>>;

export type AdminResult =
  | { ok: true; admin: PlannerAdmin }
  | { ok: false; response: NextResponse };

export async function requirePlannerAdmin(): Promise<AdminResult> {
  const admin = await requireAdmin();
  if (!admin) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }
  return { ok: true, admin };
}

export const OFFICE_REQUEST_STATUS_FILTERS = ["open", "approved", "rejected", "all"] as const;
export type OfficeRequestStatusFilter = (typeof OFFICE_REQUEST_STATUS_FILTERS)[number];

/** ?status=... Missing means "open". */
export function parseOfficeRequestStatus(
  raw: string | null,
): { ok: true; status: OfficeRequestStatusFilter } | { ok: false; error: string } {
  if (raw === null || raw.trim() === "") return { ok: true, status: "open" };
  const value = raw.trim();
  if ((OFFICE_REQUEST_STATUS_FILTERS as readonly string[]).includes(value)) {
    return { ok: true, status: value as OfficeRequestStatusFilter };
  }
  return { ok: false, error: "status must be open, approved, rejected or all" };
}

export type OfficeRequestDecision =
  | {
      action: "approve";
      locationId?: string;
      newLocation?: { name: unknown; pointsPerDay: unknown };
      officeName?: unknown;
      adminNote?: unknown;
    }
  | { action: "reject"; adminNote?: unknown };

/** Parse the body of POST /api/admin/office-requests/[id]. */
export function parseOfficeRequestDecision(
  body: Record<string, unknown>,
): { ok: true; decision: OfficeRequestDecision } | { ok: false; error: string } {
  if (body.action === "reject") {
    return { ok: true, decision: { action: "reject", adminNote: body.adminNote } };
  }
  if (body.action !== "approve") {
    return { ok: false, error: 'action must be "approve" or "reject"' };
  }

  const locationId =
    typeof body.locationId === "string" && body.locationId.trim() !== ""
      ? body.locationId.trim()
      : undefined;
  if (body.locationId !== undefined && body.locationId !== null && !locationId) {
    return { ok: false, error: "Choose a location" };
  }

  let newLocation: { name: unknown; pointsPerDay: unknown } | undefined;
  if (body.newLocation !== undefined && body.newLocation !== null) {
    const raw = body.newLocation;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: "newLocation must be an object with a name and pointsPerDay" };
    }
    const record = raw as Record<string, unknown>;
    newLocation = { name: record.name, pointsPerDay: record.pointsPerDay ?? 1 };
  }

  if (locationId && newLocation) {
    return { ok: false, error: "Choose an existing location or a new one, not both" };
  }
  if (!locationId && !newLocation) {
    return { ok: false, error: "Choose a location for the new office" };
  }

  return {
    ok: true,
    decision: {
      action: "approve",
      locationId,
      newLocation,
      officeName: body.officeName,
      adminNote: body.adminNote,
    },
  };
}
