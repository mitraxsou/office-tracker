import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), findMany: vi.fn() },
  plannerPrefs: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn() },
  presenceSubscription: {
    upsert: vi.fn(),
    findMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  locationSubscription: { findMany: vi.fn() },
  plannerPilotUser: { findUnique: vi.fn() },
  appConfig: { findUnique: vi.fn() },
  dayOfficeTag: { upsert: vi.fn() },
  getAppConfig: vi.fn(),
  getActiveOffice: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    user: mocks.user,
    plannerPrefs: mocks.plannerPrefs,
    presenceSubscription: mocks.presenceSubscription,
    locationSubscription: mocks.locationSubscription,
    plannerPilotUser: mocks.plannerPilotUser,
    appConfig: mocks.appConfig,
    dayOfficeTag: mocks.dayOfficeTag,
  },
}));
vi.mock("@/lib/app-config", () => ({ getAppConfig: mocks.getAppConfig }));
vi.mock("@/lib/audit-log", () => ({ logAuditEvent: vi.fn() }));
vi.mock("@/lib/planner/office-service", () => ({ getActiveOffice: mocks.getActiveOffice }));
vi.mock("@/lib/planner/base-office-service", () => ({
  getCurrentBaseOffice: async () => ({ locationId: "loc-pune" }),
}));

import {
  arePlansShared,
  canBeFollowed,
  canViewPlans,
  checkFollowAllowed,
} from "@/lib/planner/privacy";
import {
  filterPlanOwnersVisibleTo,
  followUser,
  getAudienceForUser,
  getFollowersOf,
  listFollowing,
  searchActiveUsers,
} from "@/lib/planner/subscription-service";
import {
  DEFAULT_PLANNER_PREFS,
  getOrCreatePlannerPrefs,
  normalizePlannerPrefsPatch,
  updatePlannerPrefs,
} from "@/lib/planner/prefs-service";
import { canNotifyPlannerUser } from "@/lib/planner/pilot-service";
import { hasPresenceToday, setTodayOfficeTag } from "@/lib/planner/today-tag-service";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("privacy rules (pure)", () => {
  it("treats missing prefs as the defaults", () => {
    expect(canBeFollowed(null)).toBe(true);
    expect(arePlansShared(undefined)).toBe(true);
    expect(canBeFollowed({ allowFollowers: false })).toBe(false);
    expect(arePlansShared({ shareMyPlans: false })).toBe(false);
  });

  it("hides plans from others but never from the owner", () => {
    expect(canViewPlans("viewer", "owner", { shareMyPlans: false })).toBe(false);
    expect(canViewPlans("owner", "owner", { shareMyPlans: false })).toBe(true);
    expect(canViewPlans("viewer", "owner", { shareMyPlans: true })).toBe(true);
  });

  it("rejects following yourself, a missing user, or someone who opted out", () => {
    const base = { subscriberId: "a", targetUserId: "b", targetExists: true, targetPrefs: null };
    expect(checkFollowAllowed(base)).toEqual({ ok: true });
    expect(checkFollowAllowed({ ...base, targetUserId: "a" })).toMatchObject({ ok: false, status: 400 });
    expect(checkFollowAllowed({ ...base, targetExists: false })).toMatchObject({ ok: false, status: 404 });
    expect(checkFollowAllowed({ ...base, targetPrefs: { allowFollowers: false } })).toMatchObject({
      ok: false,
      status: 403,
    });
  });
});

describe("followUser", () => {
  it("creates the follow when the target allows followers", async () => {
    mocks.user.findUnique.mockResolvedValue({ id: "b", plannerPrefs: { allowFollowers: true } });
    const result = await followUser("a", "b");
    expect(result).toEqual({ ok: true, following: true });
    expect(mocks.presenceSubscription.upsert).toHaveBeenCalledOnce();
  });

  it("allows a target with no prefs row yet (defaults)", async () => {
    mocks.user.findUnique.mockResolvedValue({ id: "b", plannerPrefs: null });
    const result = await followUser("a", "b");
    expect(result.ok).toBe(true);
  });

  it("rejects a target with allowFollowers off and writes nothing", async () => {
    mocks.user.findUnique.mockResolvedValue({ id: "b", plannerPrefs: { allowFollowers: false } });
    const result = await followUser("a", "b");
    expect(result).toMatchObject({ ok: false, status: 403 });
    expect(mocks.presenceSubscription.upsert).not.toHaveBeenCalled();
  });

  it("rejects following yourself", async () => {
    mocks.user.findUnique.mockResolvedValue({ id: "a", plannerPrefs: null });
    const result = await followUser("a", "a");
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(mocks.presenceSubscription.upsert).not.toHaveBeenCalled();
  });
});

describe("planner prefs", () => {
  it("creates prefs with defaults", async () => {
    mocks.plannerPrefs.upsert.mockResolvedValue({ ...DEFAULT_PLANNER_PREFS });
    const prefs = await getOrCreatePlannerPrefs("u1");
    expect(prefs).toEqual({
      shareMyPlans: true,
      allowFollowers: true,
      digestEnabled: true,
      arrivalAlerts: true,
      digestChannel: "app",
    });
    expect(mocks.plannerPrefs.upsert.mock.calls[0]![0].update).toEqual({});
  });

  it("removes existing follows when allowFollowers is turned off", async () => {
    mocks.plannerPrefs.upsert.mockResolvedValue({ ...DEFAULT_PLANNER_PREFS, allowFollowers: false });
    mocks.presenceSubscription.deleteMany.mockResolvedValue({ count: 3 });

    const result = await updatePlannerPrefs("u1", { allowFollowers: false });

    expect(result).toMatchObject({ ok: true, removedFollowers: 3 });
    expect(mocks.presenceSubscription.deleteMany).toHaveBeenCalledWith({
      where: { targetUserId: "u1" },
    });
  });

  it("keeps follows when allowFollowers is turned on or untouched", async () => {
    mocks.plannerPrefs.upsert.mockResolvedValue({ ...DEFAULT_PLANNER_PREFS });
    await updatePlannerPrefs("u1", { allowFollowers: true });
    await updatePlannerPrefs("u1", { shareMyPlans: false });
    expect(mocks.presenceSubscription.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects bad values and empty patches", () => {
    expect(normalizePlannerPrefsPatch({ digestChannel: "sms" }).ok).toBe(false);
    expect(normalizePlannerPrefsPatch({ shareMyPlans: "yes" }).ok).toBe(false);
    expect(normalizePlannerPrefsPatch({}).ok).toBe(false);
    expect(normalizePlannerPrefsPatch({ digestChannel: "both" })).toEqual({
      ok: true,
      value: { digestChannel: "both" },
    });
  });
});

describe("plan visibility", () => {
  it("drops owners with shareMyPlans off and keeps the viewer's own id", async () => {
    mocks.plannerPrefs.findMany.mockResolvedValue([{ userId: "hidden" }]);
    const visible = await filterPlanOwnersVisibleTo("viewer", ["viewer", "shown", "hidden"]);
    expect(Array.from(visible).sort()).toEqual(["shown", "viewer"]);
    expect(mocks.plannerPrefs.findMany.mock.calls[0]![0].where).toEqual({
      userId: { in: ["shown", "hidden"] },
      shareMyPlans: false,
    });
  });

  it("does not query when only the viewer is listed", async () => {
    const visible = await filterPlanOwnersVisibleTo("viewer", ["viewer"]);
    expect(Array.from(visible)).toEqual(["viewer"]);
    expect(mocks.plannerPrefs.findMany).not.toHaveBeenCalled();
  });

  it("marks a followed person's plans as not visible when they stop sharing", async () => {
    mocks.presenceSubscription.findMany.mockResolvedValue([
      {
        targetUser: {
          id: "t1",
          name: "Asha",
          preferredName: null,
          email: "asha@pwc.com",
          plannerPrefs: { shareMyPlans: false },
        },
      },
    ]);
    const list = await listFollowing("viewer");
    expect(list).toEqual([
      { userId: "t1", name: "Asha", email: "asha@pwc.com", plansVisible: false },
    ]);
  });
});

describe("colleague search", () => {
  it("ignores queries under two characters", async () => {
    await expect(searchActiveUsers("viewer", "a")).resolves.toEqual([]);
    expect(mocks.user.findMany).not.toHaveBeenCalled();
  });

  it("flags follows and people who turned followers off", async () => {
    mocks.user.findMany.mockResolvedValue([
      { id: "u2", name: "Ravi", preferredName: null, email: "ravi@pwc.com", plannerPrefs: null },
      {
        id: "u3",
        name: "Rina",
        preferredName: "Rin",
        email: "rina@pwc.com",
        plannerPrefs: { allowFollowers: false },
      },
    ]);
    mocks.presenceSubscription.findMany.mockResolvedValue([{ targetUserId: "u2" }]);

    const results = await searchActiveUsers("viewer", "ri");

    expect(results).toEqual([
      { userId: "u2", name: "Ravi", email: "ravi@pwc.com", following: true, canFollow: true },
      { userId: "u3", name: "Rin", email: "rina@pwc.com", following: false, canFollow: false },
    ]);
    expect(mocks.user.findMany.mock.calls[0]![0].where.id).toEqual({ not: "viewer" });
  });
});

describe("audience helper", () => {
  it("returns no followers when the target turned followers off", async () => {
    mocks.plannerPrefs.findUnique.mockResolvedValue({ allowFollowers: false });
    await expect(getFollowersOf("t1")).resolves.toEqual([]);
    expect(mocks.presenceSubscription.findMany).not.toHaveBeenCalled();
  });

  it("merges followers and location subscribers once per person with recipient prefs", async () => {
    mocks.plannerPrefs.findUnique.mockResolvedValue(null);
    mocks.presenceSubscription.findMany.mockResolvedValue([
      { subscriberId: "f1", subscriber: { plannerPrefs: { arrivalAlerts: false, digestEnabled: true, digestChannel: "both" } } },
      { subscriberId: "both", subscriber: { plannerPrefs: null } },
    ]);
    mocks.locationSubscription.findMany.mockResolvedValue([
      { userId: "both", user: { plannerPrefs: null } },
      { userId: "l1", user: { plannerPrefs: null } },
    ]);

    const audience = await getAudienceForUser("t1");

    expect(audience.followers.map((m) => m.userId)).toEqual(["f1", "both"]);
    expect(audience.locationSubscribers.map((m) => m.userId)).toEqual(["both", "l1"]);
    expect(audience.all.map((m) => m.userId)).toEqual(["f1", "both", "l1"]);
    expect(audience.followers[0]).toEqual({
      userId: "f1",
      arrivalAlerts: false,
      digestEnabled: true,
      digestChannel: "both",
    });
    expect(audience.followers[1]).toMatchObject({ arrivalAlerts: true, digestChannel: "app" });
    // Location subscribers come from the target's base office location and exclude the target.
    expect(mocks.locationSubscription.findMany.mock.calls[0]![0].where).toEqual({
      locationId: { in: ["loc-pune"] },
      userId: { not: "t1" },
    });
  });
});

describe("pilot gating", () => {
  it("notifies everyone once released to all", async () => {
    mocks.getAppConfig.mockResolvedValue({ plannerReleasedToAll: true });
    await expect(canNotifyPlannerUser("u1")).resolves.toBe(true);
    expect(mocks.plannerPilotUser.findUnique).not.toHaveBeenCalled();
  });

  it("notifies only pilot users before release", async () => {
    mocks.getAppConfig.mockResolvedValue({ plannerReleasedToAll: false });
    mocks.plannerPilotUser.findUnique.mockResolvedValueOnce({ id: "p1" });
    await expect(canNotifyPlannerUser("pilot")).resolves.toBe(true);

    mocks.plannerPilotUser.findUnique.mockResolvedValueOnce(null);
    await expect(canNotifyPlannerUser("other")).resolves.toBe(false);
  });

  it("reads the column directly while app-config does not expose the field", async () => {
    mocks.getAppConfig.mockResolvedValue({});
    mocks.appConfig.findUnique.mockResolvedValue({ plannerReleasedToAll: true });
    await expect(canNotifyPlannerUser("u1")).resolves.toBe(true);

    mocks.appConfig.findUnique.mockResolvedValue({ plannerReleasedToAll: false });
    mocks.plannerPilotUser.findUnique.mockResolvedValue(null);
    await expect(canNotifyPlannerUser("u1")).resolves.toBe(false);
  });
});

describe("today office tag", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  const office = { id: "off-pune", name: "Pune Baner", locationId: "loc-pune" };

  it("counts in office now or any counted time as presence", () => {
    expect(hasPresenceToday({ inOfficeNow: true, totalHours: 0, liveHours: 0 })).toBe(true);
    expect(hasPresenceToday({ inOfficeNow: false, totalHours: 2.5, liveHours: 2.5 })).toBe(true);
    expect(hasPresenceToday({ inOfficeNow: false, totalHours: 0, liveHours: 0 })).toBe(false);
    // Sub-minute slices do not count as a visit.
    expect(hasPresenceToday({ inOfficeNow: false, totalHours: 0.0001, liveHours: 0.0001 })).toBe(false);
  });

  it("tags today (user timezone) when the user has presence", async () => {
    mocks.getActiveOffice.mockResolvedValue(office);
    const result = await setTodayOfficeTag("u1", office.id, "Asia/Kolkata", {
      now: new Date("2026-12-08T20:00:00Z"),
      loadPresence: async () => ({ inOfficeNow: true, totalHours: 1, liveHours: 1 }),
    });
    expect(result).toEqual({ ok: true, dayKey: "2026-12-09", officeId: office.id });
    expect(mocks.dayOfficeTag.upsert).toHaveBeenCalledWith({
      where: { userId_dayKey: { userId: "u1", dayKey: "2026-12-09" } },
      create: { userId: "u1", dayKey: "2026-12-09", officeId: office.id },
      update: { officeId: office.id },
    });
  });

  it("refuses without presence today", async () => {
    mocks.getActiveOffice.mockResolvedValue(office);
    const result = await setTodayOfficeTag("u1", office.id, "Asia/Kolkata", {
      now,
      loadPresence: async () => ({ inOfficeNow: false, totalHours: 0, liveHours: 0 }),
    });
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(mocks.dayOfficeTag.upsert).not.toHaveBeenCalled();
  });

  it("refuses an inactive office before checking presence", async () => {
    mocks.getActiveOffice.mockResolvedValue(null);
    const loadPresence = vi.fn();
    const result = await setTodayOfficeTag("u1", "gone", "Asia/Kolkata", { now, loadPresence });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(loadPresence).not.toHaveBeenCalled();
  });
});
