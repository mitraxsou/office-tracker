/**
 * Pure recommendation engine for the next working day. No database, no network, no clock,
 * no randomness: the same input always gives the same output.
 *
 * Times are local HH:MM strings in the user's timezone. The engine never converts zones.
 */

export type PlanSlot = "morning" | "afternoon" | "evening" | "night" | "flexible";

export type PlannedEntry = {
  userId: string;
  officeId: string;
  /** Location name, for example "Pune". Used as the office label when officeName is missing. */
  locationName: string;
  /** Optional display name of the office, for example "Pune Tower A". */
  officeName?: string;
  slot: PlanSlot;
  /** Local HH:MM. A custom range needs both values and end after start. */
  startTime?: string | null;
  endTime?: string | null;
};

export type FollowerContext = {
  /** Plans from these users are considered. */
  followedUserIds?: readonly string[];
  /** Plans at these locations are considered (case-insensitive match on locationName). */
  subscribedLocationNames?: readonly string[];
  /** The viewer is never counted as their own colleague. */
  excludeUserId?: string;
};

export type Confidence = "low" | "medium" | "high";

export type RecommendationResult = {
  bestWindow: { start: string; end: string } | null;
  /** Distinct people with a plan that day. */
  headcount: number;
  /** Distinct people per office, sorted by count descending then name ascending. */
  perOffice: Array<{ officeName: string; count: number }>;
  confidence: Confidence;
};

/** Minutes in a bucket. The day is split into 48 buckets. */
export const BUCKET_MINUTES = 30;
export const BUCKETS_PER_DAY = (24 * 60) / BUCKET_MINUTES;

/**
 * Slot presets as local HH:MM windows. The end is exclusive, except night which ends at
 * 23:59 (the last minute of the day).
 *
 *   morning   08:00-12:00
 *   afternoon 12:00-16:00
 *   evening   16:00-20:00
 *   night     20:00-23:59
 *
 * "flexible" has no preset window. See FLEXIBLE_ASSUMED_WINDOW.
 */
export const SLOT_WINDOWS: Readonly<
  Record<Exclude<PlanSlot, "flexible">, { start: string; end: string }>
> = {
  morning: { start: "08:00", end: "12:00" },
  afternoon: { start: "12:00", end: "16:00" },
  evening: { start: "16:00", end: "20:00" },
  night: { start: "20:00", end: "23:59" },
};

/** A plan with no time at all is spread over this window at half weight. */
export const FLEXIBLE_ASSUMED_WINDOW = { start: "09:00", end: "18:00" } as const;

/** Weight of a plan that has a slot preset or a custom range. */
export const TIMED_WEIGHT = 1;
/** Weight of a plan with no time (slot "flexible" and no custom range). */
export const UNTIMED_WEIGHT = 0.5;

/**
 * Best window: contiguous buckets at or above this share of the peak bucket value.
 * Among such runs the one with the largest total weight wins, ties go to the earliest.
 */
export const BEST_WINDOW_PEAK_SHARE = 0.75;

/**
 * Confidence rules (peak is the highest bucket total):
 * - high:   peak >= 3 and at least half of the people gave a time
 * - medium: peak >= 2
 * - low:    otherwise, and always low when nobody has a plan
 */
export const HIGH_CONFIDENCE_MIN_PEAK = 3;
export const MEDIUM_CONFIDENCE_MIN_PEAK = 2;
export const HIGH_CONFIDENCE_MIN_TIMED_SHARE = 0.5;

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Minutes since midnight for a valid HH:MM, else null. */
export function parseTimeToMinutes(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const match = TIME_PATTERN.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Format minutes since midnight as HH:MM. 1440 or more becomes 23:59. */
export function formatMinutes(minutes: number): string {
  if (minutes >= 24 * 60) return "23:59";
  const safe = Math.max(0, Math.floor(minutes));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

type EntryWindow = { startMinute: number; endMinute: number; weight: number; timed: boolean };

function slotWindowMinutes(slot: PlanSlot): { startMinute: number; endMinute: number } | null {
  if (slot === "flexible") return null;
  const preset = SLOT_WINDOWS[slot];
  if (!preset) return null;
  const startMinute = parseTimeToMinutes(preset.start);
  const endMinute = parseTimeToMinutes(preset.end);
  if (startMinute === null || endMinute === null) return null;
  // Night ends at 23:59, treat as the end of the day.
  return { startMinute, endMinute: endMinute >= 23 * 60 + 59 ? 24 * 60 : endMinute };
}

/** Window and weight of one planned entry. */
export function entryWindow(entry: PlannedEntry): EntryWindow {
  const start = parseTimeToMinutes(entry.startTime);
  const end = parseTimeToMinutes(entry.endTime);
  if (start !== null && end !== null && end > start) {
    return { startMinute: start, endMinute: end, weight: TIMED_WEIGHT, timed: true };
  }
  const preset = slotWindowMinutes(entry.slot);
  if (preset) {
    return { ...preset, weight: TIMED_WEIGHT, timed: true };
  }
  return {
    startMinute: parseTimeToMinutes(FLEXIBLE_ASSUMED_WINDOW.start) ?? 9 * 60,
    endMinute: parseTimeToMinutes(FLEXIBLE_ASSUMED_WINDOW.end) ?? 18 * 60,
    weight: UNTIMED_WEIGHT,
    timed: false,
  };
}

function entryMatchesContext(entry: PlannedEntry, context: FollowerContext | undefined): boolean {
  if (!context) return true;
  if (context.excludeUserId && entry.userId === context.excludeUserId) return false;
  const hasUsers = (context.followedUserIds?.length ?? 0) > 0;
  const hasLocations = (context.subscribedLocationNames?.length ?? 0) > 0;
  // No follows and no subscriptions given: nothing to filter on, consider every entry.
  if (!hasUsers && !hasLocations) return true;
  if (hasUsers && context.followedUserIds!.includes(entry.userId)) return true;
  if (hasLocations) {
    const location = entry.locationName.trim().toLowerCase();
    return context.subscribedLocationNames!.some((name) => name.trim().toLowerCase() === location);
  }
  return false;
}

function officeLabel(entry: PlannedEntry): string {
  const name = (entry.officeName ?? "").trim();
  return name || entry.locationName.trim() || "Unknown office";
}

function pickBestRun(buckets: readonly number[]): { first: number; last: number } | null {
  let peak = 0;
  for (const value of buckets) {
    if (value > peak) peak = value;
  }
  if (peak <= 0) return null;
  const threshold = peak * BEST_WINDOW_PEAK_SHARE;

  let best: { first: number; last: number; sum: number } | null = null;
  let runStart = -1;
  let runSum = 0;
  for (let i = 0; i <= buckets.length; i++) {
    const inRun = i < buckets.length && buckets[i]! >= threshold;
    if (inRun) {
      if (runStart < 0) {
        runStart = i;
        runSum = 0;
      }
      runSum += buckets[i]!;
    } else if (runStart >= 0) {
      if (best === null || runSum > best.sum) {
        best = { first: runStart, last: i - 1, sum: runSum };
      }
      runStart = -1;
    }
  }
  return best ? { first: best.first, last: best.last } : null;
}

/**
 * Recommend a window for the day from planned entries.
 * Entries are filtered by the follower context. Each person counts once per bucket, using the
 * highest weight among their own entries, so one person with two offices does not double up.
 */
export function recommendWindow(
  entries: readonly PlannedEntry[],
  context?: FollowerContext,
): RecommendationResult {
  const considered = entries.filter((entry) => entryMatchesContext(entry, context));

  const people = new Set<string>();
  const officePeople = new Map<string, Set<string>>();
  const userBuckets = new Map<string, number[]>();
  const timedUsers = new Set<string>();

  for (const entry of considered) {
    people.add(entry.userId);

    const label = officeLabel(entry);
    const set = officePeople.get(label) ?? new Set<string>();
    set.add(entry.userId);
    officePeople.set(label, set);

    const window = entryWindow(entry);
    if (window.timed) timedUsers.add(entry.userId);
    const buckets = userBuckets.get(entry.userId) ?? new Array<number>(BUCKETS_PER_DAY).fill(0);
    const first = Math.floor(window.startMinute / BUCKET_MINUTES);
    const last = Math.min(BUCKETS_PER_DAY, Math.ceil(window.endMinute / BUCKET_MINUTES));
    for (let b = first; b < last; b++) {
      if (window.weight > buckets[b]!) buckets[b] = window.weight;
    }
    userBuckets.set(entry.userId, buckets);
  }

  const totals = new Array<number>(BUCKETS_PER_DAY).fill(0);
  for (const buckets of userBuckets.values()) {
    for (let b = 0; b < BUCKETS_PER_DAY; b++) totals[b]! += buckets[b]!;
  }

  const run = pickBestRun(totals);
  const bestWindow = run
    ? {
        start: formatMinutes(run.first * BUCKET_MINUTES),
        end: formatMinutes((run.last + 1) * BUCKET_MINUTES),
      }
    : null;

  const perOffice = Array.from(officePeople.entries())
    .map(([officeName, set]) => ({ officeName, count: set.size }))
    .sort((a, b) => b.count - a.count || a.officeName.localeCompare(b.officeName));

  const headcount = people.size;
  const peak = Math.max(0, ...totals);
  const timedShare = headcount > 0 ? timedUsers.size / headcount : 0;
  let confidence: Confidence = "low";
  if (headcount > 0) {
    if (peak >= HIGH_CONFIDENCE_MIN_PEAK && timedShare >= HIGH_CONFIDENCE_MIN_TIMED_SHARE) {
      confidence = "high";
    } else if (peak >= MEDIUM_CONFIDENCE_MIN_PEAK) {
      confidence = "medium";
    }
  }

  return { bestWindow, headcount, perOffice, confidence };
}

/** Object form of recommendWindow, for callers that prefer an engine instance. */
export class RecommendationEngine {
  recommend(entries: readonly PlannedEntry[], context?: FollowerContext): RecommendationResult {
    return recommendWindow(entries, context);
  }
}
