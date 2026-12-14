import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dayOfficeTagFindMany: vi.fn(),
  userBaseOfficeFindMany: vi.fn(),
  officeFindUnique: vi.fn(),
  officeUpdate: vi.fn(),
  officeDelete: vi.fn(),
  locationFindUnique: vi.fn(),
  logAuditEvent: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    dayOfficeTag: { findMany: mocks.dayOfficeTagFindMany },
    userBaseOffice: { findMany: mocks.userBaseOfficeFindMany },
    office: {
      findUnique: mocks.officeFindUnique,
      update: mocks.officeUpdate,
      delete: mocks.officeDelete,
    },
    location: { findUnique: mocks.locationFindUnique },
  },
}));
vi.mock("@/lib/audit-log", () => ({ logAuditEvent: mocks.logAuditEvent }));
vi.mock("@/lib/day-hours", () => ({ aggregateHoursForDay: vi.fn(async () => 0) }));
vi.mock("@/lib/app-config", () => ({
  DEFAULT_PILOT_START_MONTH_KEY: "2026-09",
  getAppConfig: vi.fn(),
  fiscalYearConfigFromApp: () => ({ startMonth: 4, endMonth: 3 }),
}));

import { basePointsOnDay, toBaseOfficeHistory } from "@/lib/planner/base-office-history";
import { getBaseOfficeHistory } from "@/lib/planner/base-office-service";
import {
  OFFICE_POINTS_SELECT,
  effectivePointsPerDay,
  isSyncedOffice,
  officeEditBlockedReason,
} from "@/lib/planner/office-points";
import { deactivateOffice, updateOffice } from "@/lib/planner/office-service";
import { loadDayOfficesForMonth } from "@/lib/monthly-progress-server";
import { pointsForDay } from "@/lib/compliance-points";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("effectivePointsPerDay", () => {
  it("uses the office's own points over its location's", () => {
    expect(effectivePointsPerDay({ pointsPerDay: 3, location: { pointsPerDay: 1 } })).toBe(3);
    expect(effectivePointsPerDay({ pointsPerDay: 1, location: { pointsPerDay: 4 } })).toBe(1);
  });

  it("falls back to the location's points when the office has none", () => {
    expect(effectivePointsPerDay({ pointsPerDay: null, location: { pointsPerDay: 4 } })).toBe(4);
    expect(effectivePointsPerDay({ location: { pointsPerDay: 2 } })).toBe(2);
  });

  it("selects both the office and location points for loaders", () => {
    expect(OFFICE_POINTS_SELECT).toEqual({
      pointsPerDay: true,
      location: { select: { pointsPerDay: true } },
    });
  });
});

describe("loaders derive office points through effectivePointsPerDay", () => {
  it("loadDayOfficesForMonth: an office's own points override its location's", async () => {
    mocks.dayOfficeTagFindMany.mockResolvedValue([
      { dayKey: "2026-12-02", officeId: "synced", office: { pointsPerDay: 3, location: { pointsPerDay: 1 } } },
      { dayKey: "2026-12-03", officeId: "manual", office: { pointsPerDay: null, location: { pointsPerDay: 4 } } },
    ]);

    const result = await loadDayOfficesForMonth("u1", "2026-12");

    expect(result["2026-12-02"]).toEqual([{ officeId: "synced", pointsPerDay: 3 }]);
    expect(result["2026-12-03"]).toEqual([{ officeId: "manual", pointsPerDay: 4 }]);
    const query = mocks.dayOfficeTagFindMany.mock.calls[0]![0];
    expect(query.select.office.select).toEqual(OFFICE_POINTS_SELECT);
  });

  it("base office history: own points override, null falls back", async () => {
    mocks.userBaseOfficeFindMany.mockResolvedValue([
      {
        officeId: "a",
        effectiveFrom: "2026-10-01",
        createdAt: new Date("2026-10-01T00:00:00Z"),
        office: { pointsPerDay: 2, location: { pointsPerDay: 1 } },
      },
      {
        officeId: "b",
        effectiveFrom: "2026-11-01",
        createdAt: new Date("2026-11-01T00:00:00Z"),
        office: { pointsPerDay: null, location: { pointsPerDay: 4 } },
      },
    ]);
    const history = await getBaseOfficeHistory("u1");
    expect(history.map((h) => h.pointsPerDay)).toEqual([2, 4]);
    expect(toBaseOfficeHistory([]).length).toBe(0);
  });

  it("a day scores with the day tag's own points over the base office", () => {
    const history = [{ officeId: "base", pointsPerDay: 1, effectiveFrom: "2026-10-01" }];
    expect(pointsForDay("2026-12-02", [{ officeId: "synced", pointsPerDay: 3 }], history)).toBe(3);
  });
});

describe("a base office whose office becomes inactive", () => {
  it("still scores from history: the history query does not filter on active", async () => {
    mocks.userBaseOfficeFindMany.mockResolvedValue([
      {
        officeId: "closed",
        effectiveFrom: "2026-10-01",
        createdAt: new Date("2026-10-01T00:00:00Z"),
        office: { pointsPerDay: 3, location: { pointsPerDay: 1 } },
      },
    ]);
    const history = await getBaseOfficeHistory("u1");
    const where = mocks.userBaseOfficeFindMany.mock.calls[0]![0].where;
    expect(where).toEqual({ userId: "u1" });
    expect(basePointsOnDay(history, "2026-11-10")).toBe(3);
  });
});

describe("synced offices are read-only except the city", () => {
  const synced = { externalSource: "office-presence", externalId: "op-1" };
  const manual = { externalSource: null, externalId: null };

  it("isSyncedOffice needs the source and an external id", () => {
    expect(isSyncedOffice(synced)).toBe(true);
    expect(isSyncedOffice(manual)).toBe(false);
    expect(isSyncedOffice({ externalSource: "office-presence", externalId: null })).toBe(false);
    expect(isSyncedOffice({ externalSource: "other", externalId: "x" })).toBe(false);
  });

  it("rejects name, points and active for a synced office but allows locationId", () => {
    expect(officeEditBlockedReason(synced, { name: "New" })).toMatch(/Office Presence/);
    expect(officeEditBlockedReason(synced, { active: false })).toMatch(/Office Presence/);
    expect(officeEditBlockedReason(synced, { pointsPerDay: 2 })).toMatch(/Office Presence/);
    expect(officeEditBlockedReason(synced, {})).toBeNull();
  });

  it("allows name and active for a manual office but never an office points edit", () => {
    expect(officeEditBlockedReason(manual, { name: "New", active: false })).toBeNull();
    expect(officeEditBlockedReason(manual, { pointsPerDay: 2 })).toMatch(/location/);
  });

  it("updateOffice refuses a synced rename without writing, and allows a city change", async () => {
    mocks.officeFindUnique.mockResolvedValue({
      id: "o1",
      name: "Synced HQ",
      locationId: "unassigned",
      active: true,
      ...synced,
    });

    const refused = await updateOffice({ adminId: "a1", officeId: "o1", name: "Renamed" });
    expect(refused).toMatchObject({ ok: false, status: 400 });
    const refusedActive = await updateOffice({ adminId: "a1", officeId: "o1", active: false });
    expect(refusedActive.ok).toBe(false);
    expect(mocks.officeUpdate).not.toHaveBeenCalled();

    mocks.locationFindUnique.mockResolvedValue({ id: "pune" });
    mocks.officeUpdate.mockResolvedValue({ id: "o1", name: "Synced HQ", locationId: "pune", active: true });
    const moved = await updateOffice({ adminId: "a1", officeId: "o1", locationId: "pune" });
    expect(moved.ok).toBe(true);
    expect(mocks.officeUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { locationId: "pune" } }),
    );
    expect(mocks.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: "office_update" }),
    );
  });

  it("deactivateOffice refuses a synced office (no update, no delete)", async () => {
    mocks.officeFindUnique.mockResolvedValue({ id: "o1", name: "Synced HQ", ...synced });
    const result = await deactivateOffice({ adminId: "a1", officeId: "o1", hardDeleteIfUnused: true });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(mocks.officeUpdate).not.toHaveBeenCalled();
    expect(mocks.officeDelete).not.toHaveBeenCalled();
  });
});
