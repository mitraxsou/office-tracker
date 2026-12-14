/**
 * Pure helpers for effective-dated base office history (no database, no Prisma).
 * The history entry shape matches BaseOfficeEntry in src/lib/compliance-points.ts.
 */
import { dayKeyInTimezone } from "../timezone-dates";
import { resolveDayOffice, type BaseOfficeEntry } from "../compliance-points";
import { effectivePointsPerDay, type OfficeWithPoints } from "./office-points";

export type { BaseOfficeEntry };

/**
 * A base office change applies from the day it is made, in the user's timezone.
 * It is never backdated.
 */
export function baseOfficeEffectiveFrom(timezone: string, now: Date = new Date()): string {
  return dayKeyInTimezone(now, timezone);
}

export type BaseOfficeRowLike = {
  officeId: string;
  effectiveFrom: string;
  createdAt?: Date | string | null;
  office: OfficeWithPoints;
};

/** Order by effectiveFrom, then createdAt, so the later row wins on a tie. */
export function toBaseOfficeHistory(rows: readonly BaseOfficeRowLike[]): BaseOfficeEntry[] {
  const time = (value: Date | string | null | undefined) =>
    value ? new Date(value).getTime() : 0;
  return [...rows]
    .sort((a, b) => {
      if (a.effectiveFrom !== b.effectiveFrom) return a.effectiveFrom < b.effectiveFrom ? -1 : 1;
      return time(a.createdAt) - time(b.createdAt);
    })
    .map((row) => ({
      officeId: row.officeId,
      pointsPerDay: effectivePointsPerDay(row.office),
      effectiveFrom: row.effectiveFrom,
    }));
}

/** The base office effective on dayKey, or null when the user had none yet. */
export function currentFromHistory(
  history: readonly BaseOfficeEntry[],
  dayKey: string,
): BaseOfficeEntry | null {
  let best: BaseOfficeEntry | null = null;
  for (const entry of history) {
    if (entry.effectiveFrom > dayKey) continue;
    if (best === null || entry.effectiveFrom >= best.effectiveFrom) best = entry;
  }
  return best;
}

/** Points a day earns from the base office alone (same rule as resolveDayOffice). */
export function basePointsOnDay(history: readonly BaseOfficeEntry[], dayKey: string): number | null {
  const resolved = resolveDayOffice(dayKey, null, history);
  return resolved ? resolved.pointsPerDay : null;
}
