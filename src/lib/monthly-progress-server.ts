import { aggregateHoursForDay } from "./day-hours";
import type { ApprovedExemptions } from "./compliance-exemptions";
import { DEFAULT_PILOT_START_MONTH_KEY, fiscalYearConfigFromApp, getAppConfig } from "./app-config";
import { prisma } from "./db";
import {
  buildMonthlyProgressScoring,
  DEFAULT_MONTHLY_POINTS_TARGET,
  resolveMonthComplianceScored,
  selectScorerForMonth,
  type BaseOfficeEntry,
  type ComplianceScorer,
  type OfficePointsRef,
  type ScorerConfig,
} from "./compliance-points";
import {
  countOfficeVisitDays,
  countQualifyingDays,
  dayCountsAsVisited,
  dayKeysForMonth,
  dayKeysInMonthUpToToday,
  dayQualifiesForTarget,
  fiscalYearLabel,
  fiscalYearStartYear,
  isCompliantYearMonthStatus,
  isPrePilotMonth,
  monthKeyInTimezone,
  monthKeysInFiscalYear,
  type MonthlyProgress,
  type YearCompliance,
  type YearMonthNoDataReason,
} from "./monthly-progress";
import { daysInMonth, parseMonthKey } from "./month-range";
import { getBaseOfficeHistory } from "./planner/base-office-service";
import { effectivePointsPerDay, OFFICE_POINTS_SELECT } from "./planner/office-points";

/** Scoring settings from AppConfig that decide, per month, days or points. */
export type PointsScoringConfig = {
  monthlyPointsTarget: number;
  pointsStartMonthKey: string;
};

async function resolvePointsScoringConfig(
  provided?: PointsScoringConfig,
): Promise<PointsScoringConfig> {
  if (provided) return provided;
  const config = await getAppConfig();
  return {
    monthlyPointsTarget: config.monthlyPointsTarget ?? DEFAULT_MONTHLY_POINTS_TARGET,
    pointsStartMonthKey: config.pointsStartMonthKey ?? "",
  };
}

function scorerConfig(monthlyDaysTarget: number, points: PointsScoringConfig): ScorerConfig {
  return {
    monthlyDaysTarget,
    monthlyPointsTarget: points.monthlyPointsTarget,
    pointsStartMonthKey: points.pointsStartMonthKey,
  };
}

/** DayOfficeTag rows for one month as scorer input (day key to offices with points). */
export async function loadDayOfficesForMonth(
  userId: string,
  monthKey: string,
): Promise<Record<string, OfficePointsRef[]>> {
  const tags = await prisma.dayOfficeTag.findMany({
    where: { userId, dayKey: { startsWith: `${monthKey}-` } },
    select: {
      dayKey: true,
      officeId: true,
      office: { select: OFFICE_POINTS_SELECT },
    },
  });
  const result: Record<string, OfficePointsRef[]> = {};
  for (const tag of tags) {
    const list = result[tag.dayKey] ?? [];
    list.push({ officeId: tag.officeId, pointsPerDay: effectivePointsPerDay(tag.office) });
    result[tag.dayKey] = list;
  }
  return result;
}

export async function getMonthlyProgress(
  userId: string,
  timezone: string,
  hoursTarget: number,
  monthlyDaysTarget: number,
  referenceDate: Date = new Date(),
  monthKey?: string,
  approvedExemptions?: ApprovedExemptions,
  /** Optional: pass AppConfig points settings to skip a config read. */
  pointsConfig?: PointsScoringConfig,
): Promise<MonthlyProgress> {
  const targetMonth = monthKey ?? monthKeyInTimezone(referenceDate, timezone);
  const dayKeys = dayKeysForMonth(targetMonth, timezone, referenceDate);
  const dailyHours = await Promise.all(
    dayKeys.map((dayKey) => aggregateHoursForDay(userId, timezone, dayKey)),
  );

  const points = await resolvePointsScoringConfig(pointsConfig);
  const scorer = selectScorerForMonth(targetMonth, scorerConfig(monthlyDaysTarget, points));
  // Day and office context is only loaded for points months. Day months stay as before.
  let dayOffices: Record<string, OfficePointsRef[]> | undefined;
  let baseOfficeHistory: BaseOfficeEntry[] | undefined;
  if (scorer.mode === "points") {
    [dayOffices, baseOfficeHistory] = await Promise.all([
      loadDayOfficesForMonth(userId, targetMonth),
      getBaseOfficeHistory(userId),
    ]);
  }

  const exemptDayKeysInMonth =
    approvedExemptions?.dayKeys.filter((dayKey) => dayKey.startsWith(`${targetMonth}-`)) ?? [];
  const hasMonthExemption = approvedExemptions?.monthKeys.includes(targetMonth) ?? false;
  const score = scorer.scoreMonth({
    monthKey: targetMonth,
    dayKeys,
    dailyHours,
    dayOffices,
    baseOfficeHistory,
    exemptDayKeys: exemptDayKeysInMonth,
    hasMonthExemption,
  });

  const officeVisitDays = countOfficeVisitDays(dailyHours);
  const totalHours = dailyHours.reduce((sum, hours) => sum + hours, 0);
  const { year, month } = parseMonthKey(targetMonth);
  const daysInCalendarMonth = daysInMonth(year, month);
  const scoring = buildMonthlyProgressScoring({
    score,
    monthlyDaysTarget,
    daysElapsed: dayKeys.length,
    daysInCalendarMonth,
  });

  return {
    monthKey: targetMonth,
    officeVisitDays,
    totalHours: Math.round(totalHours * 10) / 10,
    daysInMonth: daysInCalendarMonth,
    monthlyDaysTarget,
    daysElapsed: dayKeys.length,
    days: dayKeys.map((dayKey, i) => ({
      dayKey,
      hours: Math.round((dailyHours[i] ?? 0) * 10) / 10,
      // Per-day hours-met badge (5h); monthly day count uses presence above.
      metTarget: dayQualifiesForTarget(dailyHours[i] ?? 0, hoursTarget),
    })),
    ...scoring,
  };
}

/**
 * Presence days so far this month. This is a day count whatever the scoring mode, because
 * presence does not depend on points. Use getMonthlyProgress for points.
 */
export async function countQualifyingDaysInMonth(
  userId: string,
  timezone: string,
  hoursTarget: number,
  referenceDate: Date = new Date(),
): Promise<number> {
  const dayKeys = dayKeysInMonthUpToToday(referenceDate, timezone);
  const dailyHours = await Promise.all(
    dayKeys.map((dayKey) => aggregateHoursForDay(userId, timezone, dayKey)),
  );
  return countQualifyingDays(dailyHours, hoursTarget);
}

export async function getYearCompliance(
  userId: string,
  timezone: string,
  hoursTarget: number,
  monthlyDaysTarget: number,
  referenceDate: Date = new Date(),
  approvedExemptions?: ApprovedExemptions,
  pendingExemptionMonthKeys: string[] = [],
  pilotStartMonthKey: string = DEFAULT_PILOT_START_MONTH_KEY,
  pendingPriorComplianceMonthKeys: string[] = [],
): Promise<YearCompliance> {
  const appConfig = await getAppConfig();
  const fyConfig = fiscalYearConfigFromApp(appConfig);
  const config = scorerConfig(monthlyDaysTarget, {
    monthlyPointsTarget: appConfig.monthlyPointsTarget ?? DEFAULT_MONTHLY_POINTS_TARGET,
    pointsStartMonthKey: appConfig.pointsStartMonthKey ?? "",
  });
  const year = fiscalYearStartYear(referenceDate, timezone, fyConfig);
  const currentMonthKey = monthKeyInTimezone(referenceDate, timezone);
  const monthKeys = monthKeysInFiscalYear(year, fyConfig);
  const monthsElapsed = monthKeys.filter((monthKey) => monthKey <= currentMonthKey).length;
  const exemptions = approvedExemptions ?? { monthKeys: [], dayKeys: [] };
  const pendingMonths = new Set(pendingExemptionMonthKeys);
  const pendingPriorMonths = new Set(pendingPriorComplianceMonthKeys);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { createdAt: true },
  });
  const joinedMonthKey = user ? monthKeyInTimezone(user.createdAt, timezone) : null;

  // Base office history is loaded once, and only when a points month is scored.
  let baseOfficeHistoryPromise: Promise<BaseOfficeEntry[]> | null = null;
  const loadBaseOfficeHistory = () => {
    baseOfficeHistoryPromise ??= getBaseOfficeHistory(userId);
    return baseOfficeHistoryPromise;
  };

  const monthDetails = await Promise.all(
    monthKeys.map(async (monthKey) => {
      const scorer: ComplianceScorer = selectScorerForMonth(monthKey, config);
      const pointsFields = (pointsEarned: number) => ({
        scoringMode: scorer.mode,
        pointsEarned,
        pointsTarget: scorer.target,
      });

      if (monthKey > currentMonthKey) {
        return {
          monthKey,
          metTarget: false,
          qualifyingDays: 0,
          monthlyDaysTarget,
          status: "pending" as const,
          hasPendingExemption: pendingMonths.has(monthKey),
          hasPendingPriorCompliance: pendingPriorMonths.has(monthKey),
          ...pointsFields(0),
        };
      }

      const dayKeys = dayKeysForMonth(monthKey, timezone, referenceDate);
      const dailyHours = await Promise.all(
        dayKeys.map((dayKey) => aggregateHoursForDay(userId, timezone, dayKey)),
      );
      const hasOfficeData = dailyHours.some((hours) => dayCountsAsVisited(hours));
      const exemptDayKeysInMonth = exemptions.dayKeys.filter((dayKey) =>
        dayKey.startsWith(`${monthKey}-`),
      );

      let dayOffices: Record<string, OfficePointsRef[]> | undefined;
      let baseOfficeHistory: BaseOfficeEntry[] | undefined;
      if (scorer.mode === "points") {
        [dayOffices, baseOfficeHistory] = await Promise.all([
          loadDayOfficesForMonth(userId, monthKey),
          loadBaseOfficeHistory(),
        ]);
      }

      const score = scorer.scoreMonth({
        monthKey,
        dayKeys,
        dailyHours,
        dayOffices,
        baseOfficeHistory,
        exemptDayKeys: exemptDayKeysInMonth,
        hasMonthExemption: exemptions.monthKeys.includes(monthKey),
      });
      const resolved = resolveMonthComplianceScored({
        monthKey,
        currentMonthKey,
        score,
        hasPendingExemption: pendingMonths.has(monthKey),
        hasPendingPriorCompliance: pendingPriorMonths.has(monthKey),
      });

      if (!hasOfficeData && resolved.status !== "exemption") {
        const noDataReason: YearMonthNoDataReason =
          joinedMonthKey && monthKey < joinedMonthKey
            ? "joined_late"
            : isPrePilotMonth(monthKey, pilotStartMonthKey)
              ? "pre_pilot"
              : "no_visits";
        return {
          monthKey,
          metTarget: false,
          qualifyingDays: 0,
          monthlyDaysTarget,
          status: "no_data" as const,
          noDataReason,
          hasPendingExemption: pendingMonths.has(monthKey),
          hasPendingPriorCompliance: pendingPriorMonths.has(monthKey),
          ...pointsFields(0),
        };
      }

      return {
        monthKey,
        monthlyDaysTarget,
        ...resolved,
      };
    }),
  );

  return {
    year,
    fiscalYearLabel: fiscalYearLabel(year, fyConfig),
    compliantMonths: monthDetails.filter((month) => isCompliantYearMonthStatus(month.status)).length,
    monthsInYear: 12,
    monthsElapsed,
    monthDetails,
  };
}
