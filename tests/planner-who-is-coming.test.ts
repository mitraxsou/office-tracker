import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  presenceSubscription: { findMany: vi.fn() },
  locationSubscription: { findMany: vi.fn() },
  officePlan: { findMany: vi.fn() },
  recurringPlanRule: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  office: { findMany: vi.fn() },
  plannerPrefs: { findMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mocks }));

import {
  buildWhoIsComing,
  loadWhoIsComing,
  nameForViewer,
  nextDayKeys,
  type CandidateUser,
  type OfficeInfo,
} from "@/lib/planner/who-is-coming";
import type { ResolvedDayPlan } from "@/lib/planner/resolve-plan";

const NOW = new Date("2026-12-08T06:00:00Z"); // 11:30 on 2026-12-08 in Asia/Kolkata

function user(id: string, name: string | null, email: string, preferredName: string | null = null): CandidateUser {
  return { id, name, preferredName, email };
}

const offices = new Map<string, OfficeInfo>([
  ["pune1", { id: "pune1", name: "Pune Tower", locationId: "pune", locationName: "Pune" }],
  ["kol1", { id: "kol1", name: "Kolkata Hub", locationId: "kol", locationName: "Kolkata" }],
]);

function plan(dayKey: string, source: ResolvedDayPlan["source"], officeIds: string[]): ResolvedDayPlan {
  return {
    dayKey,
    source,
    entries: officeIds.map((officeId) => ({
      officeId,
      slot: "morning",
      startTime: null,
      endTime: null,
      note: null,
    })),
  };
}

describe("nextDayKeys", () => {
  it("starts today and covers 7 days across a month end", () => {
    expect(nextDayKeys("2026-12-28")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
  });
});

describe("nameForViewer", () => {
  it("shows the full name for followed people and falls back to email", () => {
    expect(nameForViewer(user("a", "Asha Rao", "asha@pwc.com"), true)).toBe("Asha Rao");
    expect(nameForViewer(user("a", null, "asha@pwc.com"), true)).toBe("asha@pwc.com");
  });

  it("shows only the first name for everyone else and never the email", () => {
    expect(nameForViewer(user("b", "Ben Lee", "ben@pwc.com"), false)).toBe("Ben");
    expect(nameForViewer(user("b", "Ben Lee", "ben@pwc.com", "Benny K"), false)).toBe("Benny");
    expect(nameForViewer(user("b", null, "ben@pwc.com"), false)).toBe("A colleague");
  });
});

describe("buildWhoIsComing", () => {
  const dayKeys = ["2026-12-09", "2026-12-10"];
  const users = new Map<string, CandidateUser>([
    ["asha", user("asha", "Asha Rao", "asha@pwc.com")],
    ["ben", user("ben", "Ben Lee", "ben@pwc.com")],
    ["hidden", user("hidden", "Hana Ito", "hana@pwc.com")],
  ]);

  it("returns email and full name only for followed people", () => {
    const days = buildWhoIsComing({
      dayKeys,
      followedIds: new Set(["asha"]),
      subscribedLocationIds: new Set(["pune"]),
      visibleOwnerIds: new Set(["asha", "ben"]),
      users,
      offices,
      plans: new Map([
        ["asha", new Map([["2026-12-09", plan("2026-12-09", "explicit", ["kol1"])]])],
        ["ben", new Map([["2026-12-09", plan("2026-12-09", "explicit", ["pune1"])]])],
      ]),
    });
    const day = days[0]!;
    expect(day.people.map((p) => p.userId)).toEqual(["asha", "ben"]);
    expect(day.people[0]).toMatchObject({ name: "Asha Rao", email: "asha@pwc.com", followed: true });
    expect(day.people[1]).toMatchObject({ name: "Ben", followed: false });
    expect("email" in day.people[1]!).toBe(false);
    expect(JSON.stringify(day.people[1])).not.toContain("ben@pwc.com");
    expect(JSON.stringify(day.people[1])).not.toContain("Lee");
  });

  it("drops people the viewer is not allowed to see", () => {
    const days = buildWhoIsComing({
      dayKeys,
      followedIds: new Set(["hidden"]),
      subscribedLocationIds: new Set(),
      visibleOwnerIds: new Set(),
      users,
      offices,
      plans: new Map([["hidden", new Map([["2026-12-09", plan("2026-12-09", "explicit", ["pune1"])]])]]),
    });
    expect(days.every((day) => day.people.length === 0)).toBe(true);
  });

  it("limits a location-only person to entries at subscribed locations", () => {
    const days = buildWhoIsComing({
      dayKeys,
      followedIds: new Set(),
      subscribedLocationIds: new Set(["pune"]),
      visibleOwnerIds: new Set(["ben"]),
      users,
      offices,
      plans: new Map([
        ["ben", new Map([["2026-12-09", plan("2026-12-09", "explicit", ["kol1", "pune1"])]])],
      ]),
    });
    expect(days[0]!.people[0]!.entries.map((e) => e.officeId)).toEqual(["pune1"]);
  });

  it("omits a location-only person whose entries are all elsewhere", () => {
    const days = buildWhoIsComing({
      dayKeys,
      followedIds: new Set(),
      subscribedLocationIds: new Set(["pune"]),
      visibleOwnerIds: new Set(["ben"]),
      users,
      offices,
      plans: new Map([["ben", new Map([["2026-12-09", plan("2026-12-09", "explicit", ["kol1"])]])]]),
    });
    expect(days[0]!.people).toEqual([]);
  });

  it("keeps all entries and the usual-day source for a followed person, and skips skipped or empty days", () => {
    const days = buildWhoIsComing({
      dayKeys,
      followedIds: new Set(["asha"]),
      subscribedLocationIds: new Set(),
      visibleOwnerIds: new Set(["asha"]),
      users,
      offices,
      plans: new Map([
        [
          "asha",
          new Map<string, ResolvedDayPlan>([
            ["2026-12-09", plan("2026-12-09", "recurring", ["kol1", "pune1"])],
            ["2026-12-10", { dayKey: "2026-12-10", source: "skipped", entries: [] }],
          ]),
        ],
      ]),
    });
    expect(days[0]!.people[0]).toMatchObject({ source: "recurring" });
    expect(days[0]!.people[0]!.entries).toHaveLength(2);
    expect(days[1]!.people).toEqual([]);
  });
});

describe("loadWhoIsComing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.presenceSubscription.findMany.mockResolvedValue([]);
    mocks.locationSubscription.findMany.mockResolvedValue([]);
    mocks.officePlan.findMany.mockResolvedValue([]);
    mocks.recurringPlanRule.findMany.mockResolvedValue([]);
    mocks.user.findMany.mockResolvedValue([]);
    mocks.office.findMany.mockResolvedValue([]);
    mocks.plannerPrefs.findMany.mockResolvedValue([]);
  });

  it("returns 7 empty days and runs no plan queries when there are no follows or subscriptions", async () => {
    const result = await loadWhoIsComing({ viewerId: "me", timezone: "Asia/Kolkata", now: NOW });
    expect(result.days).toHaveLength(7);
    expect(result.days[0]!.dayKey).toBe("2026-12-08");
    expect(result.days[6]!.dayKey).toBe("2026-12-14");
    expect(result.days.every((day) => day.people.length === 0)).toBe(true);
    expect(mocks.officePlan.findMany).not.toHaveBeenCalled();
    expect(mocks.user.findMany).not.toHaveBeenCalled();
  });

  it("excludes people with shareMyPlans off, masks non-followed identities, and resolves usual days", async () => {
    mocks.presenceSubscription.findMany.mockResolvedValue([{ targetUserId: "asha" }]);
    mocks.locationSubscription.findMany.mockResolvedValue([{ locationId: "pune" }]);
    // Candidate discovery for the subscribed location: ben (explicit plan) and hana (usual day).
    mocks.officePlan.findMany.mockImplementation(async (args: { select: Record<string, boolean>; distinct?: string[] }) => {
      if (args.distinct) return [{ userId: "ben" }];
      return [
        {
          userId: "asha",
          dayKey: "2026-12-09",
          officeId: "kol1",
          slot: "any",
          startTime: null,
          endTime: null,
          note: null,
          skip: false,
        },
        {
          userId: "ben",
          dayKey: "2026-12-09",
          officeId: "pune1",
          slot: "morning",
          startTime: "09:00",
          endTime: "13:00",
          note: null,
          skip: false,
        },
      ];
    });
    mocks.recurringPlanRule.findMany.mockImplementation(async (args: { distinct?: string[] }) => {
      if (args.distinct) return [{ userId: "hana" }];
      return [];
    });
    // hana turned sharing off.
    mocks.plannerPrefs.findMany.mockResolvedValue([{ userId: "hana" }]);
    mocks.user.findMany.mockResolvedValue([
      user("asha", "Asha Rao", "asha@pwc.com"),
      user("ben", "Ben Lee", "ben@pwc.com"),
    ]);
    mocks.office.findMany.mockResolvedValue([
      { id: "kol1", name: "Kolkata Hub", locationId: "kol", location: { name: "Kolkata" } },
      { id: "pune1", name: "Pune Tower", locationId: "pune", location: { name: "Pune" } },
    ]);

    const result = await loadWhoIsComing({ viewerId: "me", timezone: "Asia/Kolkata", now: NOW });
    const dec9 = result.days.find((day) => day.dayKey === "2026-12-09")!;
    expect(dec9.people.map((p) => p.userId)).toEqual(["asha", "ben"]);
    expect(dec9.people[0]).toMatchObject({ name: "Asha Rao", email: "asha@pwc.com" });
    expect(dec9.people[1]).toMatchObject({ name: "Ben", followed: false });
    expect(JSON.stringify(result)).not.toContain("ben@pwc.com");
    expect(JSON.stringify(result)).not.toContain("hana");
    expect(result.followingCount).toBe(1);
    expect(result.subscribedLocationCount).toBe(1);

    // The user query only asked for people the viewer may see.
    const userQuery = mocks.user.findMany.mock.calls[0]![0] as { where: { id: { in: string[] } } };
    expect(userQuery.where.id.in.sort()).toEqual(["asha", "ben"]);
  });
});

describe("location-only privacy (times and notes)", () => {
  const dayKeys = ["2026-12-09"];
  const users = new Map<string, CandidateUser>([
    ["asha", user("asha", "Asha Rao", "asha@pwc.com")],
    ["ben", user("ben", "Ben Lee", "ben@pwc.com")],
  ]);

  function detailedPlan(officeId: string): ResolvedDayPlan {
    return {
      dayKey: "2026-12-09",
      source: "explicit",
      entries: [{ officeId, slot: "morning", startTime: "09:00", endTime: "13:00", note: "Team lunch" }],
    };
  }

  it("strips startTime, endTime and note for a location-only viewer but keeps office and slot", () => {
    const days = buildWhoIsComing({
      viewerId: "me",
      dayKeys,
      followedIds: new Set(),
      subscribedLocationIds: new Set(["pune"]),
      visibleOwnerIds: new Set(["ben"]),
      users,
      offices,
      plans: new Map([["ben", new Map([["2026-12-09", detailedPlan("pune1")]])]]),
    });
    const entry = days[0]!.people[0]!.entries[0]!;
    expect(entry).toMatchObject({ officeId: "pune1", officeName: "Pune Tower", slot: "morning" });
    expect(entry.startTime).toBeNull();
    expect(entry.endTime).toBeNull();
    expect(entry.note).toBeNull();
    const json = JSON.stringify(days);
    expect(json).not.toContain("09:00");
    expect(json).not.toContain("13:00");
    expect(json).not.toContain("Team lunch");
  });

  it("keeps startTime, endTime and note for a direct follower", () => {
    const days = buildWhoIsComing({
      viewerId: "me",
      dayKeys,
      followedIds: new Set(["asha"]),
      subscribedLocationIds: new Set(["kol"]),
      visibleOwnerIds: new Set(["asha"]),
      users,
      offices,
      plans: new Map([["asha", new Map([["2026-12-09", detailedPlan("kol1")]])]]),
    });
    expect(days[0]!.people[0]!.entries[0]).toMatchObject({
      slot: "morning",
      startTime: "09:00",
      endTime: "13:00",
      note: "Team lunch",
    });
  });

  it("keeps startTime, endTime and note for a follower who is also reached through a location", () => {
    const days = buildWhoIsComing({
      viewerId: "me",
      dayKeys,
      followedIds: new Set(["ben"]),
      subscribedLocationIds: new Set(["pune"]),
      visibleOwnerIds: new Set(["ben"]),
      users,
      offices,
      plans: new Map([["ben", new Map([["2026-12-09", detailedPlan("pune1")]])]]),
    });
    expect(days[0]!.people[0]!.entries[0]).toMatchObject({ startTime: "09:00", endTime: "13:00", note: "Team lunch" });
  });

  it("keeps all fields for the owner viewing their own plan", () => {
    const days = buildWhoIsComing({
      viewerId: "ben",
      dayKeys,
      followedIds: new Set(),
      subscribedLocationIds: new Set(["pune"]),
      visibleOwnerIds: new Set(["ben"]),
      users,
      offices,
      plans: new Map([["ben", new Map([["2026-12-09", detailedPlan("pune1")]])]]),
    });
    expect(days[0]!.people[0]!.entries[0]).toMatchObject({
      slot: "morning",
      startTime: "09:00",
      endTime: "13:00",
      note: "Team lunch",
    });
  });

  describe("through loadWhoIsComing", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mocks.presenceSubscription.findMany.mockResolvedValue([]);
      mocks.locationSubscription.findMany.mockResolvedValue([]);
      mocks.officePlan.findMany.mockResolvedValue([]);
      mocks.recurringPlanRule.findMany.mockResolvedValue([]);
      mocks.user.findMany.mockImplementation(async (args: { where: { id: { in: string[] } } }) =>
        [user("ben", "Ben Lee", "ben@pwc.com"), user("asha", "Asha Rao", "asha@pwc.com")].filter((u) =>
          args.where.id.in.includes(u.id),
        ),
      );
      mocks.office.findMany.mockResolvedValue([
        { id: "pune1", name: "Pune Tower", locationId: "pune", location: { name: "Pune" } },
      ]);
      mocks.plannerPrefs.findMany.mockResolvedValue([]);
      mocks.officePlan.findMany.mockImplementation(async (args: { distinct?: string[] }) => {
        if (args.distinct) return [{ userId: "ben" }];
        return ["ben", "asha"].map((userId) => ({
          userId,
          dayKey: "2026-12-09",
          officeId: "pune1",
          slot: "morning",
          startTime: "09:00",
          endTime: "13:00",
          note: "Team lunch",
          skip: false,
        }));
      });
    });

    it("gives a location-only viewer no times or notes, and a follower the full detail", async () => {
      mocks.presenceSubscription.findMany.mockResolvedValue([{ targetUserId: "asha" }]);
      mocks.locationSubscription.findMany.mockResolvedValue([{ locationId: "pune" }]);
      const result = await loadWhoIsComing({ viewerId: "me", timezone: "Asia/Kolkata", now: NOW });
      const dec9 = result.days.find((day) => day.dayKey === "2026-12-09")!;
      const asha = dec9.people.find((p) => p.userId === "asha")!;
      const ben = dec9.people.find((p) => p.userId === "ben")!;
      expect(asha.entries[0]).toMatchObject({ startTime: "09:00", endTime: "13:00", note: "Team lunch" });
      expect(ben.entries[0]).toMatchObject({ slot: "morning", startTime: null, endTime: null, note: null });
      expect(JSON.stringify(ben)).not.toContain("Team lunch");
    });

    it("hides a user with shareMyPlans off from both a follower and a location-only viewer", async () => {
      mocks.presenceSubscription.findMany.mockResolvedValue([{ targetUserId: "asha" }]);
      mocks.locationSubscription.findMany.mockResolvedValue([{ locationId: "pune" }]);
      mocks.plannerPrefs.findMany.mockResolvedValue([{ userId: "asha" }, { userId: "ben" }]);
      const result = await loadWhoIsComing({ viewerId: "me", timezone: "Asia/Kolkata", now: NOW });
      expect(result.days.every((day) => day.people.length === 0)).toBe(true);
      const json = JSON.stringify(result);
      expect(json).not.toContain("Team lunch");
      expect(json).not.toContain("asha@pwc.com");
      const userQuery = mocks.user.findMany.mock.calls[0]![0] as { where: { id: { in: string[] } } };
      expect(userQuery.where.id.in).toEqual([]);
    });
  });
});