import { describe, expect, it } from "vitest";
import {
  editableMonthKeys,
  isValidDayKey,
  isValidTimeString,
  validateBulkDayKeys,
  validateDayEntries,
  validateEditableDayKey,
  validateEditableMonthKey,
  validatePlanEntry,
  validateTimeRange,
  weekdayOfDayKey,
} from "@/lib/planner/plan-validation";
import { resolveDayPlan } from "@/lib/planner/resolve-plan";
import {
  formatLocationPointsLabel,
  validateLocationName,
  validateOfficeName,
  validatePointsPerDay,
} from "@/lib/planner/office-validation";

describe("time strings", () => {
  it("accepts HH:MM in 24 hour form", () => {
    expect(isValidTimeString("00:00")).toBe(true);
    expect(isValidTimeString("09:30")).toBe(true);
    expect(isValidTimeString("23:59")).toBe(true);
  });

  it("rejects other shapes", () => {
    for (const bad of ["9:30", "24:00", "12:60", "1230", "12:5", "ab:cd", "", null, 930]) {
      expect(isValidTimeString(bad)).toBe(false);
    }
  });
});

describe("day keys and weekdays", () => {
  it("validates real calendar dates", () => {
    expect(isValidDayKey("2026-12-31")).toBe(true);
    expect(isValidDayKey("2028-02-29")).toBe(true);
    expect(isValidDayKey("2026-02-29")).toBe(false);
    expect(isValidDayKey("2026-13-01")).toBe(false);
    expect(isValidDayKey("2026-1-01")).toBe(false);
  });

  it("uses Sunday as 0", () => {
    expect(weekdayOfDayKey("2026-12-06")).toBe(0);
    expect(weekdayOfDayKey("2026-12-07")).toBe(1);
    expect(weekdayOfDayKey("2026-12-09")).toBe(3);
    expect(weekdayOfDayKey("2026-12-12")).toBe(6);
  });
});

describe("editable window", () => {
  const today = "2026-12-08";

  it("lists the current and next month, across a year end", () => {
    expect(editableMonthKeys(today)).toEqual(["2026-12", "2027-01"]);
    expect(editableMonthKeys("2026-03-15")).toEqual(["2026-03", "2026-04"]);
  });

  it("allows today and later days in the current and next month", () => {
    expect(validateEditableDayKey("2026-12-08", today).ok).toBe(true);
    expect(validateEditableDayKey("2026-12-31", today).ok).toBe(true);
    expect(validateEditableDayKey("2027-01-31", today).ok).toBe(true);
  });

  it("rejects past days even inside the current month", () => {
    const result = validateEditableDayKey("2026-12-07", today);
    expect(result).toEqual({ ok: false, error: "Past days cannot be edited" });
  });

  it("rejects months beyond next month", () => {
    const result = validateEditableDayKey("2027-02-01", today);
    expect(result.ok).toBe(false);
  });

  it("rejects malformed day keys", () => {
    expect(validateEditableDayKey("tomorrow", today).ok).toBe(false);
    expect(validateEditableDayKey(undefined, today).ok).toBe(false);
  });

  it("limits month keys to the current and next month", () => {
    expect(validateEditableMonthKey("2026-12", today).ok).toBe(true);
    expect(validateEditableMonthKey("2027-01", today).ok).toBe(true);
    expect(validateEditableMonthKey("2026-11", today).ok).toBe(false);
    expect(validateEditableMonthKey("2027-02", today).ok).toBe(false);
    expect(validateEditableMonthKey("2026-13", today).ok).toBe(false);
  });
});

describe("time range", () => {
  it("allows no times for a preset slot", () => {
    expect(validateTimeRange("morning", undefined, undefined)).toEqual({
      ok: true,
      value: { startTime: null, endTime: null },
    });
    expect(validateTimeRange("any", "", "")).toEqual({
      ok: true,
      value: { startTime: null, endTime: null },
    });
  });

  it("requires both times for a custom slot", () => {
    expect(validateTimeRange("custom", null, null).ok).toBe(false);
    expect(validateTimeRange("custom", "10:00", null).ok).toBe(false);
  });

  it("requires start and end together", () => {
    expect(validateTimeRange("morning", "09:00", undefined).ok).toBe(false);
    expect(validateTimeRange("morning", undefined, "12:00").ok).toBe(false);
  });

  it("requires the end to be after the start", () => {
    expect(validateTimeRange("custom", "10:00", "10:00")).toEqual({
      ok: false,
      error: "End time must be after start time",
    });
    expect(validateTimeRange("custom", "11:00", "10:00").ok).toBe(false);
    expect(validateTimeRange("custom", "10:00", "10:01").ok).toBe(true);
  });

  it("rejects times that are not HH:MM", () => {
    expect(validateTimeRange("custom", "9am", "5pm").ok).toBe(false);
    expect(validateTimeRange("custom", "09:00", "25:00").ok).toBe(false);
  });
});

describe("plan entry", () => {
  it("defaults slot to any and trims the note", () => {
    const result = validatePlanEntry({ officeId: " off-1 ", note: "  team lunch  " });
    expect(result).toEqual({
      ok: true,
      value: {
        officeId: "off-1",
        slot: "any",
        startTime: null,
        endTime: null,
        note: "team lunch",
        skip: false,
      },
    });
  });

  it("needs an office", () => {
    expect(validatePlanEntry({ slot: "morning" }).ok).toBe(false);
    expect(validatePlanEntry({ officeId: "  " }).ok).toBe(false);
  });

  it("rejects an unknown slot", () => {
    expect(validatePlanEntry({ officeId: "o", slot: "lunch" }).ok).toBe(false);
  });

  it("rejects a note over 200 characters", () => {
    expect(validatePlanEntry({ officeId: "o", note: "x".repeat(201) }).ok).toBe(false);
    expect(validatePlanEntry({ officeId: "o", note: "x".repeat(200) }).ok).toBe(true);
  });

  it("clears slot, times and note on a skip entry", () => {
    const result = validatePlanEntry({
      officeId: "o",
      skip: true,
      slot: "morning",
      startTime: "09:00",
      endTime: "10:00",
      note: "ignored",
    });
    expect(result).toEqual({
      ok: true,
      value: { officeId: "o", slot: "any", startTime: null, endTime: null, note: null, skip: true },
    });
  });

  it("allows several offices on one day but not the same office twice", () => {
    const ok = validateDayEntries([
      { officeId: "pune", slot: "morning" },
      { officeId: "kolkata", slot: "evening", startTime: "17:00", endTime: "19:00" },
    ]);
    expect(ok.ok).toBe(true);
    const dup = validateDayEntries([{ officeId: "pune" }, { officeId: "pune" }]);
    expect(dup.ok).toBe(false);
  });
});

describe("bulk days", () => {
  const today = "2026-12-08";

  it("dedupes and sorts valid days", () => {
    const result = validateBulkDayKeys(["2026-12-11", "2026-12-09", "2026-12-11"], today);
    expect(result).toEqual({ ok: true, value: ["2026-12-09", "2026-12-11"] });
  });

  it("rejects the whole batch when one day is in the past", () => {
    const result = validateBulkDayKeys(["2026-12-09", "2026-12-01"], today);
    expect(result.ok).toBe(false);
  });

  it("rejects an empty list and a non array", () => {
    expect(validateBulkDayKeys([], today).ok).toBe(false);
    expect(validateBulkDayKeys("2026-12-09", today).ok).toBe(false);
  });
});

describe("resolveDayPlan (recurring and skip)", () => {
  // 2026-12-09 is a Wednesday (3), 2026-12-10 is a Thursday (4).
  const recurring = [
    { weekday: 3, officeId: "pune", slot: "morning", startTime: null, endTime: null },
    { weekday: 5, officeId: "pune", slot: "any", startTime: null, endTime: null },
  ];

  it("uses the recurring rule when there is no explicit entry", () => {
    const plan = resolveDayPlan("2026-12-09", [], recurring);
    expect(plan.source).toBe("recurring");
    expect(plan.entries).toHaveLength(1);
    expect(plan.entries[0]).toMatchObject({ officeId: "pune", slot: "morning" });
  });

  it("returns nothing on a weekday without a rule", () => {
    expect(resolveDayPlan("2026-12-10", [], recurring)).toEqual({
      dayKey: "2026-12-10",
      source: "none",
      entries: [],
    });
  });

  it("explicit entries replace the recurring rule", () => {
    const plan = resolveDayPlan(
      "2026-12-09",
      [
        {
          dayKey: "2026-12-09",
          officeId: "kolkata",
          slot: "evening",
          startTime: "17:00",
          endTime: "19:00",
          note: null,
          skip: false,
        },
      ],
      recurring,
    );
    expect(plan.source).toBe("explicit");
    expect(plan.entries.map((e) => e.officeId)).toEqual(["kolkata"]);
  });

  it("a skip row suppresses the recurring rule for that day only", () => {
    const skip = [
      {
        dayKey: "2026-12-09",
        officeId: "pune",
        slot: "any",
        startTime: null,
        endTime: null,
        note: null,
        skip: true,
      },
    ];
    expect(resolveDayPlan("2026-12-09", skip, recurring)).toEqual({
      dayKey: "2026-12-09",
      source: "skipped",
      entries: [],
    });
    // The next Wednesday still uses the rule.
    expect(resolveDayPlan("2026-12-16", skip, recurring).source).toBe("recurring");
  });
});

describe("office validation and labels", () => {
  it("formats points per day with singular and plural", () => {
    expect(formatLocationPointsLabel("Pune", 4)).toBe("Pune, 4 points per day");
    expect(formatLocationPointsLabel("Kolkata", 1)).toBe("Kolkata, 1 point per day");
  });

  it("validates points per day as a whole number from 1 to 8", () => {
    expect(validatePointsPerDay(4).ok).toBe(true);
    expect(validatePointsPerDay(0).ok).toBe(false);
    expect(validatePointsPerDay(2.5).ok).toBe(false);
    expect(validatePointsPerDay("4").ok).toBe(false);
    expect(validatePointsPerDay(9).ok).toBe(false);
  });

  it("collapses spaces and rejects empty names", () => {
    expect(validateLocationName("  Navi   Mumbai ")).toEqual({ ok: true, value: "Navi Mumbai" });
    expect(validateLocationName("   ").ok).toBe(false);
    expect(validateOfficeName("").ok).toBe(false);
    expect(validateOfficeName("Pune Baner").ok).toBe(true);
  });
});
