/**
 * Pure compliance scoring (no database, no Prisma).
 *
 * Two strategies behind one interface:
 * - DayCountScorer: legacy behaviour. A day counts when dayCountsAsVisited(hours) is true.
 *   Target is monthlyDaysTarget.
 * - PointsScorer: each counted day earns the points of that day's office (highest value if
 *   several offices that day, 1 point when there is no office). Target is monthlyPointsTarget.
 *
 * The caller loads data (hours, tags, base office history, exemptions) and passes plain
 * values in. Day keys are YYYY-MM-DD and month keys are YYYY-MM, compared as strings.
 */
import {
  countExemptQualifyingDays,
  dayCountsAsVisited,
  getMonthlyProgressState,
  type MonthlyProgress,
  type MonthlyProgressState,
  type YearMonthComplianceStatus,
} from "./monthly-progress";

export const DEFAULT_MONTHLY_POINTS_TARGET = 8;

/** Points a counted day earns when the user has no office at all. */
export const NO_OFFICE_POINTS = 1;

export type ScoringMode = "days" | "points";

/** An office reference with its points value (the points come from the office location). */
export type OfficePointsRef = {
  officeId: string;
  pointsPerDay: number;
};

/** One row of effective-dated base office history. effectiveFrom is a YYYY-MM-DD day key. */
export type BaseOfficeEntry = OfficePointsRef & {
  effectiveFrom: string;
};

export type ResolvedDayOffice = OfficePointsRef & {
  source: "tag" | "base";
};

function safePoints(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return NO_OFFICE_POINTS;
  return Math.max(0, value);
}

/**
 * Office for a day: the day tag if set, else the base office whose effectiveFrom is the
 * latest value <= dayKey, else null. When two history rows share the same effectiveFrom,
 * the later row in the array wins.
 */
export function resolveDayOffice(
  dayKey: string,
  dayTag: OfficePointsRef | null | undefined,
  baseOfficeHistory: readonly BaseOfficeEntry[] | null | undefined,
): ResolvedDayOffice | null {
  if (dayTag) {
    return { officeId: dayTag.officeId, pointsPerDay: dayTag.pointsPerDay, source: "tag" };
  }
  let best: BaseOfficeEntry | null = null;
  for (const entry of baseOfficeHistory ?? []) {
    if (entry.effectiveFrom > dayKey) continue;
    if (best === null || entry.effectiveFrom >= best.effectiveFrom) {
      best = entry;
    }
  }
  if (!best) return null;
  return { officeId: best.officeId, pointsPerDay: best.pointsPerDay, source: "base" };
}

/**
 * Points a counted day earns. `dayOffices` are the offices recorded for that day (tags or
 * resolved plans). When present, the highest value wins and counts once. When empty, the
 * base office effective on that day is used, else 1 point.
 */
export function pointsForDay(
  dayKey: string,
  dayOffices: readonly OfficePointsRef[] | null | undefined,
  baseOfficeHistory: readonly BaseOfficeEntry[] | null | undefined,
): number {
  if (dayOffices && dayOffices.length > 0) {
    return Math.max(...dayOffices.map((office) => safePoints(office.pointsPerDay)));
  }
  const base = resolveDayOffice(dayKey, null, baseOfficeHistory);
  return base ? safePoints(base.pointsPerDay) : NO_OFFICE_POINTS;
}

/** Points an exempt day scores: the base office for that day, else 1 point. */
export function exemptDayPoints(
  dayKey: string,
  baseOfficeHistory: readonly BaseOfficeEntry[] | null | undefined,
): number {
  return pointsForDay(dayKey, null, baseOfficeHistory);
}

export type ScoreMonthInput = {
  monthKey: string;
  /** Days to evaluate (as returned by dayKeysForMonth). */
  dayKeys: readonly string[];
  /** Hours per day, same order and length as dayKeys. */
  dailyHours: readonly number[];
  /** Offices recorded per day key (day tag, and any extra offices). Optional. */
  dayOffices?: Readonly<Record<string, readonly OfficePointsRef[]>>;
  baseOfficeHistory?: readonly BaseOfficeEntry[];
  /** Approved single-day exemptions. Only those inside monthKey are used. */
  exemptDayKeys?: readonly string[];
  hasMonthExemption?: boolean;
};

export type MonthScore = {
  scoringMode: ScoringMode;
  /** Score target: days for DayCountScorer, points for PointsScorer. */
  target: number;
  /** Days with real office presence. */
  naturalQualifyingDays: number;
  /** Presence days plus exempt days that had no presence (matches countExemptQualifyingDays). */
  effectiveQualifyingDays: number;
  /** Score from presence only. */
  naturalScore: number;
  /** Score including exempt days. */
  effectiveScore: number;
  naturalMet: boolean;
  /** True for a month exemption, a natural met, or a met that needed exempt days. */
  metTarget: boolean;
  /** Remaining in score units. 0 when a month exemption applies. */
  remaining: number;
  qualifyingDayKeys: Set<string>;
  /** Exempt days in the month that had no presence (they added score). */
  exemptBonusDayKeys: string[];
  hasMonthExemption: boolean;
};

export interface ComplianceScorer {
  readonly mode: ScoringMode;
  readonly target: number;
  /** Score of one counted (presence) day. */
  scorePresenceDay(
    dayKey: string,
    dayOffices: readonly OfficePointsRef[] | undefined,
    baseOfficeHistory: readonly BaseOfficeEntry[] | undefined,
  ): number;
  /** Score of an exempt day that had no presence. */
  scoreExemptDay(
    dayKey: string,
    baseOfficeHistory: readonly BaseOfficeEntry[] | undefined,
  ): number;
  scoreMonth(input: ScoreMonthInput): MonthScore;
}

abstract class BaseScorer implements ComplianceScorer {
  abstract readonly mode: ScoringMode;
  readonly target: number;

  constructor(target: number) {
    this.target = target;
  }

  abstract scorePresenceDay(
    dayKey: string,
    dayOffices: readonly OfficePointsRef[] | undefined,
    baseOfficeHistory: readonly BaseOfficeEntry[] | undefined,
  ): number;

  abstract scoreExemptDay(
    dayKey: string,
    baseOfficeHistory: readonly BaseOfficeEntry[] | undefined,
  ): number;

  scoreMonth(input: ScoreMonthInput): MonthScore {
    const qualifyingDayKeys = new Set<string>();
    let naturalScore = 0;
    input.dayKeys.forEach((dayKey, index) => {
      if (!dayCountsAsVisited(input.dailyHours[index] ?? 0)) return;
      if (qualifyingDayKeys.has(dayKey)) return;
      qualifyingDayKeys.add(dayKey);
      naturalScore += this.scorePresenceDay(
        dayKey,
        input.dayOffices?.[dayKey],
        input.baseOfficeHistory,
      );
    });

    const monthPrefix = `${input.monthKey}-`;
    const exemptInMonth = Array.from(
      new Set((input.exemptDayKeys ?? []).filter((dayKey) => dayKey.startsWith(monthPrefix))),
    );
    const exemptBonusDayKeys = exemptInMonth.filter((dayKey) => !qualifyingDayKeys.has(dayKey));
    const hasMonthExemption = input.hasMonthExemption ?? false;

    const naturalQualifyingDays = qualifyingDayKeys.size;
    const effectiveQualifyingDays = countExemptQualifyingDays(qualifyingDayKeys, exemptInMonth);
    const exemptScore = exemptBonusDayKeys.reduce(
      (sum, dayKey) => sum + this.scoreExemptDay(dayKey, input.baseOfficeHistory),
      0,
    );
    const effectiveScore = naturalScore + exemptScore;
    const naturalMet = naturalScore >= this.target;
    const metTarget = hasMonthExemption || naturalMet || effectiveScore >= this.target;
    const remaining = hasMonthExemption ? 0 : Math.max(0, this.target - effectiveScore);

    return {
      scoringMode: this.mode,
      target: this.target,
      naturalQualifyingDays,
      effectiveQualifyingDays,
      naturalScore,
      effectiveScore,
      naturalMet,
      metTarget,
      remaining,
      qualifyingDayKeys,
      exemptBonusDayKeys,
      hasMonthExemption,
    };
  }
}

/** Legacy scorer: one point-equivalent per counted day, target is monthlyDaysTarget. */
export class DayCountScorer extends BaseScorer {
  readonly mode = "days" as const;

  constructor(monthlyDaysTarget: number) {
    super(monthlyDaysTarget);
  }

  scorePresenceDay(): number {
    return 1;
  }

  scoreExemptDay(): number {
    return 1;
  }
}

/** Points scorer: counted day earns its office points, target is monthlyPointsTarget. */
export class PointsScorer extends BaseScorer {
  readonly mode = "points" as const;

  constructor(monthlyPointsTarget: number = DEFAULT_MONTHLY_POINTS_TARGET) {
    super(monthlyPointsTarget);
  }

  scorePresenceDay(
    dayKey: string,
    dayOffices: readonly OfficePointsRef[] | undefined,
    baseOfficeHistory: readonly BaseOfficeEntry[] | undefined,
  ): number {
    return pointsForDay(dayKey, dayOffices, baseOfficeHistory);
  }

  scoreExemptDay(
    dayKey: string,
    baseOfficeHistory: readonly BaseOfficeEntry[] | undefined,
  ): number {
    return exemptDayPoints(dayKey, baseOfficeHistory);
  }
}

/** True when the month is scored with points: start month set and monthKey >= start month. */
export function isPointsMonth(
  monthKey: string,
  pointsStartMonthKey: string | null | undefined,
): boolean {
  const start = (pointsStartMonthKey ?? "").trim();
  if (!start) return false;
  return monthKey >= start;
}

export type ScorerConfig = {
  monthlyDaysTarget: number;
  /** Defaults to 8. */
  monthlyPointsTarget?: number;
  /** Empty or missing means points are off everywhere. */
  pointsStartMonthKey?: string | null;
};

/** Choose the scorer for a month (string comparison on YYYY-MM). */
export function selectScorerForMonth(monthKey: string, config: ScorerConfig): ComplianceScorer {
  if (isPointsMonth(monthKey, config.pointsStartMonthKey)) {
    return new PointsScorer(config.monthlyPointsTarget ?? DEFAULT_MONTHLY_POINTS_TARGET);
  }
  return new DayCountScorer(config.monthlyDaysTarget);
}

/** Fields added to MonthlyProgress. In days mode these equal the day figures. */
export type MonthlyProgressPointsFields = {
  scoringMode: ScoringMode;
  pointsEarned: number;
  pointsTarget: number;
  remainingPoints: number;
};

export type MonthlyProgressWithPoints = MonthlyProgress & MonthlyProgressPointsFields;

/**
 * Scoring-dependent part of the MonthlyProgress result. Spread it over the existing fields
 * (qualifyingDays, metTarget, remainingDays, progressState) and the points fields.
 *
 * - qualifyingDays: effective day count (a month exemption keeps the natural count), as today.
 * - remainingDays: always measured against monthlyDaysTarget, as today, so old readers work.
 * - metTarget and progressState: follow the active scorer (days or points).
 * - pointsEarned: effective score. With a month exemption, pointsEarned is the natural score
 *   and remainingPoints is 0.
 */
export function buildMonthlyProgressScoring(params: {
  score: MonthScore;
  monthlyDaysTarget: number;
  daysElapsed: number;
  daysInCalendarMonth: number;
}): Pick<
  MonthlyProgress,
  "qualifyingDays" | "metTarget" | "remainingDays" | "progressState"
> &
  MonthlyProgressPointsFields {
  const { score, monthlyDaysTarget } = params;
  const qualifyingDays = score.hasMonthExemption
    ? score.naturalQualifyingDays
    : score.effectiveQualifyingDays;
  const pointsEarned = score.hasMonthExemption ? score.naturalScore : score.effectiveScore;
  const scoreForState = score.hasMonthExemption ? score.target : score.effectiveScore;
  const progressState: MonthlyProgressState = getMonthlyProgressState(
    scoreForState,
    score.target,
    params.daysElapsed,
    params.daysInCalendarMonth,
  );
  return {
    qualifyingDays,
    metTarget: score.metTarget,
    remainingDays: Math.max(
      0,
      monthlyDaysTarget - (score.hasMonthExemption ? monthlyDaysTarget : score.effectiveQualifyingDays),
    ),
    progressState,
    scoringMode: score.scoringMode,
    pointsEarned,
    pointsTarget: score.target,
    remainingPoints: score.remaining,
  };
}

export type ScoredMonthCompliance = {
  metTarget: boolean;
  qualifyingDays: number;
  status: YearMonthComplianceStatus;
  hasPendingExemption?: boolean;
  hasPendingPriorCompliance?: boolean;
  scoringMode: ScoringMode;
  pointsEarned: number;
  pointsTarget: number;
};

/**
 * Scorer-aware twin of resolveMonthCompliance. Same status rules:
 * future month is pending, a month exemption is "exemption", a natural met is "earned",
 * a met that needed exempt days is "exemption", otherwise "not_met".
 * In days mode this returns the same metTarget, qualifyingDays and status as
 * resolveMonthCompliance.
 */
export function resolveMonthComplianceScored(params: {
  currentMonthKey: string;
  score: MonthScore;
  hasPendingExemption?: boolean;
  hasPendingPriorCompliance?: boolean;
  monthKey: string;
}): ScoredMonthCompliance {
  const { score } = params;
  const base = {
    hasPendingExemption: params.hasPendingExemption,
    hasPendingPriorCompliance: params.hasPendingPriorCompliance,
    scoringMode: score.scoringMode,
    pointsTarget: score.target,
  };

  if (params.monthKey > params.currentMonthKey) {
    return {
      ...base,
      metTarget: false,
      qualifyingDays: score.naturalQualifyingDays,
      status: "pending",
      pointsEarned: score.naturalScore,
    };
  }

  if (score.hasMonthExemption) {
    return {
      ...base,
      metTarget: true,
      qualifyingDays: score.naturalQualifyingDays,
      status: "exemption",
      pointsEarned: score.naturalScore,
    };
  }

  const status: YearMonthComplianceStatus = score.metTarget
    ? score.naturalMet
      ? "earned"
      : "exemption"
    : "not_met";
  return {
    ...base,
    metTarget: score.metTarget,
    qualifyingDays: score.effectiveQualifyingDays,
    status,
    pointsEarned: score.effectiveScore,
  };
}
