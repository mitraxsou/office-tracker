import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    dayOfficeTag: { findUnique: vi.fn() },
    office: { findUnique: vi.fn() },
    arrivalDispatch: { create: vi.fn(), deleteMany: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn() },
  },
  enabled: { value: true },
  isUserOutOfOffice: vi.fn(),
  getAudienceForUser: vi.fn(),
  canNotifyPlannerUser: vi.fn(),
  resolvePlansForDays: vi.fn(),
  getCurrentBaseOffice: vi.fn(),
  createInAppNotification: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/planner/feature-flags", () => ({ isPlannerEnabled: () => mocks.enabled.value }));
vi.mock("@/lib/out-of-office", () => ({ isUserOutOfOffice: mocks.isUserOutOfOffice }));
vi.mock("@/lib/in-app-notifications", () => ({
  createInAppNotification: mocks.createInAppNotification,
}));
vi.mock("@/lib/planner/subscription-service", () => ({
  getAudienceForUser: mocks.getAudienceForUser,
}));
vi.mock("@/lib/planner/pilot-service", () => ({ canNotifyPlannerUser: mocks.canNotifyPlannerUser }));
vi.mock("@/lib/planner/recurring-service", () => ({ resolvePlansForDays: mocks.resolvePlansForDays }));
vi.mock("@/lib/planner/base-office-service", () => ({
  getCurrentBaseOffice: mocks.getCurrentBaseOffice,
}));

import {
  arrivalNotificationType,
  fanOutArrival,
  formatArrivalMessage,
  formatPlannedTime,
} from "@/lib/planner/arrival-fanout";
import { inAppNotificationTitle, isAutoDismissInAppType } from "@/lib/in-app-notification-ui";

// 2026-12-08 10:00 UTC is 15:30 on Tuesday 2026-12-08 in Asia/Kolkata.
const NOW = new Date("2026-12-08T10:00:00.000Z");
const DAY = "2026-12-08";
const TZ = "Asia/Kolkata";

function follower(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    userId,
    arrivalAlerts: true,
    digestEnabled: true,
    digestChannel: "app",
    ...overrides,
  };
}

function setFollowers(...members: ReturnType<typeof follower>[]) {
  mocks.getAudienceForUser.mockResolvedValue({
    followers: members,
    locationSubscribers: [],
    all: members,
  });
  mocks.prisma.user.findMany.mockResolvedValue(
    members.map((member) => ({ id: member.userId, timezone: TZ })),
  );
}

describe("arrival message and in-app type", () => {
  it("adds the time part only when a time was planned", () => {
    expect(
      formatArrivalMessage({ name: "Asha", officeName: "Pune Tower A", source: "plan", time: "09:00-13:00" }),
    ).toBe("Asha is in the office today (planned: Pune Tower A, 09:00-13:00)");
    expect(
      formatArrivalMessage({ name: "Asha", officeName: "Pune Tower A", source: "plan", time: null }),
    ).toBe("Asha is in the office today (planned: Pune Tower A)");
    expect(
      formatArrivalMessage({ name: "Asha", officeName: "Kolkata HQ", source: "base", time: null }),
    ).toBe("Asha is in the office today (Kolkata HQ)");
  });

  it("derives the time from a custom range or a named slot", () => {
    expect(formatPlannedTime({ slot: "custom", startTime: "09:00", endTime: "11:30" })).toBe("09:00-11:30");
    expect(formatPlannedTime({ slot: "morning", startTime: null, endTime: null })).toBe("morning");
    expect(formatPlannedTime({ slot: "any", startTime: null, endTime: null })).toBeNull();
  });

  it("has a title and auto-dismisses, with a per-person suffix", () => {
    const type = arrivalNotificationType("target-1");
    expect(type).toBe("planner_arrival:target-1");
    expect(inAppNotificationTitle(type)).toBe("Colleague in the office");
    expect(isAutoDismissInAppType(type)).toBe(true);
    expect(isAutoDismissInAppType("planner_digest")).toBe(false);
    expect(inAppNotificationTitle("planner_digest")).toBe("Tomorrow in the office");
  });
});

describe("fanOutArrival", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.value = true;
    mocks.isUserOutOfOffice.mockResolvedValue(false);
    mocks.canNotifyPlannerUser.mockResolvedValue(true);
    mocks.prisma.user.findUnique.mockResolvedValue({
      name: "Asha Rao",
      preferredName: null,
      email: "asha@example.com",
    });
    mocks.prisma.dayOfficeTag.findUnique.mockResolvedValue(null);
    mocks.prisma.office.findUnique.mockResolvedValue({ name: "Pune Tower A" });
    mocks.prisma.arrivalDispatch.create.mockResolvedValue({});
    mocks.prisma.arrivalDispatch.deleteMany.mockResolvedValue({ count: 1 });
    mocks.resolvePlansForDays.mockResolvedValue(
      new Map([
        [
          DAY,
          {
            dayKey: DAY,
            source: "explicit",
            entries: [
              { officeId: "o1", slot: "custom", startTime: "09:00", endTime: "13:00", note: null },
            ],
          },
        ],
      ]),
    );
    mocks.getCurrentBaseOffice.mockResolvedValue({ officeName: "Kolkata HQ" });
    mocks.createInAppNotification.mockResolvedValue({});
    setFollowers(follower("f1"));
  });

  it("does nothing when the planner flag is off", async () => {
    mocks.enabled.value = false;
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result.skipped).toBe("disabled");
    expect(mocks.getAudienceForUser).not.toHaveBeenCalled();
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
  });

  it("tells a follower once with the planned office and time", async () => {
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result).toMatchObject({ ok: true, followers: 1, notified: 1, duplicates: 0 });
    expect(mocks.prisma.arrivalDispatch.create).toHaveBeenCalledWith({
      data: { subscriberId: "f1", targetUserId: "target", dayKey: DAY },
    });
    expect(mocks.createInAppNotification).toHaveBeenCalledWith({
      userId: "f1",
      type: "planner_arrival:target",
      dayKey: DAY,
      message: "Asha Rao is in the office today (planned: Pune Tower A, 09:00-13:00)",
    });
  });

  it("does not tell a follower twice on the same day (unique ArrivalDispatch)", async () => {
    mocks.prisma.arrivalDispatch.create.mockRejectedValue({ code: "P2002" });
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result).toMatchObject({ followers: 1, notified: 0, duplicates: 1 });
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
  });

  it("skips followers who turned arrival alerts off or fail the pilot gate", async () => {
    setFollowers(
      follower("f1"),
      follower("f-off", { arrivalAlerts: false }),
      follower("f-not-pilot"),
    );
    mocks.canNotifyPlannerUser.mockImplementation(async (id: string) => id !== "f-not-pilot");

    const result = await fanOutArrival("target", DAY, TZ, NOW);

    expect(result.notified).toBe(1);
    expect(mocks.canNotifyPlannerUser).not.toHaveBeenCalledWith("f-off");
    const notified = mocks.createInAppNotification.mock.calls.map((call) => call[0].userId);
    expect(notified).toEqual(["f1"]);
    const dispatched = mocks.prisma.arrivalDispatch.create.mock.calls.map(
      (call) => call[0].data.subscriberId,
    );
    expect(dispatched).toEqual(["f1"]);
  });

  it("sends nothing when no follower passes the pilot gate", async () => {
    mocks.canNotifyPlannerUser.mockResolvedValue(false);
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result.skipped).toBe("no_followers");
    expect(mocks.prisma.arrivalDispatch.create).not.toHaveBeenCalled();
  });

  it("never notifies the target about themselves", async () => {
    setFollowers(follower("target"));
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result.skipped).toBe("no_followers");
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
  });

  it("skips when the target is out of office today", async () => {
    mocks.isUserOutOfOffice.mockResolvedValue(true);
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result.skipped).toBe("out_of_office");
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
  });

  it("skips when the target has no tag, plan or base office", async () => {
    mocks.resolvePlansForDays.mockResolvedValue(new Map([[DAY, { dayKey: DAY, source: "none", entries: [] }]]));
    mocks.getCurrentBaseOffice.mockResolvedValue(null);
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result.skipped).toBe("no_office");
    expect(mocks.prisma.arrivalDispatch.create).not.toHaveBeenCalled();
  });

  it("prefers the day's tag over the plan, and the plan over the base office", async () => {
    mocks.prisma.dayOfficeTag.findUnique.mockResolvedValue({
      officeId: "o2",
      office: { name: "Pune Tower B" },
    });
    await fanOutArrival("target", DAY, TZ, NOW);
    expect(mocks.createInAppNotification.mock.calls[0]![0].message).toBe(
      "Asha Rao is in the office today (Pune Tower B, 09:00-13:00)",
    );

    vi.clearAllMocks();
    setFollowers(follower("f1"));
    mocks.isUserOutOfOffice.mockResolvedValue(false);
    mocks.canNotifyPlannerUser.mockResolvedValue(true);
    mocks.prisma.user.findUnique.mockResolvedValue({ name: "Asha Rao", preferredName: null, email: "a@x.com" });
    mocks.prisma.dayOfficeTag.findUnique.mockResolvedValue(null);
    mocks.prisma.arrivalDispatch.create.mockResolvedValue({});
    mocks.resolvePlansForDays.mockResolvedValue(new Map([[DAY, { dayKey: DAY, source: "none", entries: [] }]]));
    mocks.getCurrentBaseOffice.mockResolvedValue({ officeName: "Kolkata HQ" });
    await fanOutArrival("target", DAY, TZ, NOW);
    expect(mocks.createInAppNotification.mock.calls[0]![0].message).toBe(
      "Asha Rao is in the office today (Kolkata HQ)",
    );
  });

  it("ignores a day that is not today in the target timezone", async () => {
    const result = await fanOutArrival("target", "2026-12-07", TZ, NOW);
    expect(result.skipped).toBe("not_today");
    expect(mocks.getAudienceForUser).not.toHaveBeenCalled();
  });

  it("uses the follower's own today as the in-app dayKey", async () => {
    // 2026-12-08 20:00 UTC: already 2026-12-09 in Kolkata, still 2026-12-08 in New York.
    const late = new Date("2026-12-08T20:00:00.000Z");
    mocks.prisma.user.findMany.mockResolvedValue([{ id: "f1", timezone: "America/New_York" }]);
    await fanOutArrival("target", "2026-12-09", TZ, late);
    expect(mocks.prisma.arrivalDispatch.create).toHaveBeenCalledWith({
      data: { subscriberId: "f1", targetUserId: "target", dayKey: "2026-12-09" },
    });
    expect(mocks.createInAppNotification.mock.calls[0]![0].dayKey).toBe("2026-12-08");
  });

  it("releases the dedupe row when the notification cannot be created", async () => {
    mocks.createInAppNotification.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    spy.mockRestore();
    expect(result.notified).toBe(0);
    expect(mocks.prisma.arrivalDispatch.deleteMany).toHaveBeenCalledWith({
      where: { subscriberId: "f1", targetUserId: "target", dayKey: DAY },
    });
  });

  it("hides the planned office and time when shareMyPlans is off (base office used)", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      name: "Asha Rao",
      preferredName: null,
      email: "asha@example.com",
      plannerPrefs: { shareMyPlans: false },
    });
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result).toMatchObject({ ok: true, notified: 1 });
    const message = mocks.createInAppNotification.mock.calls[0]![0].message as string;
    expect(message).toBe("Asha Rao is in the office today (Kolkata HQ)");
    expect(message).not.toContain("planned:");
    expect(message).not.toContain("09:00");
    expect(message).not.toContain("Pune Tower A");
    expect(mocks.resolvePlansForDays).not.toHaveBeenCalled();
  });

  it("hides the planned time when shareMyPlans is off but the day has a tag", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      name: "Asha Rao",
      preferredName: null,
      email: "asha@example.com",
      plannerPrefs: { shareMyPlans: false },
    });
    mocks.prisma.dayOfficeTag.findUnique.mockResolvedValue({
      officeId: "o1",
      office: { name: "Pune Tower B" },
    });
    await fanOutArrival("target", DAY, TZ, NOW);
    const message = mocks.createInAppNotification.mock.calls[0]![0].message as string;
    expect(message).toBe("Asha Rao is in the office today (Pune Tower B)");
    expect(message).not.toContain("planned:");
    expect(message).not.toContain("09:00");
  });

  it("skips with no_office when shareMyPlans is off and only a plan exists", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      name: "Asha Rao",
      preferredName: null,
      email: "asha@example.com",
      plannerPrefs: { shareMyPlans: false },
    });
    mocks.getCurrentBaseOffice.mockResolvedValue(null);
    const result = await fanOutArrival("target", DAY, TZ, NOW);
    expect(result.skipped).toBe("no_office");
    expect(mocks.prisma.arrivalDispatch.create).not.toHaveBeenCalled();
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
  });

  it("keeps the planned office and time when shareMyPlans is on", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      name: "Asha Rao",
      preferredName: null,
      email: "asha@example.com",
      plannerPrefs: { shareMyPlans: true },
    });
    await fanOutArrival("target", DAY, TZ, NOW);
    expect(mocks.createInAppNotification.mock.calls[0]![0].message).toBe(
      "Asha Rao is in the office today (planned: Pune Tower A, 09:00-13:00)",
    );
  });
});
