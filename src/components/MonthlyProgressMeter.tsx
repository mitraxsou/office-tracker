import {
  dayCountsAsVisited,
  describeMonthlyDayJourney,
  formatPointsHint,
  pointsToGoLabel,
} from "@/lib/monthly-progress";

type MonthlyProgressMeterProps = {
  qualifyingDays: number;
  monthlyDaysTarget: number;
  metTarget: boolean;
  monthKey: string;
  totalHours?: number;
  compact?: boolean;
  todayMetTarget?: boolean;
  inOfficeNow?: boolean;
  todayHours?: number;
  /** Points fields. Only used when scoringMode is "points" (months from the points start month). */
  scoringMode?: "days" | "points";
  pointsEarned?: number;
  pointsTarget?: number;
  /** Base office rule for the hint, for example "Pune day = 4 points". */
  pointsDayRule?: string | null;
};

export function MonthlyProgressMeter({
  qualifyingDays,
  monthlyDaysTarget,
  metTarget,
  monthKey,
  totalHours,
  compact = false,
  todayMetTarget = false,
  inOfficeNow = false,
  todayHours = 0,
  scoringMode = "days",
  pointsEarned = 0,
  pointsTarget = 0,
  pointsDayRule = null,
}: MonthlyProgressMeterProps) {
  const pointsMode = scoringMode === "points" && pointsTarget > 0;
  const scoreValue = pointsMode ? pointsEarned : qualifyingDays;
  const scoreTarget = pointsMode ? pointsTarget : monthlyDaysTarget;
  const pct = Math.min(100, (scoreValue / scoreTarget) * 100);
  const remaining = Math.max(0, scoreTarget - scoreValue);
  const [year, month] = monthKey.split("-");
  const monthLabel = new Date(Number(year), Number(month) - 1, 1).toLocaleString("en-IN", {
    month: "long",
    year: "numeric",
  });
  const journey = describeMonthlyDayJourney({
    qualifyingDays,
    monthlyDaysTarget,
    todayMetTarget,
    inOfficeNow,
    todayHasOfficeTime: dayCountsAsVisited(todayHours),
  });

  return (
    <div className={compact ? "card h-full p-4" : "card p-6"}>
      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0">
          <p className={compact ? "text-xs text-muted" : "text-sm text-muted"}>
            {compact
              ? monthLabel
              : `${pointsMode ? "Office points" : "Office days"} this month (${monthLabel})`}
          </p>
          <p className={`mt-0.5 font-bold ${compact ? "text-2xl" : "mt-1 text-4xl"}`}>
            {scoreValue}
            <span className={`font-normal text-muted ${compact ? "text-sm" : "text-lg"}`}>
              {" "}/ {scoreTarget} {pointsMode ? "points" : "days"}
            </span>
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full font-medium ${compact ? "px-2 py-0.5 text-xs" : "px-3 py-1 text-sm"} ${metTarget ? "badge-met" : "badge-pending"}`}
        >
          {metTarget
            ? "Target met"
            : pointsMode
              ? pointsToGoLabel(pointsEarned, pointsTarget)
              : `${remaining} day${remaining === 1 ? "" : "s"} to go`}
        </span>
      </div>
      {pointsMode ? (
        <p className={`text-xs text-muted ${compact ? "mt-1" : "mt-2"}`}>
          {formatPointsHint({ pointsEarned, pointsTarget, dayRule: pointsDayRule })}
          {qualifyingDays > 0
            ? ` from ${qualifyingDays} office day${qualifyingDays === 1 ? "" : "s"}`
            : ""}
        </p>
      ) : journey.ongoingLabel ? (
        <p className={`font-medium text-accent ${compact ? "mt-1 text-xs" : "mt-2 text-sm"}`}>
          {journey.ongoingLabel}
        </p>
      ) : null}
      <p className={`text-xs text-muted ${compact ? "mt-1.5" : "mt-2"}`}>
        {compact
          ? totalHours !== undefined
            ? `${totalHours.toFixed(1)}h total this month`
            : pointsMode
              ? "Points from days with any office visit"
              : "Days with any office visit"
          : pointsMode
            ? "A day earns the points of your office, even if under the daily hours target."
            : "A day counts when you visit the office, even if under the daily hours target."}
        {!compact && totalHours !== undefined && (
          <>
            {" "}
            Total this month: <strong className="text-foreground">{totalHours.toFixed(1)}h</strong>.
          </>
        )}
      </p>
      <div className={`progress-track overflow-hidden rounded-full ${compact ? "mt-2 h-2" : "mt-4 h-3"}`}>
        <div
          className={`h-full rounded-full transition-all ${metTarget ? "progress-fill-met" : "progress-fill"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
