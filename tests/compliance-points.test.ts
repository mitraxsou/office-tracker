import { describe, expect, it } from "vitest";
import {
  DayCountScorer,
  PointsScorer,
  buildMonthlyProgressScoring,
  isPointsMonth,
  resolveDayOffice,
  resolveMonthComplianceScored,
  selectScorerForMonth,
  type BaseOfficeEntry,
  type OfficePointsRef,
} from "@/lib/compliance-points";
import { resolveMonthCompliance } from "@/lib/monthly-progress";

const PUNE: BaseOfficeEntry = { officeId: "pune-1", pointsPerDay: 4, effectiveFrom: "2020-01-01" };
const KOLKATA: BaseOfficeEntry = { officeId: "kol-1", pointsPerDay: 1, effectiveFrom: "2020-01-01" };

function monthDays(monthKey: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${monthKey}-${String(i + 1).padStart(2, "0")}`);
}

/** Hours array where the first `visits` days have presence. */
function hoursFor(total: number, visitDayNumbers: number[]): number[] {
  return Array.from({ length: total }, (_, i) => (visitDayNumbers.includes(i + 1) ? 6 : 0));
}

describe("resolveDayOffice", () => {
  it("returns the tag when set", () => {
    const tag: OfficePointsRef = { officeId: "blr", pointsPerDay: 2 };
    expect(resolveDayOffice("2026-12-10", tag, [PUNE])).toEqual({
      officeId: "blr",
      pointsPerDay: 2,
      source: "tag",
    });
  });

  it("returns the base office with the latest effectiveFrom <= dayKey", () => {
    const history: BaseOfficeEntry[] = [
      { officeId: "a", pointsPerDay: 1, effectiveFrom: "2026-01-01" },
      { officeId: "c", pointsPerDay: 4, effectiveFrom: "2026-12-15" },
      { officeId: "b", pointsPerDay: 2, effectiveFrom: "2026-06-01" },
    ];
    expect(resolveDayOffice("2026-12-14", null, history)?.officeId).toBe("b");
    expect(resolveDayOffice("2026-12-15", null, history)?.officeId).toBe("c");
    expect(resolveDayOffice("2026-05-31", null, history)?.officeId).toBe("a");
  });

  it("returns null when there is no tag and no base office effective yet", () => {
    expect(resolveDayOffice("2026-12-10", null, [])).toBeNull();
    expect(resolveDayOffice("2026-12-10", undefined, undefined)).toBeNull();
    expect(
      resolveDayOffice("2026-12-10", null, [
        { officeId: "x", pointsPerDay: 4, effectiveFrom: "2026-12-11" },
      ]),
    ).toBeNull();
  });
});

describe("selectScorerForMonth", () => {
  const config = { monthlyDaysTarget: 8, monthlyPointsTarget: 8 };

  it("uses day counting when pointsStartMonthKey is empty", () => {
    expect(selectScorerForMonth("2030-01", { ...config, pointsStartMonthKey: "" })).toBeInstanceOf(
      DayCountScorer,
    );
    expect(selectScorerForMonth("2030-01", config)).toBeInstanceOf(DayCountScorer);
    expect(selectScorerForMonth("2030-01", { ...config, pointsStartMonthKey: null })).toBeInstanceOf(
      DayCountScorer,
    );
    expect(isPointsMonth("2030-01", "  ")).toBe(false);
  });

  it("uses day counting before the start month and points from it", () => {
    const withStart = { ...config, pointsStartMonthKey: "2026-12" };
    expect(selectScorerForMonth("2026-11", withStart)).toBeInstanceOf(DayCountScorer);
    expect(selectScorerForMonth("2026-12", withStart)).toBeInstanceOf(PointsScorer);
    expect(selectScorerForMonth("2027-01", withStart)).toBeInstanceOf(PointsScorer);
  });

  it("uses the configured targets, and 8 points by default", () => {
    expect(selectScorerForMonth("2026-11", { monthlyDaysTarget: 6, pointsStartMonthKey: "2026-12" }).target).toBe(6);
    expect(selectScorerForMonth("2026-12", { monthlyDaysTarget: 6, pointsStartMonthKey: "2026-12" }).target).toBe(8);
    expect(
      selectScorerForMonth("2026-12", {
        monthlyDaysTarget: 6,
        monthlyPointsTarget: 10,
        pointsStartMonthKey: "2026-12",
      }).target,
    ).toBe(10);
  });
});

describe("PointsScorer", () => {
  const monthKey = "2026-12";
  const dayKeys = monthDays(monthKey, 10);
  const scorer = new PointsScorer(8);

  it("Pune 4 points x 2 days = 8 (target met)", () => {
    const score = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [2, 3]),
      baseOfficeHistory: [PUNE],
    });
    expect(score.naturalScore).toBe(8);
    expect(score.effectiveScore).toBe(8);
    expect(score.naturalQualifyingDays).toBe(2);
    expect(score.metTarget).toBe(true);
    expect(score.remaining).toBe(0);
  });

  it("Kolkata 1 point x 8 days = 8, and 7 days is not enough", () => {
    const met = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1, 2, 3, 4, 5, 6, 7, 8]),
      baseOfficeHistory: [KOLKATA],
    });
    expect(met.naturalScore).toBe(8);
    expect(met.metTarget).toBe(true);

    const notMet = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1, 2, 3, 4, 5, 6, 7]),
      baseOfficeHistory: [KOLKATA],
    });
    expect(notMet.naturalScore).toBe(7);
    expect(notMet.metTarget).toBe(false);
    expect(notMet.remaining).toBe(1);
  });

  it("no base office = 1 point per day", () => {
    const score = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1, 2, 3]),
    });
    expect(score.naturalScore).toBe(3);
    expect(score.remaining).toBe(5);
    expect(score.metTarget).toBe(false);
  });

  it("two offices on one day counts the highest once", () => {
    const score = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [2]),
      dayOffices: {
        "2026-12-02": [
          { officeId: "kol-1", pointsPerDay: 1 },
          { officeId: "pune-1", pointsPerDay: 4 },
        ],
      },
      baseOfficeHistory: [KOLKATA],
    });
    expect(score.naturalScore).toBe(4);
    expect(score.naturalQualifyingDays).toBe(1);
  });

  it("a base office change mid-month applies only from its effectiveFrom day", () => {
    const history: BaseOfficeEntry[] = [
      { officeId: "kol-1", pointsPerDay: 1, effectiveFrom: "2020-01-01" },
      { officeId: "pune-1", pointsPerDay: 4, effectiveFrom: "2026-12-06" },
    ];
    const score = scorer.scoreMonth({
      monthKey,
      dayKeys,
      // Day 5 is before the change (1 point), day 6 is the change day (4), day 8 is after (4).
      dailyHours: hoursFor(10, [5, 6, 8]),
      baseOfficeHistory: history,
    });
    expect(score.naturalScore).toBe(1 + 4 + 4);
    expect(score.metTarget).toBe(true);
  });

  it("a tag overrides the base office for that day only", () => {
    const score = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1, 2]),
      dayOffices: { "2026-12-01": [{ officeId: "pune-1", pointsPerDay: 4 }] },
      baseOfficeHistory: [KOLKATA],
    });
    // Day 1 tagged Pune = 4, day 2 falls back to the Kolkata base = 1.
    expect(score.naturalScore).toBe(5);
  });

  it("ignores days without presence and tags on days without presence", () => {
    const score = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1]),
      dayOffices: { "2026-12-03": [{ officeId: "pune-1", pointsPerDay: 4 }] },
      baseOfficeHistory: [KOLKATA],
    });
    expect(score.naturalScore).toBe(1);
  });

  it("does not count sub-minute phantom presence", () => {
    const score = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: [1 / 3600, ...hoursFor(9, [])],
    });
    expect(score.naturalScore).toBe(0);
  });
});

describe("exemptions", () => {
  const monthKey = "2026-12";
  const dayKeys = monthDays(monthKey, 10);

  it("an exempt day with no presence scores the base office points under PointsScorer", () => {
    const score = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1]),
      baseOfficeHistory: [PUNE],
      exemptDayKeys: ["2026-12-04"],
    });
    expect(score.naturalScore).toBe(4);
    expect(score.effectiveScore).toBe(8);
    expect(score.exemptBonusDayKeys).toEqual(["2026-12-04"]);
    expect(score.metTarget).toBe(true);
    expect(score.naturalMet).toBe(false);
  });

  it("an exempt day uses the base office effective on that day", () => {
    const history: BaseOfficeEntry[] = [
      { officeId: "kol-1", pointsPerDay: 1, effectiveFrom: "2020-01-01" },
      { officeId: "pune-1", pointsPerDay: 4, effectiveFrom: "2026-12-05" },
    ];
    const score = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, []),
      baseOfficeHistory: history,
      exemptDayKeys: ["2026-12-04", "2026-12-06"],
    });
    expect(score.effectiveScore).toBe(1 + 4);
  });

  it("an exempt day with no base office scores 1 point", () => {
    const score = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, []),
      exemptDayKeys: ["2026-12-04"],
    });
    expect(score.effectiveScore).toBe(1);
  });

  it("an exempt day that already has presence is not scored twice", () => {
    const score = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [4]),
      baseOfficeHistory: [PUNE],
      exemptDayKeys: ["2026-12-04"],
    });
    expect(score.effectiveScore).toBe(4);
    expect(score.exemptBonusDayKeys).toEqual([]);
  });

  it("exempt days outside the month are ignored", () => {
    const score = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, []),
      baseOfficeHistory: [PUNE],
      exemptDayKeys: ["2026-11-30", "2027-01-01"],
    });
    expect(score.effectiveScore).toBe(0);
  });

  it("an exempt day counts as one day under DayCountScorer, matching countExemptQualifyingDays", () => {
    const score = new DayCountScorer(3).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1, 2]),
      baseOfficeHistory: [PUNE],
      exemptDayKeys: ["2026-12-03", "2026-12-02"],
    });
    expect(score.naturalQualifyingDays).toBe(2);
    expect(score.effectiveQualifyingDays).toBe(3);
    expect(score.effectiveScore).toBe(3);
    expect(score.metTarget).toBe(true);
    expect(score.naturalMet).toBe(false);
  });

  it("a month exemption meets the target and leaves nothing remaining", () => {
    for (const scorer of [new DayCountScorer(8), new PointsScorer(8)]) {
      const score = scorer.scoreMonth({
        monthKey,
        dayKeys,
        dailyHours: hoursFor(10, [1]),
        hasMonthExemption: true,
      });
      expect(score.metTarget).toBe(true);
      expect(score.remaining).toBe(0);
    }
  });
});

describe("DayCountScorer", () => {
  it("matches the legacy day count and target, ignoring office points", () => {
    const monthKey = "2026-11";
    const dayKeys = monthDays(monthKey, 10);
    const scorer = new DayCountScorer(3);
    const score = scorer.scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1, 2, 3]),
      baseOfficeHistory: [PUNE],
      dayOffices: { "2026-11-01": [{ officeId: "pune-1", pointsPerDay: 4 }] },
    });
    expect(score.scoringMode).toBe("days");
    expect(score.naturalScore).toBe(3);
    expect(score.metTarget).toBe(true);
    expect(score.target).toBe(3);
  });
});

describe("buildMonthlyProgressScoring", () => {
  it("adds points fields and keeps the day fields in points mode", () => {
    const monthKey = "2026-12";
    const dayKeys = monthDays(monthKey, 10);
    const score = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [2, 3]),
      baseOfficeHistory: [PUNE],
    });
    const result = buildMonthlyProgressScoring({
      score,
      monthlyDaysTarget: 8,
      daysElapsed: 10,
      daysInCalendarMonth: 31,
    });
    expect(result).toMatchObject({
      scoringMode: "points",
      qualifyingDays: 2,
      remainingDays: 6,
      metTarget: true,
      progressState: "met",
      pointsEarned: 8,
      pointsTarget: 8,
      remainingPoints: 0,
    });
  });

  it("in days mode, day fields equal the legacy values and points fields mirror days", () => {
    const monthKey = "2026-11";
    const dayKeys = monthDays(monthKey, 10);
    const score = new DayCountScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1, 2, 3]),
      exemptDayKeys: ["2026-11-09"],
    });
    const result = buildMonthlyProgressScoring({
      score,
      monthlyDaysTarget: 8,
      daysElapsed: 10,
      daysInCalendarMonth: 30,
    });
    expect(result.qualifyingDays).toBe(4);
    expect(result.remainingDays).toBe(4);
    expect(result.metTarget).toBe(false);
    expect(result.pointsEarned).toBe(4);
    expect(result.pointsTarget).toBe(8);
    expect(result.remainingPoints).toBe(4);
  });

  it("a month exemption reports met with natural counts and zero remaining", () => {
    const monthKey = "2026-12";
    const score = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys: monthDays(monthKey, 10),
      dailyHours: hoursFor(10, [1]),
      hasMonthExemption: true,
    });
    const result = buildMonthlyProgressScoring({
      score,
      monthlyDaysTarget: 8,
      daysElapsed: 10,
      daysInCalendarMonth: 31,
    });
    expect(result.metTarget).toBe(true);
    expect(result.progressState).toBe("met");
    expect(result.qualifyingDays).toBe(1);
    expect(result.remainingDays).toBe(0);
    expect(result.pointsEarned).toBe(1);
    expect(result.remainingPoints).toBe(0);
  });
});

describe("resolveMonthComplianceScored", () => {
  const monthKey = "2026-11";
  const dayKeys = monthDays(monthKey, 10);

  it("matches resolveMonthCompliance in days mode", () => {
    const cases = [
      { visits: [1, 2, 3], exempt: [] as string[], monthExempt: false },
      { visits: [1, 2], exempt: ["2026-11-05"], monthExempt: false },
      { visits: [1], exempt: [], monthExempt: true },
      { visits: [1, 2, 3, 4], exempt: [], monthExempt: false },
    ];
    for (const c of cases) {
      const hours = hoursFor(10, c.visits);
      const score = new DayCountScorer(3).scoreMonth({
        monthKey,
        dayKeys,
        dailyHours: hours,
        exemptDayKeys: c.exempt,
        hasMonthExemption: c.monthExempt,
      });
      const scored = resolveMonthComplianceScored({
        monthKey,
        currentMonthKey: "2026-12",
        score,
      });
      const legacy = resolveMonthCompliance({
        monthKey,
        currentMonthKey: "2026-12",
        qualifyingDays: c.visits.length,
        monthlyDaysTarget: 3,
        hasMonthExemption: c.monthExempt,
        exemptDayKeysInMonth: c.exempt,
        qualifyingDayKeys: new Set(c.visits.map((d) => `2026-11-${String(d).padStart(2, "0")}`)),
      });
      expect(scored.metTarget).toBe(legacy.metTarget);
      expect(scored.qualifyingDays).toBe(legacy.qualifyingDays);
      expect(scored.status).toBe(legacy.status);
    }
  });

  it("returns pending for a future month", () => {
    const score = new PointsScorer(8).scoreMonth({ monthKey: "2027-01", dayKeys: [], dailyHours: [] });
    const scored = resolveMonthComplianceScored({
      monthKey: "2027-01",
      currentMonthKey: "2026-12",
      score,
    });
    expect(scored.status).toBe("pending");
    expect(scored.metTarget).toBe(false);
  });

  it("points mode: earned, exemption (day) and not_met", () => {
    const earned = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1, 2]),
      baseOfficeHistory: [PUNE],
    });
    expect(
      resolveMonthComplianceScored({ monthKey, currentMonthKey: "2026-12", score: earned }),
    ).toMatchObject({ status: "earned", metTarget: true, pointsEarned: 8, pointsTarget: 8 });

    const viaExemption = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1]),
      baseOfficeHistory: [PUNE],
      exemptDayKeys: ["2026-11-05"],
    });
    expect(
      resolveMonthComplianceScored({ monthKey, currentMonthKey: "2026-12", score: viaExemption }),
    ).toMatchObject({ status: "exemption", metTarget: true, pointsEarned: 8, qualifyingDays: 2 });

    const notMet = new PointsScorer(8).scoreMonth({
      monthKey,
      dayKeys,
      dailyHours: hoursFor(10, [1]),
      baseOfficeHistory: [PUNE],
    });
    expect(
      resolveMonthComplianceScored({ monthKey, currentMonthKey: "2026-12", score: notMet }),
    ).toMatchObject({ status: "not_met", metTarget: false, pointsEarned: 4 });
  });
});
