import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  runOfficesSync: vi.fn(),
  getOfficesSyncStatus: vi.fn(),
  updateOffice: vi.fn(),
  deactivateOffice: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/admin", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/planner/offices-sync", () => ({
  runOfficesSync: mocks.runOfficesSync,
  getOfficesSyncStatus: mocks.getOfficesSyncStatus,
}));
vi.mock("@/lib/planner/office-service", () => ({
  updateOffice: mocks.updateOffice,
  deactivateOffice: mocks.deactivateOffice,
}));

import * as syncRoute from "@/app/api/admin/offices-sync/route";
import * as officeRoute from "@/app/api/admin/offices/[id]/route";
import { describeSyncedOffice, isOfficeReadOnly, officesNeedingCity } from "@/lib/planner/admin-ui-helpers";
import { describeAuditAction } from "@/lib/audit-actions";
import { CRON_JOBS, isCronJobName } from "@/lib/cron-jobs";

function post(body?: unknown, raw?: string): Request {
  return new Request("https://office.example/api/admin/offices-sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
}

const report = {
  status: "applied",
  message: "Synced",
  dryRun: false,
  forced: false,
  counts: null,
  skipped: [],
  needsCity: 0,
  generatedAt: null,
  changes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdmin.mockResolvedValue({ id: "admin-1", role: "admin" });
  mocks.runOfficesSync.mockResolvedValue({ ok: true, report });
  mocks.getOfficesSyncStatus.mockResolvedValue({ configured: true, lastRun: null });
});

describe("admin offices-sync route", () => {
  it("forbids a non-admin on GET and POST without running anything", async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    expect((await syncRoute.GET()).status).toBe(403);
    expect((await syncRoute.POST(post({}))).status).toBe(403);
    expect(mocks.runOfficesSync).not.toHaveBeenCalled();
    expect(mocks.getOfficesSyncStatus).not.toHaveBeenCalled();
  });

  it("GET returns the last run status", async () => {
    mocks.getOfficesSyncStatus.mockResolvedValue({
      configured: true,
      lastRun: { at: "2026-12-09T10:00:00.000Z", status: "applied" },
    });
    const response = await syncRoute.GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      configured: true,
      lastRun: { status: "applied" },
    });
  });

  it("POST applies by default, including with an empty body", async () => {
    const response = await syncRoute.POST(post());
    expect(response.status).toBe(200);
    expect(mocks.runOfficesSync).toHaveBeenCalledWith({ adminId: "admin-1", dryRun: false, force: false });
    expect((await response.json()).report.status).toBe("applied");
  });

  it("POST passes dryRun and force through", async () => {
    await syncRoute.POST(post({ dryRun: true }));
    expect(mocks.runOfficesSync).toHaveBeenLastCalledWith({ adminId: "admin-1", dryRun: true, force: false });
    await syncRoute.POST(post({ force: true }));
    expect(mocks.runOfficesSync).toHaveBeenLastCalledWith({ adminId: "admin-1", dryRun: false, force: true });
  });

  it("POST rejects a malformed body with 400 and does not run", async () => {
    expect((await syncRoute.POST(post(undefined, "{nope"))).status).toBe(400);
    expect((await syncRoute.POST(post([]))).status).toBe(400);
    expect((await syncRoute.POST(post({ dryRun: "yes" }))).status).toBe(400);
    expect((await syncRoute.POST(post({ force: 1 }))).status).toBe(400);
    expect(mocks.runOfficesSync).not.toHaveBeenCalled();
  });

  it("POST returns the service's failure status (guardrail abort is 409, Office Presence is 502)", async () => {
    mocks.runOfficesSync.mockResolvedValueOnce({ ok: false, error: "Use force to apply anyway.", status: 409 });
    const aborted = await syncRoute.POST(post({}));
    expect(aborted.status).toBe(409);
    expect(await aborted.json()).toEqual({ error: "Use force to apply anyway." });

    mocks.runOfficesSync.mockResolvedValueOnce({ ok: false, error: "Office Presence returned HTTP 500", status: 502 });
    expect((await syncRoute.POST(post({}))).status).toBe(502);
  });

  it("POST answers 500 with a generic message when the service throws", async () => {
    mocks.runOfficesSync.mockRejectedValueOnce(new Error("secret-ish detail"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await syncRoute.POST(post({}));
    spy.mockRestore();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("secret-ish");
  });
});

describe("admin office PATCH route for synced offices", () => {
  const ctx = { params: Promise.resolve({ id: "o1" }) };

  function patch(body: unknown): Request {
    return new Request("https://office.example/api/admin/offices/o1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("forwards locationId, name, active and pointsPerDay to the service, which decides read-only", async () => {
    mocks.updateOffice.mockResolvedValue({ ok: true, office: { id: "o1" } });
    await officeRoute.PATCH(patch({ locationId: "loc-1" }), ctx);
    expect(mocks.updateOffice).toHaveBeenCalledWith(
      expect.objectContaining({ adminId: "admin-1", officeId: "o1", locationId: "loc-1", name: undefined }),
    );

    mocks.updateOffice.mockResolvedValue({
      ok: false,
      error: "The name of a synced office comes from Office Presence",
      status: 400,
    });
    const refused = await officeRoute.PATCH(patch({ name: "x", pointsPerDay: 5 }), ctx);
    expect(refused.status).toBe(400);
    expect(mocks.updateOffice).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "x", pointsPerDay: 5 }),
    );
  });

  it("is admin only", async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    expect((await officeRoute.PATCH(patch({ locationId: "x" }), ctx)).status).toBe(403);
    expect(mocks.updateOffice).not.toHaveBeenCalled();
  });
});

describe("admin UI helpers for synced offices", () => {
  const locations = [
    {
      id: "loc-un",
      name: "Unassigned",
      pointsPerDay: 1,
      active: true,
      offices: [
        { id: "a", name: "B Synced", locationId: "loc-un", active: true, synced: true, addressLabel: "Mumbai" },
        { id: "b", name: "A Synced", locationId: "loc-un", active: true, synced: true },
        { id: "c", name: "Inactive Synced", locationId: "loc-un", active: false, synced: true },
        { id: "d", name: "Manual", locationId: "loc-un", active: true },
      ],
    },
    {
      id: "loc-pune",
      name: "Pune",
      pointsPerDay: 4,
      active: true,
      offices: [{ id: "e", name: "Pune Synced", locationId: "loc-pune", active: true, synced: true }],
    },
  ];

  it("lists only active synced offices in Unassigned, sorted by name", () => {
    const needs = officesNeedingCity(locations);
    expect(needs.map((n) => n.office.id)).toEqual(["b", "a"]);
    expect(needs[1]!.addressLabel).toBe("Mumbai");
  });

  it("marks synced offices read-only and describes them", () => {
    expect(isOfficeReadOnly({ synced: true })).toBe(true);
    expect(isOfficeReadOnly({})).toBe(false);
    expect(
      describeSyncedOffice({ id: "a", name: "x", locationId: "l", active: true, pointsPerDay: 3, radiusMeters: 150 }),
    ).toBe("3 points per day, radius 150 m");
    expect(
      describeSyncedOffice({ id: "a", name: "x", locationId: "l", active: true, pointsPerDay: 1 }),
    ).toBe("1 point per day");
  });
});

describe("registration", () => {
  it("registers offices-sync inside agent-alerts so Admin cron shows it", () => {
    const job = CRON_JOBS.find((j) => j.name === "offices-sync");
    expect(job).toBeDefined();
    expect("runsWithin" in job! && job.runsWithin).toBe("agent-alerts");
    expect(isCronJobName("offices-sync")).toBe(true);
  });

  it("has an audit action guide entry that is not the generic fallback", () => {
    expect(describeAuditAction("offices_sync").label).toBe("Office Presence sync");
  });
});
