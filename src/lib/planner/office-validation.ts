/**
 * Pure validators and labels for locations and offices (no database, no Prisma).
 * Safe to import from client components.
 */

export const MAX_LOCATION_NAME_LENGTH = 80;
export const MAX_OFFICE_NAME_LENGTH = 120;
export const MAX_POINTS_PER_DAY = 8;
export const MAX_ADMIN_NOTE_LENGTH = 300;

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

export function validateLocationName(value: unknown): Validation<string> {
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, error: "Enter a location name" };
  }
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length > MAX_LOCATION_NAME_LENGTH) {
    return { ok: false, error: `Location name must be at most ${MAX_LOCATION_NAME_LENGTH} characters` };
  }
  return { ok: true, value: name };
}

export function validateOfficeName(value: unknown): Validation<string> {
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, error: "Enter an office name" };
  }
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length > MAX_OFFICE_NAME_LENGTH) {
    return { ok: false, error: `Office name must be at most ${MAX_OFFICE_NAME_LENGTH} characters` };
  }
  return { ok: true, value: name };
}

export function validatePointsPerDay(value: unknown): Validation<number> {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_POINTS_PER_DAY
  ) {
    return {
      ok: false,
      error: `Points per day must be a whole number from 1 to ${MAX_POINTS_PER_DAY}`,
    };
  }
  return { ok: true, value };
}

export function validateAdminNote(value: unknown): Validation<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: "Note must be text" };
  const note = value.trim();
  if (note.length > MAX_ADMIN_NOTE_LENGTH) {
    return { ok: false, error: `Note must be at most ${MAX_ADMIN_NOTE_LENGTH} characters` };
  }
  return { ok: true, value: note === "" ? null : note };
}

/** "Pune, 4 points per day" / "Kolkata, 1 point per day". */
export function formatLocationPointsLabel(locationName: string, pointsPerDay: number): string {
  const unit = pointsPerDay === 1 ? "point" : "points";
  return `${locationName}, ${pointsPerDay} ${unit} per day`;
}

export type OfficeLocationGroup = {
  id: string;
  name: string;
  pointsPerDay: number;
  /** pointsPerDay is the office's effective points (own value, else the location's). */
  offices: Array<{ id: string; name: string; pointsPerDay?: number }>;
};

/** Locations that have at least one office, for selectors. */
export function selectableLocationGroups(
  groups: readonly OfficeLocationGroup[],
): OfficeLocationGroup[] {
  return groups.filter((group) => group.offices.length > 0);
}

export function groupHasOffice(groups: readonly OfficeLocationGroup[], officeId: string): boolean {
  return groups.some((group) => group.offices.some((office) => office.id === officeId));
}
