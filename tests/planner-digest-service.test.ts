import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    presenceSubscription: { findMany: vi.fn() },
    locationSubscription: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
    officePlan: { findMany: vi.fn() },
    recurringPlanRule: { findMany: vi.fn() },
    office: { findMany: vi.fn() },
    planDigest: { findUnique: vi.fn(), upsert: vi.fn() },
    plannerPrefs: { findMany: vi.fn() },
  },
  enabled: { value: true },
  isUserOutOfOffice: vi.fn(),
  getAudienceForUser: vi.fn(),
  canNotifyPlannerUser: vi.fn(),
  resolvePlansForDays: vi.fn(),
  createInAppNotification: vi.fn(),
  postWebhookPayload: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/planner/feature-flags", () => ({ isPlannerEnabled: () => mocks.enabled.value }));
vi.mock("@/lib/out-of-office", () => ({ isUserOutOfOffice: mocks.isUserOutOfOffice }));
vi.mock("@/lib/in-app-notifications", () => ({
  createInAppNotification: mocks.createInAppNotification,
}));
vi.mock("@/lib/power-automate-notify", () => ({ postWebhookPayload: mocks.postWebhookPayload }));
vi.mock("@/lib/planner/pilot-service", () => ({ canNotifyPlannerUser: mocks.canNotifyPlannerUser }));
vi.mock("@/lib/planner/recurring-service", () => ({ resolvePlansForDays: mocks.resolvePlansForDays }));
vi.mock("@/lib/planner/subscription-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/planner/subscription-service")>();
  // Keep the real privacy filter (filterPlanOwnersVisibleTo), mock only the audience lookup.
  return { ...original, getAudienceForUser: mocks.getAudienceForUser };
});

import {
  buildDigestPayload,
  digestMessage,
  parseDeliveryFlags,
  runPlanDigest,
  visibleEntriesForRecipient,
} from "@/lib/planner/digest-service";
import type { PlannedEntry } from "@/lib/planner/recommendation";

function entry(userId: string, overrides: Partial<PlannedEntry> = {}): PlannedEntry {
  return {
    userId,
    officeId: "o1",
    locationName: "Pune",
    officeName: "Pune Tower A",
    slot: "morning",
    startTime: null,
    endTime: null,
    ...overrides,
  };
}

describe("visibleEntriesForRecipient (privacy)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.plannerPrefs.findMany.mockResolvedValue([]);
  });

  it("drops owners who turned shareMyPlans off", async () => {
    mocks.prisma.plannerPrefs.findMany.mockResolvedValue([{ userId: "private" }]);
    const owners = new Map([
      ["open", [entry("open")]],
      ["private", [entry("private")]],
    ]);
    const entries = await visibleEntriesForRecipient("viewer", owners, ["open", "private"]);
    expect(entries.map((e) => e.userId)).toEqual(["open"]);
  });

  it("never includes the viewer's own plan", async () => {
    const owners = new Map([
      ["viewer", [entry("viewer")]],
      ["open", [entry("open")]],
    ]);
    const entries = await visibleEntriesForRecipient("viewer", owners, ["viewer", "open"]);
    expect(entries.map((e) => e.userId)).toEqual(["open"]);
  });

  it("ignores owners the viewer is not connected to", async () => {
    const owners = new Map([
      ["open", [entry("open")]],
      ["stranger", [entry("stranger")]],
    ]);
    const entries = await visibleEntriesForRecipient("viewer", owners, ["open"]);
    expect(entries.map((e) => e.userId)).toEqual(["open"]);
  });

  it("does not query when nobody is connected", async () => {
    const entries = await visibleEntriesForRecipient("viewer", new Map(), []);
    expect(entries).toEqual([]);
    expect(mocks.prisma.plannerPrefs.findMany).not.toHaveBeenCalled();
  });
});

describe("digest payload helpers", () => {
  it("builds a rule-based payload with the day label and counts", () => {
    const payload = buildDigestPayload({
      entries: [entry("a"), entry("b"), entry("viewer")],
      recipientId: "viewer",
      sendDayKey: "2026-12-11",
      targetDayKey: "2026-12-14",
    });
    expect(payload.provider).toBe("rules");
    expect(payload.dayLabel).toBe("Monday 14 December");
    expect(payload.headcount).toBe(2);
    expect(payload.delivered).toEqual({ app: false, teams: false });
    expect(digestMessage(payload)).toContain("Pune Tower A: 2");
  });

  it("reads delivery flags from stored JSON and tolerates bad JSON", () => {
    expect(parseDeliveryFlags(JSON.stringify({ delivered: { app: true, teams: false } }))).toEqual({
      app: true,
      teams: false,
    });
    expect(parseDeliveryFlags("not json")).toEqual({ app: false, teams: false });
    expect(parseDeliveryFlags(null)).toEqual({ app: false, teams: false });
  });
});

// Friday 2026-12-11 12:30 UTC is 18:00 IST on Friday, so the digest covers Monday 2026-12-14.
const FRIDAY_RUN = new Date("2026-12-11T12:30:00.000Z");
const SEND_DAY = "2026-12-11";
const TARGET_DAY = "2026-12-14";

function recipientRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    email: `${id}@example.com`,
    name: id,
    preferredName: null,
    timezone: "Asia/Kolkata",
    plannerPrefs: { digestEnabled: true, digestChannel: "app" },
    ...overrides,
  };
}

function setupWorld(recipients: ReturnType<typeof recipientRow>[]) {
  mocks.prisma.presenceSubscription.findMany.mockResolvedValue(
    recipients.map((r) => ({ subscriberId: r.id })),
  );
  mocks.prisma.locationSubscription.findMany.mockResolvedValue([]);
  mocks.prisma.user.findMany.mockResolvedValue(recipients);
  // Owners with plans on the target day: alice (open), bob (private), and the recipient "r1".
  mocks.prisma.officePlan.findMany.mockResolvedValue([
    { userId: "alice" },
    { userId: "bob" },
    { userId: "r1" },
  ]);
  mocks.prisma.recurringPlanRule.findMany.mockResolvedValue([]);
  mocks.resolvePlansForDays.mockImplementation(async (userId: string, days: string[]) => {
    const day = days[0]!;
    return new Map([
      [
        day,
        {
          dayKey: day,
          source: "explicit",
          entries: [{ officeId: "o1", slot: "morning", startTime: null, endTime: null, note: null }],
        },
      ],
    ]);
  });
  mocks.prisma.office.findMany.mockResolvedValue([
    { id: "o1", name: "Pune Tower A", location: { id: "loc1", name: "Pune" } },
  ]);
  mocks.getAudienceForUser.mockImplementation(async (ownerId: string) => {
    const all = recipients.map((r) => ({
      userId: r.id,
      arrivalAlerts: true,
      digestEnabled: true,
      digestChannel: "app",
    }));
    return { followers: all, locationSubscribers: [], all };
  });
  mocks.prisma.plannerPrefs.findMany.mockResolvedValue([{ userId: "bob" }]);
  mocks.prisma.planDigest.findUnique.mockResolvedValue(null);
  mocks.prisma.planDigest.upsert.mockResolvedValue({});
}

describe("runPlanDigest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.value = true;
    mocks.isUserOutOfOffice.mockResolvedValue(false);
    mocks.canNotifyPlannerUser.mockResolvedValue(true);
    mocks.createInAppNotification.mockResolvedValue({});
    mocks.postWebhookPayload.mockResolvedValue({ ok: true, status: 200 });
    setupWorld([recipientRow("r1")]);
  });

  it("does nothing when the planner flag is off", async () => {
    mocks.enabled.value = false;
    const result = await runPlanDigest(FRIDAY_RUN);
    expect(result.skipped).toBe(true);
    expect(mocks.prisma.presenceSubscription.findMany).not.toHaveBeenCalled();
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
  });

  it("excludes private owners and the viewer, and stores a rules digest for the target day", async () => {
    const result = await runPlanDigest(FRIDAY_RUN);

    expect(result).toMatchObject({ ok: true, digests: 1, inApp: 1, errors: 0 });
    const upsert = mocks.prisma.planDigest.upsert.mock.calls[0]![0];
    expect(upsert.where).toEqual({ userId_targetDayKey: { userId: "r1", targetDayKey: TARGET_DAY } });
    expect(upsert.create.provider).toBe("rules");
    const stored = JSON.parse(upsert.create.summaryJson);
    // alice only: bob has shareMyPlans off and r1 is the viewer.
    expect(stored.headcount).toBe(1);
    expect(stored.targetDayKey).toBe(TARGET_DAY);
    expect(stored.delivered).toEqual({ app: true, teams: false });
  });

  it("uses the send day, not the target day, as the in-app dayKey", async () => {
    await runPlanDigest(FRIDAY_RUN);
    const call = mocks.createInAppNotification.mock.calls[0]![0];
    expect(call.type).toBe("planner_digest");
    expect(call.userId).toBe("r1");
    expect(call.dayKey).toBe(SEND_DAY);
    expect(call.dayKey).not.toBe(TARGET_DAY);
  });

  it("uses the recipient's own timezone for the send day", async () => {
    // 20:00 UTC on Friday is already Saturday in Kolkata, so it is skipped as a weekend there.
    const lateFriday = new Date("2026-12-11T20:00:00.000Z");
    const result = await runPlanDigest(lateFriday);
    expect(result.skippedWeekend).toBe(1);
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();

    // The same instant is still Friday in New York.
    setupWorld([recipientRow("r1", { timezone: "America/New_York" })]);
    await runPlanDigest(lateFriday);
    expect(mocks.createInAppNotification.mock.calls[0]![0].dayKey).toBe("2026-12-11");
  });

  it("skips recipients who turned the digest off", async () => {
    setupWorld([recipientRow("r1", { plannerPrefs: { digestEnabled: false, digestChannel: "app" } })]);
    const result = await runPlanDigest(FRIDAY_RUN);
    expect(result.skippedOptOut).toBe(1);
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
    expect(mocks.prisma.planDigest.upsert).not.toHaveBeenCalled();
  });

  it("skips recipients outside the pilot gate", async () => {
    mocks.canNotifyPlannerUser.mockResolvedValue(false);
    const result = await runPlanDigest(FRIDAY_RUN);
    expect(result.skippedPilot).toBe(1);
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
    expect(mocks.postWebhookPayload).not.toHaveBeenCalled();
    expect(mocks.prisma.planDigest.upsert).not.toHaveBeenCalled();
  });

  it("sends nothing on a Saturday or Sunday", async () => {
    const result = await runPlanDigest(new Date("2026-12-12T06:30:00.000Z")); // Saturday 12:00 IST
    expect(result.skippedWeekend).toBe(1);
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
  });

  it("does not double-send on a rerun", async () => {
    mocks.prisma.planDigest.findUnique.mockResolvedValue({
      summaryJson: JSON.stringify({ delivered: { app: true, teams: false } }),
    });
    const result = await runPlanDigest(FRIDAY_RUN);
    expect(result.inApp).toBe(0);
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
    // The stored digest is still refreshed.
    expect(mocks.prisma.planDigest.upsert).toHaveBeenCalledTimes(1);
  });

  it("treats a unique violation on the in-app row as already sent", async () => {
    mocks.createInAppNotification.mockRejectedValue({ code: "P2002" });
    const result = await runPlanDigest(FRIDAY_RUN);
    expect(result.errors).toBe(0);
    const stored = JSON.parse(mocks.prisma.planDigest.upsert.mock.calls[0]![0].create.summaryJson);
    expect(stored.delivered.app).toBe(true);
  });

  it("posts to Teams only for the teams and both channels", async () => {
    for (const [channel, inApp, teams] of [
      ["app", 1, 0],
      ["teams", 0, 1],
      ["both", 1, 1],
    ] as const) {
      vi.clearAllMocks();
      mocks.isUserOutOfOffice.mockResolvedValue(false);
      mocks.canNotifyPlannerUser.mockResolvedValue(true);
      mocks.createInAppNotification.mockResolvedValue({});
      mocks.postWebhookPayload.mockResolvedValue({ ok: true, status: 200 });
      setupWorld([recipientRow("r1", { plannerPrefs: { digestEnabled: true, digestChannel: channel } })]);

      await runPlanDigest(FRIDAY_RUN);

      expect(mocks.createInAppNotification).toHaveBeenCalledTimes(inApp);
      expect(mocks.postWebhookPayload).toHaveBeenCalledTimes(teams);
      if (teams) {
        expect(mocks.postWebhookPayload.mock.calls[0]![0]).toMatchObject({
          type: "custom",
          email: "r1@example.com",
          notifyTeams: true,
        });
      }
    }
  });

  it("keeps the Teams flag false when the webhook fails so a rerun retries", async () => {
    mocks.postWebhookPayload.mockResolvedValue({ ok: false, error: "not_configured" });
    setupWorld([recipientRow("r1", { plannerPrefs: { digestEnabled: true, digestChannel: "teams" } })]);
    await runPlanDigest(FRIDAY_RUN);
    const stored = JSON.parse(mocks.prisma.planDigest.upsert.mock.calls[0]![0].create.summaryJson);
    expect(stored.delivered.teams).toBe(false);
  });

  it("stores the digest but sends nothing when nobody plans to come", async () => {
    mocks.prisma.officePlan.findMany.mockResolvedValue([]);
    const result = await runPlanDigest(FRIDAY_RUN);
    expect(result.digests).toBe(1);
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
    const stored = JSON.parse(mocks.prisma.planDigest.upsert.mock.calls[0]![0].create.summaryJson);
    expect(stored.headcount).toBe(0);
  });

  it("leaves out owners who are out of office on the target day", async () => {
    mocks.isUserOutOfOffice.mockImplementation(async (id: string) => id === "alice");
    const result = await runPlanDigest(FRIDAY_RUN);
    // alice is out, bob is private, r1 is the viewer: nobody left.
    expect(result.digests).toBe(1);
    expect(mocks.createInAppNotification).not.toHaveBeenCalled();
  });
});
