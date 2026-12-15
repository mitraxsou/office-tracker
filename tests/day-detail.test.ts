import { describe, expect, it } from "vitest";
import { dayCountsAsVisited } from "../src/lib/monthly-progress";
import { dayCorrectionIssueType } from "../src/lib/day-detail-types";
import {
  daySpanMsForDay,
  firstOfficeInMsForDay,
  lastOfficeOutMsForDay,
} from "../src/lib/visits";

const dayStart = new Date("2026-12-09T00:00:00+05:30");
const dayEnd = new Date("2026-12-09T23:59:59.999+05:30");
const params = {
  dayStart,
  dayEnd,
  now: new Date("2026-12-15T10:00:00+05:30"),
  staleMs: 15 * 60 * 1000,
  lastHeartbeatAt: null,
};

function visit(id: string, start: string, end: string) {
  return {
    id,
    source: "wifi",
    ssid: "OfficeConnect",
    startAt: new Date(start),
    endAt: new Date(end),
    updatedAt: new Date(end),
  };
}

describe("lastOfficeOutMsForDay", () => {
  it("returns null when there are no visits", () => {
    expect(lastOfficeOutMsForDay([], params)).toBeNull();
  });

  it("ends at the latest checkout and matches first-in plus day span", () => {
    const visits = [
      visit("a", "2026-12-09T09:30:00+05:30", "2026-12-09T11:00:00+05:30"),
      visit("b", "2026-12-09T13:00:00+05:30", "2026-12-09T15:30:00+05:30"),
    ];
    const first = firstOfficeInMsForDay(visits, params);
    const last = lastOfficeOutMsForDay(visits, params);
    expect(first).toBe(new Date("2026-12-09T09:30:00+05:30").getTime());
    expect(last).toBe(new Date("2026-12-09T15:30:00+05:30").getTime());
    expect(last! - first!).toBe(daySpanMsForDay(visits, params));
  });
});

describe("office visit vs hours target", () => {
  it("counts any office time as a visit", () => {
    expect(dayCountsAsVisited(0)).toBe(false);
    expect(dayCountsAsVisited(0.5)).toBe(true);
    expect(dayCountsAsVisited(5)).toBe(true);
  });

  it("tags day-level correction requests by day", () => {
    expect(dayCorrectionIssueType("2026-12-09")).toBe("day:2026-12-09");
  });
});
