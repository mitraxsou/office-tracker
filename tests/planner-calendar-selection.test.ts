import { describe, expect, it } from "vitest";
import {
  EMPTY_SELECTION,
  WEEKDAY_CHIPS,
  addDaysToKey,
  allWeekdayDayKeys,
  applyDayClick,
  applyDragSelection,
  dayKeysBetween,
  editableDayKeys,
  editableDaysInMonth,
  editableMonthTabs,
  formatDayKeyShort,
  isDayEditable,
  isGroupSelected,
  isMonthEditable,
  selectionSummary,
  toggleDayGroup,
  weekdayChipDayKeys,
  weekdayChipFor,
} from "@/lib/planner/calendar-selection";

// 2026-12-08 is a Tuesday.
const TODAY = "2026-12-08";

describe("editable month rule", () => {
  it("allows only the current and the next month", () => {
    expect(isMonthEditable("2026-12", TODAY)).toBe(true);
    expect(isMonthEditable("2027-01", TODAY)).toBe(true);
    expect(isMonthEditable("2026-11", TODAY)).toBe(false);
    expect(isMonthEditable("2027-02", TODAY)).toBe(false);
  });

  it("rolls the next month across the year end", () => {
    const [current, next] = editableMonthTabs(TODAY);
    expect(current).toEqual({ monthKey: "2026-12", label: "This month" });
    expect(next).toEqual({ monthKey: "2027-01", label: "Next month" });
  });

  it("treats today as editable and yesterday as read-only", () => {
    expect(isDayEditable("2026-12-08", TODAY)).toBe(true);
    expect(isDayEditable("2026-12-07", TODAY)).toBe(false);
    expect(isDayEditable("2026-12-31", TODAY)).toBe(true);
    expect(isDayEditable("2027-01-31", TODAY)).toBe(true);
    expect(isDayEditable("2027-02-01", TODAY)).toBe(false);
    expect(isDayEditable("not-a-day", TODAY)).toBe(false);
  });

  it("lists no editable days for a month outside the window", () => {
    expect(editableDaysInMonth("2026-11", TODAY)).toEqual([]);
    expect(editableDaysInMonth("2027-02", TODAY)).toEqual([]);
  });

  it("drops past days from this month and keeps every day of next month", () => {
    const thisMonth = editableDaysInMonth("2026-12", TODAY);
    expect(thisMonth[0]).toBe("2026-12-08");
    expect(thisMonth).toHaveLength(24);
    expect(editableDaysInMonth("2027-01", TODAY)).toHaveLength(31);
  });

  it("sorts, de-duplicates and filters a list of keys", () => {
    expect(editableDayKeys(["2026-12-10", "2026-12-02", "2026-12-10", "2026-12-09"], TODAY)).toEqual([
      "2026-12-09",
      "2026-12-10",
    ]);
  });
});

describe("day key helpers", () => {
  it("adds days across month and year ends", () => {
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToKey("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("builds an inclusive range in either direction", () => {
    expect(dayKeysBetween("2026-12-09", "2026-12-11")).toEqual([
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
    ]);
    expect(dayKeysBetween("2026-12-11", "2026-12-09")).toEqual(dayKeysBetween("2026-12-09", "2026-12-11"));
    expect(dayKeysBetween("2026-12-30", "2027-01-02")).toHaveLength(4);
    expect(dayKeysBetween("bad", "2026-12-09")).toEqual([]);
  });

  it("formats short labels and counts", () => {
    expect(formatDayKeyShort("2026-12-09")).toBe("Wed 9 Dec");
    expect(selectionSummary(0)).toBe("No days selected");
    expect(selectionSummary(1)).toBe("1 day selected");
    expect(selectionSummary(3)).toBe("3 days selected");
  });
});

describe("click selection", () => {
  it("selects one day on a plain click", () => {
    const state = applyDayClick(EMPTY_SELECTION, "2026-12-10", TODAY);
    expect(state).toEqual({ selected: ["2026-12-10"], anchor: "2026-12-10" });
  });

  it("replaces the selection on a second plain click", () => {
    const first = applyDayClick(EMPTY_SELECTION, "2026-12-10", TODAY);
    const second = applyDayClick(first, "2026-12-14", TODAY);
    expect(second).toEqual({ selected: ["2026-12-14"], anchor: "2026-12-14" });
  });

  it("clears the selection when the only selected day is clicked again", () => {
    const first = applyDayClick(EMPTY_SELECTION, "2026-12-10", TODAY);
    expect(applyDayClick(first, "2026-12-10", TODAY)).toEqual(EMPTY_SELECTION);
  });

  it("selects a range on shift-click from the anchor", () => {
    const first = applyDayClick(EMPTY_SELECTION, "2026-12-10", TODAY);
    const ranged = applyDayClick(first, "2026-12-14", TODAY, { shift: true });
    expect(ranged.selected).toEqual([
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
    ]);
    expect(ranged.anchor).toBe("2026-12-10");
  });

  it("keeps the anchor for a second shift-click and works backwards", () => {
    const first = applyDayClick(EMPTY_SELECTION, "2026-12-14", TODAY);
    const ranged = applyDayClick(first, "2026-12-12", TODAY, { shift: true });
    expect(ranged.selected).toEqual(["2026-12-12", "2026-12-13", "2026-12-14"]);
    const shorter = applyDayClick(ranged, "2026-12-14", TODAY, { shift: true });
    expect(shorter.selected).toEqual(["2026-12-14"]);
  });

  it("acts as a plain click when shift is held but there is no anchor", () => {
    const state = applyDayClick(EMPTY_SELECTION, "2026-12-10", TODAY, { shift: true });
    expect(state).toEqual({ selected: ["2026-12-10"], anchor: "2026-12-10" });
  });

  it("ignores past days and days outside the window", () => {
    expect(applyDayClick(EMPTY_SELECTION, "2026-12-07", TODAY)).toBe(EMPTY_SELECTION);
    expect(applyDayClick(EMPTY_SELECTION, "2027-02-01", TODAY)).toBe(EMPTY_SELECTION);
  });

  it("drops past days from a range that starts in the past side of today", () => {
    const anchored = { selected: ["2026-12-09"], anchor: "2026-12-09" };
    // Shift-click on a past day is ignored, so the selection stays as it was.
    expect(applyDayClick(anchored, "2026-12-03", TODAY, { shift: true })).toBe(anchored);
  });

  it("adds and removes single days in toggle mode", () => {
    let state = applyDayClick(EMPTY_SELECTION, "2026-12-10", TODAY, { toggle: true });
    state = applyDayClick(state, "2026-12-15", TODAY, { toggle: true });
    state = applyDayClick(state, "2026-12-12", TODAY, { toggle: true });
    expect(state.selected).toEqual(["2026-12-10", "2026-12-12", "2026-12-15"]);
    state = applyDayClick(state, "2026-12-12", TODAY, { toggle: true });
    expect(state.selected).toEqual(["2026-12-10", "2026-12-15"]);
  });

  it("clears the anchor when the last toggled day is removed", () => {
    let state = applyDayClick(EMPTY_SELECTION, "2026-12-10", TODAY, { toggle: true });
    state = applyDayClick(state, "2026-12-10", TODAY, { toggle: true });
    expect(state).toEqual({ selected: [], anchor: null });
  });
});

describe("drag selection", () => {
  it("selects the range between the anchor and the current cell", () => {
    expect(applyDragSelection("2026-12-10", "2026-12-12", TODAY)).toEqual({
      selected: ["2026-12-10", "2026-12-11", "2026-12-12"],
      anchor: "2026-12-10",
    });
  });

  it("works when dragging backwards", () => {
    expect(applyDragSelection("2026-12-12", "2026-12-10", TODAY).selected).toEqual([
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
    ]);
  });

  it("does not start from a past day", () => {
    expect(applyDragSelection("2026-12-02", "2026-12-10", TODAY)).toEqual(EMPTY_SELECTION);
  });

  it("drops past days when the drag crosses back over today", () => {
    expect(applyDragSelection("2026-12-09", "2026-12-04", TODAY).selected).toEqual([
      "2026-12-08",
      "2026-12-09",
    ]);
  });
});

describe("weekday chips", () => {
  it("maps Mon to Fri onto weekday numbers 1 to 5", () => {
    expect(WEEKDAY_CHIPS.map((chip) => [chip.label, chip.weekday])).toEqual([
      ["Mon", 1],
      ["Tue", 2],
      ["Wed", 3],
      ["Thu", 4],
      ["Fri", 5],
    ]);
    expect(weekdayChipFor(3)?.label).toBe("Wed");
    expect(weekdayChipFor(0)).toBeNull();
    expect(weekdayChipFor(6)).toBeNull();
  });

  it("lists the Wednesdays of next month", () => {
    expect(weekdayChipDayKeys("2027-01", 3, TODAY)).toEqual([
      "2027-01-06",
      "2027-01-13",
      "2027-01-20",
      "2027-01-27",
    ]);
  });

  it("skips past Wednesdays in this month", () => {
    // 2026-12-02 is a Wednesday before today and is dropped.
    expect(weekdayChipDayKeys("2026-12", 3, TODAY)).toEqual([
      "2026-12-09",
      "2026-12-16",
      "2026-12-23",
      "2026-12-30",
    ]);
  });

  it("gives nothing for a month outside the window", () => {
    expect(weekdayChipDayKeys("2027-03", 3, TODAY)).toEqual([]);
    expect(allWeekdayDayKeys("2026-11", TODAY)).toEqual([]);
  });

  it("lists only Monday to Friday for all weekdays", () => {
    const keys = allWeekdayDayKeys("2027-01", TODAY);
    // January 2027 has 21 weekdays.
    expect(keys).toHaveLength(21);
    expect(keys[0]).toBe("2027-01-01");
    expect(keys).not.toContain("2027-01-02");
    expect(keys).not.toContain("2027-01-03");
  });

  it("adds a chip group, then removes it on the next press", () => {
    const wednesdays = weekdayChipDayKeys("2027-01", 3, TODAY);
    const added = toggleDayGroup(EMPTY_SELECTION, wednesdays);
    expect(added.selected).toEqual(wednesdays);
    expect(isGroupSelected(added.selected, wednesdays)).toBe(true);
    const removed = toggleDayGroup(added, wednesdays);
    expect(removed).toEqual({ selected: [], anchor: null });
  });

  it("keeps other selected days when a chip is added or removed", () => {
    const fridays = weekdayChipDayKeys("2027-01", 5, TODAY);
    const start = applyDayClick(EMPTY_SELECTION, "2027-01-04", TODAY);
    const added = toggleDayGroup(start, fridays);
    expect(added.selected).toEqual([...fridays, "2027-01-04"].sort());
    const removed = toggleDayGroup(added, fridays);
    expect(removed.selected).toEqual(["2027-01-04"]);
  });

  it("completes a partly selected group instead of clearing it", () => {
    const mondays = weekdayChipDayKeys("2027-01", 1, TODAY);
    const partial = applyDayClick(EMPTY_SELECTION, mondays[0]!, TODAY);
    const completed = toggleDayGroup(partial, mondays);
    expect(completed.selected).toEqual(mondays);
  });

  it("leaves the selection alone for an empty group", () => {
    const state = applyDayClick(EMPTY_SELECTION, "2026-12-10", TODAY);
    expect(toggleDayGroup(state, [])).toBe(state);
    expect(isGroupSelected(state.selected, [])).toBe(false);
  });
});
