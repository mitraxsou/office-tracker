/**
 * The single place an office's points per day are derived (no database, no Prisma, so it is
 * safe to import anywhere). An office with its own value (synced from Office Presence) wins;
 * otherwise the office takes its location's value.
 */

export type OfficeWithPoints = {
  pointsPerDay?: number | null;
  location: { pointsPerDay: number };
};

/** office.pointsPerDay ?? office.location.pointsPerDay. */
export function effectivePointsPerDay(office: OfficeWithPoints): number {
  return office.pointsPerDay ?? office.location.pointsPerDay;
}

/** externalSource value of an office managed by the Office Presence sync. */
export const OFFICE_PRESENCE_SOURCE = "office-presence";

/** Holding location for synced offices whose city could not be matched. Created on demand. */
export const UNASSIGNED_LOCATION_NAME = "Unassigned";

/** True for an office managed by the Office Presence sync (its name, points and active are read-only). */
export function isSyncedOffice(office: {
  externalSource?: string | null;
  externalId?: string | null;
}): boolean {
  return office.externalSource === OFFICE_PRESENCE_SOURCE && !!office.externalId;
}

/**
 * Why an admin edit of an office must be refused, or null when it is allowed. For a synced
 * office name, points and active are read-only (Office Presence owns them); only the city
 * (locationId) can be changed. No office has a manually editable points value.
 */
export function officeEditBlockedReason(
  office: { externalSource?: string | null; externalId?: string | null },
  edit: { name?: unknown; pointsPerDay?: unknown; active?: unknown },
): string | null {
  if (edit.pointsPerDay !== undefined) {
    return isSyncedOffice(office)
      ? "Points for a synced office come from Office Presence"
      : "Points per day are set on the location, not on the office";
  }
  if (!isSyncedOffice(office)) return null;
  if (edit.name !== undefined) return "The name of a synced office comes from Office Presence";
  if (edit.active !== undefined) {
    return "A synced office is activated or deactivated in Office Presence";
  }
  return null;
}

/**
 * Prisma select fragment for an office relation, for loaders that only need points.
 * Spread it into `office: { select: { ...OFFICE_POINTS_SELECT } }`.
 */
export const OFFICE_POINTS_SELECT = {
  pointsPerDay: true,
  location: { select: { pointsPerDay: true } },
} as const;
