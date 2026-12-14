import { beforeEach, describe, expect, it, vi } from "vitest";

const hoursByDay = vi.hoisted(() => ({ current: {} as Record<string, number> }));
const dayOfficeTagFindManyMock = vi.hoisted(() => vi.fn());
const userFindUniqueMock = vi.hoisted(() => vi.fn());
const getBaseOfficeHistoryMock = vi.hoisted(() => vi.fn());
const appConfigState = vi.hoisted(() => ({
  current: {
    monthlyDaysTarget: 8,
    monthlyPointsTarget: 8,
    pointsStartMonthKey: "",
    pilotStartMonthKey: "2026-04",
  } as Record<string, unknown>,
}));

vi.mock("../src/lib/db", () => ({
  prisma: {
    dayOfficeTag: { findMany: dayOfficeTagFindManyMock },
    user: { findUnique: userFindUniqueMock },
  },
}));

vi.mock("../src/lib/day-hours", () => ({
  aggregateHoursForDay: vi.fn(async (_userId: string, _tz: string, dayKey: string) => {
    return hoursByDay.current[dayKey] ?? 0;
  }),
}));

vi.mock("../src/lib/app-config", () => ({
  DEFAULT_PILOT_START_MONTH_KEY: "2026-09",
  getAppConfig: vi.fn(async () => appConfigState.current),
  fiscalYearConfigFromApp: () => ({ startMonth: 4, endMonth: 3 }),
}));

vi.mock("../src/lib/planner/base-office-service", () => ({
  getBaseOfficeHistory: getBaseOfficeHistoryMock,
}));

import {
  countExemptQualifyingDays,
  dayCountsAsVisited,
  dayKeysForMonth,
  formatBaseOfficeDayRule,
  formatPointsHint,
  formatPointsProgress,
  getMonthlyProgressState,
  pointsToGoLabel,
  resolveMonthCompliance,
  yearMonthTooltipText,
} from "../src/lib/monthly-progress";
import {
  getMonthlyProgress,
  getYearCompliance,
} from "../src/lib/monthly-progress-server";
import { buildMonthlySnapshotMessage } from "../src/lib/integration-alerts";

const TZ = "Asia/Kolkata";
// Mid October 2026, noon IST. Fiscal year is Apr 2026 to Mar 2027.
const NOW = new Date("2026-10-15T06:30:00.000Z");
const PUNE = { officeId: "pune-1", pointsPerDay: 4, effectiveFrom: "2026-01-01" };
const KOLKATA = { officeId: "kol-1", pointsPerDay: 1, effectiveFrom: "2026-01-01" };

function setHours(days: Record<string, number>) {
  hoursByDay.current = days;
}

function setConfig(pointsStartMonthKey: string, monthlyPointsTarget = 8) {
  appConfigState.current = {
    monthlyDaysTarget: 8,
    monthlyPointsTarget,
    pointsStartMonthKey,
    pilotStartMonthKey: "2026-04",
  };
}

const EMPTY_EXEMPTIONS = { monthKeys: [] as string[], dayKeys: [] as string[] };

beforeEach(() => {
  vi.clearAllMocks();
  setHours({});
  setConfig("");
  dayOfficeTagFindManyMock.mockResolvedValue([]);
  getBaseOfficeHistoryMock.mockResolvedValue([]);
  userFindUniqueMock.mockResolvedValue({ createdAt: new Date("2025-01-01T00:00:00.000Z") });
});

/** The pre-points formulas, kept here so day months are compared with the old values. */
function legacyDayMonth(
  dailyHours: number[],
  dayKeys: string[],
  monthKey: string,
  target: number,
  exemptions = EMPTY_EXEMPTIONS,
) {
  const qualifyingDayKeys = new Set(dayKeys.filter((_, i) => dayCountsAsVisited(dailyHours[i] ?? 0)));
  const qualifyingDays = qualifyingDayKeys.size;
  const exemptDays = exemptions.dayKeys.filter((d) => d.startsWith(`${monthKey}-`));
  const hasMonthExemption = exemptions.monthKeys.includes(monthKey);
  const effective = hasMonthExemption
    ? qualifyingDays
    : countExemptQualifyingDays(qualifyingDayKeys, exemptDays);
  const metTarget = hasMonthExemption || qualifyingDays >= target || effective >= target;
  return {
    qualifyingDays: hasMonthExemption ? qualifyingDays : effective,
    metTarget,
    remainingDays: Math.max(0, target - (hasMonthExemption ? target : effective)),
    progressState: getMonthlyProgressState(
      hasMonthExemption ? target : effective,
      target,
      dayKeys.length,
      31,
    ),
  };
}

describe("getMonthlyProgress day months (regression)", () => {
  const fixtures: Array<{
    name: string;
    hours: Record<string, number>;
    exemptions: typeof EMPTY_EXEMPTIONS;
  }> = [
    { name: "no visits", hours: {}, exemptions: EMPTY_EXEMPTIONS },
    {
      name: "three visit days",
      hours: { "2026-10-02": 6, "2026-10-05": 0.2, "2026-10-09": 5.5 },
      exemptions: EMPTY_EXEMPTIONS,
    },
    {
      name: "target reached",
      hours: Object.fromEntries(
        ["01", "02", "05", "06", "07", "08", "09", "12"].map((d) => [`2026-10-${d}`, 5]),
      ),
      exemptions: EMPTY_EXEMPTIONS,
    },
    {
      name: "day exemptions",
      hours: { "2026-10-02": 6 },
      exemptions: { monthKeys: [], dayKeys: ["2026-10-03", "2026-10-04", "2026-10-02"] },
    },
    {
      name: "month exemption",
      hours: { "2026-10-02": 6 },
      exemptions: { monthKeys: ["2026-10"], dayKeys: [] },
    },
  ];

  for (const start of ["", "2026-11", "2027-01"]) {
    for (const fixture of fixtures) {
      it(`matches the old values: ${fixture.name}, start month "${start}"`, async () => {
        setConfig(start);
        setHours(fixture.hours);
        const dayKeys = dayKeysForMonth("2026-10", TZ, NOW);
        const dailyHours = dayKeys.map((d) => fixture.hours[d] ?? 0);
        const expected = legacyDayMonth(dailyHours, dayKeys, "2026-10", 8, fixture.exemptions);

        const result = await getMonthlyProgress(
          "u1",
          TZ,
          5,
          8,
          NOW,
          undefined,
          fixture.exemptions,
        );

        expect(result.qualifyingDays).toBe(expected.qualifyingDays);
        expect(result.metTarget).toBe(expected.metTarget);
        expect(result.remainingDays).toBe(expected.remainingDays);
        expect(result.progressState).toBe(expected.progressState);
        expect(result.monthlyDaysTarget).toBe(8);
        expect(result.scoringMode).toBe("days");
        expect(result.pointsTarget).toBe(8);
        expect(result.days).toHaveLength(dayKeys.length);
        // No office context is loaded for day months.
        expect(dayOfficeTagFindManyMock).not.toHaveBeenCalled();
        expect(getBaseOfficeHistoryMock).not.toHaveBeenCalled();
      });
    }
  }

  it("uses the days scorer for a month before the start month", async () => {
    setConfig("2026-11");
    setHours({ "2026-10-02": 6, "2026-10-03": 6 });
    getBaseOfficeHistoryMock.mockResolvedValue([PUNE]);
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW);
    expect(result.scoringMode).toBe("days");
    expect(result.qualifyingDays).toBe(2);
    expect(result.metTarget).toBe(false);
    expect(result.remainingDays).toBe(6);
    expect(result.pointsEarned).toBe(2);
    expect(getBaseOfficeHistoryMock).not.toHaveBeenCalled();
  });

  it("uses a passed points config without reading AppConfig", async () => {
    setConfig("2026-01");
    const { getAppConfig } = await import("../src/lib/app-config");
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW, undefined, undefined, {
      monthlyPointsTarget: 8,
      pointsStartMonthKey: "",
    });
    expect(result.scoringMode).toBe("days");
    expect(getAppConfig).not.toHaveBeenCalled();
  });
});

describe("getMonthlyProgress points months", () => {
  it("meets the target with two Pune days (4 points each)", async () => {
    setConfig("2026-10");
    getBaseOfficeHistoryMock.mockResolvedValue([PUNE]);
    setHours({ "2026-10-05": 6, "2026-10-06": 0.5 });
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW);
    expect(result.scoringMode).toBe("points");
    expect(result.pointsEarned).toBe(8);
    expect(result.pointsTarget).toBe(8);
    expect(result.remainingPoints).toBe(0);
    expect(result.metTarget).toBe(true);
    expect(result.progressState).toBe("met");
    // Day figures keep their meaning next to the points.
    expect(result.qualifyingDays).toBe(2);
    expect(result.remainingDays).toBe(6);
    expect(result.monthlyDaysTarget).toBe(8);
    expect(result.officeVisitDays).toBe(2);
  });

  it("needs eight Kolkata days (1 point each)", async () => {
    setConfig("2026-10");
    getBaseOfficeHistoryMock.mockResolvedValue([KOLKATA]);
    const days = ["01", "02", "05", "06", "07", "08", "09"];
    setHours(Object.fromEntries(days.map((d) => [`2026-10-${d}`, 5])));
    const seven = await getMonthlyProgress("u1", TZ, 5, 8, NOW);
    expect(seven.pointsEarned).toBe(7);
    expect(seven.metTarget).toBe(false);
    expect(seven.remainingPoints).toBe(1);

    setHours(Object.fromEntries([...days, "12"].map((d) => [`2026-10-${d}`, 5])));
    const eight = await getMonthlyProgress("u1", TZ, 5, 8, NOW);
    expect(eight.pointsEarned).toBe(8);
    expect(eight.metTarget).toBe(true);
  });

  it("scores one point per day when the user has no base office", async () => {
    setConfig("2026-10");
    getBaseOfficeHistoryMock.mockResolvedValue([]);
    setHours({ "2026-10-05": 6, "2026-10-06": 6, "2026-10-07": 6 });
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW);
    expect(result.pointsEarned).toBe(3);
    expect(result.metTarget).toBe(false);
  });

  it("a day office tag overrides the base office for that day", async () => {
    setConfig("2026-10");
    getBaseOfficeHistoryMock.mockResolvedValue([KOLKATA]);
    dayOfficeTagFindManyMock.mockResolvedValue([
      {
        dayKey: "2026-10-06",
        officeId: "pune-1",
        office: { location: { pointsPerDay: 4 } },
      },
    ]);
    setHours({ "2026-10-05": 6, "2026-10-06": 6 });
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW);
    expect(result.pointsEarned).toBe(5);
    expect(dayOfficeTagFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "u1", dayKey: { startsWith: "2026-10-" } },
      }),
    );
  });

  it("applies a base office change from its effective day only", async () => {
    setConfig("2026-10");
    getBaseOfficeHistoryMock.mockResolvedValue([
      KOLKATA,
      { officeId: "pune-1", pointsPerDay: 4, effectiveFrom: "2026-10-10" },
    ]);
    setHours({ "2026-10-05": 6, "2026-10-12": 6 });
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW);
    expect(result.pointsEarned).toBe(5);
  });

  it("scores an exempt day with the base office points", async () => {
    setConfig("2026-10");
    getBaseOfficeHistoryMock.mockResolvedValue([PUNE]);
    setHours({ "2026-10-05": 6 });
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW, undefined, {
      monthKeys: [],
      dayKeys: ["2026-10-07"],
    });
    expect(result.pointsEarned).toBe(8);
    expect(result.metTarget).toBe(true);
    expect(result.qualifyingDays).toBe(2);
  });

  it("a month exemption is met with zero remaining points", async () => {
    setConfig("2026-10");
    getBaseOfficeHistoryMock.mockResolvedValue([PUNE]);
    setHours({ "2026-10-05": 6 });
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW, undefined, {
      monthKeys: ["2026-10"],
      dayKeys: [],
    });
    expect(result.metTarget).toBe(true);
    expect(result.remainingPoints).toBe(0);
    expect(result.pointsEarned).toBe(4);
    expect(result.qualifyingDays).toBe(1);
  });

  it("uses the configured points target", async () => {
    setConfig("2026-10", 12);
    getBaseOfficeHistoryMock.mockResolvedValue([PUNE]);
    setHours({ "2026-10-05": 6, "2026-10-06": 6 });
    const result = await getMonthlyProgress("u1", TZ, 5, 8, NOW);
    expect(result.pointsTarget).toBe(12);
    expect(result.metTarget).toBe(false);
    expect(result.remainingPoints).toBe(4);
  });
});

describe("getYearCompliance", () => {
  const septDays = ["01", "02", "03", "04", "07", "08", "09", "10"];

  function yearHours() {
    return {
      ...Object.fromEntries(septDays.map((d) => [`2026-09-${d}`, 5])),
      "2026-10-05": 6,
      "2026-10-06": 6,
    };
  }

  it("keeps day scoring for every month when the start month is empty", async () => {
    setConfig("");
    setHours(yearHours());
    getBaseOfficeHistoryMock.mockResolvedValue([PUNE]);
    const result = await getYearCompliance("u1", TZ, 5, 8, NOW);
    const sept = result.monthDetails.find((m) => m.monthKey === "2026-09")!;
    const oct = result.monthDetails.find((m) => m.monthKey === "2026-10")!;
    expect(sept.status).toBe("earned");
    expect(sept.qualifyingDays).toBe(8);
    expect(sept.scoringMode).toBe("days");
    expect(oct.status).toBe("not_met");
    expect(oct.qualifyingDays).toBe(2);
    expect(oct.scoringMode).toBe("days");
    expect(getBaseOfficeHistoryMock).not.toHaveBeenCalled();
    expect(result.compliantMonths).toBe(1);
    expect(result.monthsInYear).toBe(12);
  });

  it("uses points only for months from the start month", async () => {
    setConfig("2026-10");
    setHours(yearHours());
    getBaseOfficeHistoryMock.mockResolvedValue([PUNE]);
    const result = await getYearCompliance("u1", TZ, 5, 8, NOW);
    const sept = result.monthDetails.find((m) => m.monthKey === "2026-09")!;
    const oct = result.monthDetails.find((m) => m.monthKey === "2026-10")!;
    const nov = result.monthDetails.find((m) => m.monthKey === "2026-11")!;

    expect(sept.scoringMode).toBe("days");
    expect(sept.status).toBe("earned");
    expect(sept.qualifyingDays).toBe(8);

    expect(oct.scoringMode).toBe("points");
    expect(oct.status).toBe("earned");
    expect(oct.pointsEarned).toBe(8);
    expect(oct.pointsTarget).toBe(8);
    expect(oct.qualifyingDays).toBe(2);

    expect(nov.status).toBe("pending");
    expect(nov.scoringMode).toBe("points");
    expect(result.compliantMonths).toBe(2);
    // Base office history is loaded once for the whole year.
    expect(getBaseOfficeHistoryMock).toHaveBeenCalledTimes(1);
  });

  it("does not change the fiscal year span", async () => {
    setConfig("2026-10");
    const result = await getYearCompliance("u1", TZ, 5, 8, NOW);
    expect(result.year).toBe(2026);
    expect(result.monthDetails.map((m) => m.monthKey)[0]).toBe("2026-04");
    expect(result.monthDetails.map((m) => m.monthKey)[11]).toBe("2027-03");
    expect(result.monthsElapsed).toBe(7);
  });
});

describe("resolveMonthCompliance (day months, unchanged)", () => {
  it("still returns the old fields for a day month", () => {
    const resolved = resolveMonthCompliance({
      monthKey: "2026-09",
      currentMonthKey: "2026-10",
      qualifyingDays: 8,
      monthlyDaysTarget: 8,
      hasMonthExemption: false,
      exemptDayKeysInMonth: [],
      qualifyingDayKeys: new Set(septKeys()),
    });
    expect(resolved.status).toBe("earned");
    expect(resolved.metTarget).toBe(true);
  });
});

function septKeys(): string[] {
  return ["01", "02", "03", "04", "07", "08", "09", "10"].map((d) => `2026-09-${d}`);
}

describe("points display helpers", () => {
  it("formats the progress, rule and hint", () => {
    expect(formatPointsProgress(3, 8)).toBe("3 of 8 points");
    expect(formatBaseOfficeDayRule("Pune", 4)).toBe("Pune day = 4 points");
    expect(formatBaseOfficeDayRule("Kolkata", 1)).toBe("Kolkata day = 1 point");
    expect(formatBaseOfficeDayRule(null, 4)).toBeNull();
    expect(formatPointsHint({ pointsEarned: 3, pointsTarget: 8, dayRule: "Pune day = 4 points" })).toBe(
      "3 of 8 points (Pune day = 4 points)",
    );
    expect(formatPointsHint({ pointsEarned: 3, pointsTarget: 8 })).toBe("3 of 8 points");
  });

  it("labels points still to go", () => {
    expect(pointsToGoLabel(3, 8)).toBe("5 points to go");
    expect(pointsToGoLabel(7, 8)).toBe("1 point to go");
    expect(pointsToGoLabel(8, 8)).toBe("Monthly points target met");
  });

  it("year tooltip shows points only for points months", () => {
    const base = {
      monthKey: "2026-10",
      metTarget: true,
      qualifyingDays: 2,
      monthlyDaysTarget: 8,
      status: "earned" as const,
    };
    expect(yearMonthTooltipText(base, "2026-10", TZ)).toContain("2/8 qualifying days");
    const points = yearMonthTooltipText(
      { ...base, scoringMode: "points", pointsEarned: 8, pointsTarget: 8 },
      "2026-10",
      TZ,
    );
    expect(points).toContain("8/8 points");
    expect(points).not.toContain("qualifying days");
  });
});

describe("monthly snapshot message", () => {
  const base = {
    monthKey: "2026-10",
    timezone: TZ,
    qualifyingDays: 2,
    monthlyDaysTarget: 8,
    remainingDays: 6,
    todayMetTarget: true,
    hoursTarget: 5,
  };

  it("keeps the day wording for day months", () => {
    const msg = buildMonthlySnapshotMessage({ ...base, scoringMode: "days" });
    expect(msg).toContain("2 of 8 days completed, including today");
    expect(msg).not.toContain("points");
  });

  it("uses points for points months", () => {
    const msg = buildMonthlySnapshotMessage({
      ...base,
      scoringMode: "points",
      pointsEarned: 4,
      pointsTarget: 8,
      remainingPoints: 4,
    });
    expect(msg).toContain("4 of 8 points earned, including today");
    expect(msg).toContain("4 more points to go");
  });

  it("says the target is complete when no points remain", () => {
    const msg = buildMonthlySnapshotMessage({
      ...base,
      scoringMode: "points",
      pointsEarned: 8,
      pointsTarget: 8,
      remainingPoints: 0,
    });
    expect(msg).toContain("8 of 8 points earned");
    expect(msg).toContain("monthly target is complete");
  });
});
