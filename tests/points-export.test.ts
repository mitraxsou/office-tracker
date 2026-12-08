import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/db", () => ({ prisma: {} }));
vi.mock("../src/lib/planner/base-office-service", () => ({
  getBaseOfficeHistory: vi.fn(),
  getBaseOfficeHistoryForUsers: vi.fn(),
}));

import {
  pointsCellForDay,
  rangeIncludesPointsMonth,
  shiftDayKey,
  type UserPointsExportData,
} from "../src/lib/points-export";

const PUNE = { officeId: "pune-1", pointsPerDay: 4, effectiveFrom: "2026-01-01" };

describe("rangeIncludesPointsMonth", () => {
  it("is false when the start month is empty", () => {
    expect(rangeIncludesPointsMonth({ fromKey: "2026-10-01", toKey: "2026-10-31" }, "")).toBe(false);
  });

  it("is false for a range that ends before the start month", () => {
    expect(
      rangeIncludesPointsMonth({ fromKey: "2026-08-01", toKey: "2026-09-30" }, "2026-10"),
    ).toBe(false);
  });

  it("is true when the range reaches the start month", () => {
    expect(
      rangeIncludesPointsMonth({ fromKey: "2026-04-01", toKey: "2027-03-31" }, "2026-10"),
    ).toBe(true);
  });
});

describe("pointsCellForDay", () => {
  const data: UserPointsExportData = {
    baseOfficeHistory: [PUNE],
    dayOffices: { "2026-10-06": [{ officeId: "kol-1", pointsPerDay: 1 }] },
  };

  it("is empty for day months", () => {
    expect(pointsCellForDay("2026-09-05", 6, data, "2026-10")).toBe("");
  });

  it("is zero without office presence", () => {
    expect(pointsCellForDay("2026-10-05", 0, data, "2026-10")).toBe("0");
  });

  it("uses the base office, and a day tag when set", () => {
    expect(pointsCellForDay("2026-10-05", 6, data, "2026-10")).toBe("4");
    expect(pointsCellForDay("2026-10-06", 6, data, "2026-10")).toBe("1");
  });

  it("gives one point with no base office", () => {
    expect(
      pointsCellForDay("2026-10-05", 6, { baseOfficeHistory: [], dayOffices: {} }, "2026-10"),
    ).toBe("1");
  });
});

describe("shiftDayKey", () => {
  it("moves across month and year edges", () => {
    expect(shiftDayKey("2026-10-01", -1)).toBe("2026-09-30");
    expect(shiftDayKey("2026-12-31", 1)).toBe("2027-01-01");
  });
});
