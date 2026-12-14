import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userBaseOffice: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  office: { count: vi.fn() },
  logAuditEvent: vi.fn(),
  getActiveOffice: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    userBaseOffice: mocks.userBaseOffice,
    office: mocks.office,
  },
}));
vi.mock("@/lib/audit-log", () => ({ logAuditEvent: mocks.logAuditEvent }));
vi.mock("@/lib/planner/office-service", () => ({
  getActiveOffice: mocks.getActiveOffice,
  hasActiveOffices: async () => (await mocks.office.count()) > 0,
}));

import {
  baseOfficeEffectiveFrom,
  currentFromHistory,
  toBaseOfficeHistory,
} from "@/lib/planner/base-office-history";
import {
  getBaseOfficeHistory,
  getCurrentBaseOffice,
  needsBaseOffice,
  setBaseOffice,
} from "@/lib/planner/base-office-service";
import { resolveDayOffice } from "@/lib/compliance-points";

const pune = {
  id: "off-pune",
  name: "Pune Baner",
  locationId: "loc-pune",
  location: { id: "loc-pune", name: "Pune", pointsPerDay: 4 },
};

function historyRow(
  officeId: string,
  effectiveFrom: string,
  pointsPerDay: number,
  createdAt = "2026-01-01T00:00:00Z",
) {
  return { officeId, effectiveFrom, createdAt, office: { location: { pointsPerDay } } };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("baseOfficeEffectiveFrom", () => {
  it("uses today's day key in the user's timezone", () => {
    // 2026-12-08 20:00 UTC is already 2026-12-09 01:30 in Kolkata.
    const now = new Date("2026-12-08T20:00:00Z");
    expect(baseOfficeEffectiveFrom("Asia/Kolkata", now)).toBe("2026-12-09");
    expect(baseOfficeEffectiveFrom("UTC", now)).toBe("2026-12-08");
    expect(baseOfficeEffectiveFrom("America/Los_Angeles", now)).toBe("2026-12-08");
  });
});

describe("history shape", () => {
  it("orders by effectiveFrom then creation time and joins location points", () => {
    const history = toBaseOfficeHistory([
      historyRow("off-b", "2026-09-10", 1),
      historyRow("off-a", "2026-06-01", 4),
      historyRow("off-c", "2026-09-10", 2, "2026-09-10T08:00:00Z"),
    ]);
    expect(history).toEqual([
      { officeId: "off-a", pointsPerDay: 4, effectiveFrom: "2026-06-01" },
      { officeId: "off-b", pointsPerDay: 1, effectiveFrom: "2026-09-10" },
      { officeId: "off-c", pointsPerDay: 2, effectiveFrom: "2026-09-10" },
    ]);
  });

  it("plugs into resolveDayOffice so a change is never retroactive", () => {
    const history = toBaseOfficeHistory([
      historyRow("kolkata", "2026-01-01", 1),
      historyRow("pune", "2026-12-09", 4),
    ]);
    expect(resolveDayOffice("2026-12-08", null, history)).toMatchObject({
      officeId: "kolkata",
      pointsPerDay: 1,
    });
    expect(resolveDayOffice("2026-12-09", null, history)).toMatchObject({
      officeId: "pune",
      pointsPerDay: 4,
    });
  });

  it("returns an empty history for a user with no base office", async () => {
    mocks.userBaseOffice.findMany.mockResolvedValue([]);
    await expect(getBaseOfficeHistory("u1")).resolves.toEqual([]);
    expect(resolveDayOffice("2026-12-08", null, [])).toBeNull();
  });

  it("currentFromHistory picks the latest entry on or before the day", () => {
    const history = [
      { officeId: "a", pointsPerDay: 1, effectiveFrom: "2026-01-01" },
      { officeId: "b", pointsPerDay: 4, effectiveFrom: "2026-12-09" },
    ];
    expect(currentFromHistory(history, "2026-12-08")?.officeId).toBe("a");
    expect(currentFromHistory(history, "2026-12-09")?.officeId).toBe("b");
    expect(currentFromHistory(history, "2025-12-31")).toBeNull();
  });
});

describe("getBaseOfficeHistory", () => {
  it("maps rows including offices that were deactivated later", async () => {
    mocks.userBaseOffice.findMany.mockResolvedValue([
      historyRow("off-old", "2026-01-01", 1),
      historyRow("off-pune", "2026-12-09", 4),
    ]);
    await expect(getBaseOfficeHistory("u1")).resolves.toEqual([
      { officeId: "off-old", pointsPerDay: 1, effectiveFrom: "2026-01-01" },
      { officeId: "off-pune", pointsPerDay: 4, effectiveFrom: "2026-12-09" },
    ]);
    const args = mocks.userBaseOffice.findMany.mock.calls[0]![0];
    expect(args.where).toEqual({ userId: "u1" });
  });
});

describe("setBaseOffice", () => {
  const now = new Date("2026-12-08T20:00:00Z"); // 2026-12-09 in Kolkata

  it("writes a row effective from today in the user's timezone", async () => {
    mocks.getActiveOffice.mockResolvedValue(pune);
    mocks.userBaseOffice.findMany.mockResolvedValue([]);
    mocks.userBaseOffice.findFirst.mockResolvedValue(null);

    const result = await setBaseOffice("u1", pune.id, "user", "u1", "Asia/Kolkata", now);

    expect(result).toEqual({ ok: true, changed: true, effectiveFrom: "2026-12-09" });
    expect(mocks.userBaseOffice.create).toHaveBeenCalledWith({
      data: { userId: "u1", officeId: pune.id, effectiveFrom: "2026-12-09", setBy: "user" },
    });
    expect(mocks.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: "u1",
        action: "base_office_change",
        targetUserId: "u1",
      }),
    );
  });

  it("records the admin as actor and setBy admin", async () => {
    mocks.getActiveOffice.mockResolvedValue(pune);
    mocks.userBaseOffice.findMany.mockResolvedValue([]);
    mocks.userBaseOffice.findFirst.mockResolvedValue(null);

    await setBaseOffice("u1", pune.id, "admin", "admin-1", "UTC", now);

    expect(mocks.userBaseOffice.create).toHaveBeenCalledWith({
      data: { userId: "u1", officeId: pune.id, effectiveFrom: "2026-12-08", setBy: "admin" },
    });
    expect(mocks.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: "admin-1", targetUserId: "u1" }),
    );
  });

  it("does not add a row when the office is already the base office", async () => {
    mocks.getActiveOffice.mockResolvedValue(pune);
    mocks.userBaseOffice.findMany.mockResolvedValue([historyRow(pune.id, "2026-06-01", 4)]);

    const result = await setBaseOffice("u1", pune.id, "user", "u1", "Asia/Kolkata", now);

    expect(result).toEqual({ ok: true, changed: false, effectiveFrom: "2026-06-01" });
    expect(mocks.userBaseOffice.create).not.toHaveBeenCalled();
    expect(mocks.userBaseOffice.update).not.toHaveBeenCalled();
    expect(mocks.logAuditEvent).not.toHaveBeenCalled();
  });

  it("updates today's row when the user already changed it today", async () => {
    mocks.getActiveOffice.mockResolvedValue(pune);
    mocks.userBaseOffice.findMany.mockResolvedValue([historyRow("off-kolkata", "2026-12-09", 1)]);
    mocks.userBaseOffice.findFirst.mockResolvedValue({ id: "row-today" });

    const result = await setBaseOffice("u1", pune.id, "user", "u1", "Asia/Kolkata", now);

    expect(result.ok).toBe(true);
    expect(mocks.userBaseOffice.update).toHaveBeenCalledWith({
      where: { id: "row-today" },
      data: { officeId: pune.id, setBy: "user" },
    });
    expect(mocks.userBaseOffice.create).not.toHaveBeenCalled();
  });

  it("rejects an office that is missing or inactive", async () => {
    mocks.getActiveOffice.mockResolvedValue(null);
    const result = await setBaseOffice("u1", "gone", "user", "u1", "Asia/Kolkata", now);
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(mocks.userBaseOffice.create).not.toHaveBeenCalled();
  });

  it("rejects an empty office id", async () => {
    const result = await setBaseOffice("u1", " ", "user", "u1", "Asia/Kolkata", now);
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(mocks.getActiveOffice).not.toHaveBeenCalled();
  });
});

describe("getCurrentBaseOffice and needsBaseOffice", () => {
  const now = new Date("2026-12-08T10:00:00Z");

  it("returns the latest row effective today with names", async () => {
    mocks.userBaseOffice.findMany.mockResolvedValue([
      {
        officeId: "off-pune",
        effectiveFrom: "2026-06-01",
        office: { name: "Pune Baner", location: { id: "loc-pune", name: "Pune", pointsPerDay: 4 } },
      },
    ]);
    await expect(getCurrentBaseOffice("u1", "Asia/Kolkata", now)).resolves.toEqual({
      officeId: "off-pune",
      officeName: "Pune Baner",
      locationId: "loc-pune",
      locationName: "Pune",
      pointsPerDay: 4,
      effectiveFrom: "2026-06-01",
    });
    expect(mocks.userBaseOffice.findMany.mock.calls[0]![0].where).toEqual({
      userId: "u1",
      effectiveFrom: { lte: "2026-12-08" },
    });
  });

  it("needs a base office only when offices exist and the user has none", async () => {
    mocks.userBaseOffice.findMany.mockResolvedValue([]);
    mocks.office.count.mockResolvedValue(3);
    await expect(needsBaseOffice("u1", "Asia/Kolkata")).resolves.toBe(true);

    mocks.office.count.mockResolvedValue(0);
    await expect(needsBaseOffice("u1", "Asia/Kolkata")).resolves.toBe(false);
  });

  it("does not need one when the user already has it", async () => {
    mocks.userBaseOffice.findMany.mockResolvedValue([
      {
        officeId: "off-pune",
        effectiveFrom: "2026-06-01",
        office: { name: "Pune Baner", location: { id: "loc-pune", name: "Pune", pointsPerDay: 4 } },
      },
    ]);
    mocks.office.count.mockResolvedValue(3);
    await expect(needsBaseOffice("u1", "Asia/Kolkata")).resolves.toBe(false);
  });
});
