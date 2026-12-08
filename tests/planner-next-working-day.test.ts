import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/in-app-notifications", () => ({ createInAppNotification: vi.fn() }));
vi.mock("@/lib/out-of-office", () => ({ isUserOutOfOffice: vi.fn() }));
vi.mock("@/lib/power-automate-notify", () => ({ postWebhookPayload: vi.fn() }));
vi.mock("@/lib/planner/feature-flags", () => ({ isPlannerEnabled: () => true }));
vi.mock("@/lib/planner/pilot-service", () => ({ canNotifyPlannerUser: vi.fn() }));
vi.mock("@/lib/planner/recurring-service", () => ({ resolvePlansForDays: vi.fn() }));

import {
  addDaysToDayKey,
  formatDayLabel,
  isWeekendDayKey,
  nextWorkingDayKey,
} from "@/lib/planner/digest-service";

describe("nextWorkingDayKey", () => {
  it("returns the next calendar day from Monday to Thursday", () => {
    expect(nextWorkingDayKey("2026-12-07")).toBe("2026-12-08"); // Monday
    expect(nextWorkingDayKey("2026-12-08")).toBe("2026-12-09"); // Tuesday
    expect(nextWorkingDayKey("2026-12-09")).toBe("2026-12-10"); // Wednesday
    expect(nextWorkingDayKey("2026-12-10")).toBe("2026-12-11"); // Thursday
  });

  it("covers Monday on Friday", () => {
    expect(nextWorkingDayKey("2026-12-11")).toBe("2026-12-14");
  });

  it("gives Monday when the send day is Saturday or Sunday", () => {
    expect(nextWorkingDayKey("2026-12-12")).toBe("2026-12-14"); // Saturday
    expect(nextWorkingDayKey("2026-12-13")).toBe("2026-12-14"); // Sunday
  });

  it("crosses month and year ends", () => {
    expect(nextWorkingDayKey("2026-12-31")).toBe("2027-01-01"); // Thursday
    expect(nextWorkingDayKey("2027-01-01")).toBe("2027-01-04"); // Friday
    expect(nextWorkingDayKey("2026-02-27")).toBe("2026-03-02"); // Friday
  });

  it("never returns a Saturday or a Sunday", () => {
    let day = "2026-12-01";
    for (let i = 0; i < 60; i++) {
      expect(isWeekendDayKey(nextWorkingDayKey(day))).toBe(false);
      day = addDaysToDayKey(day, 1);
    }
  });
});

describe("isWeekendDayKey and labels", () => {
  it("flags Saturday and Sunday only", () => {
    expect(isWeekendDayKey("2026-12-11")).toBe(false);
    expect(isWeekendDayKey("2026-12-12")).toBe(true);
    expect(isWeekendDayKey("2026-12-13")).toBe(true);
    expect(isWeekendDayKey("2026-12-14")).toBe(false);
  });

  it("formats the day label without dashes", () => {
    expect(formatDayLabel("2026-12-09")).toBe("Wednesday 9 December");
    expect(formatDayLabel("2026-12-14")).toBe("Monday 14 December");
  });
});
