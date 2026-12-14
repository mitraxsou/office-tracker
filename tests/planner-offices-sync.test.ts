import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  officeFindMany: vi.fn(),
  officeCreate: vi.fn((args: unknown) => ({ op: "create", args })),
  officeUpdate: vi.fn((args: unknown) => ({ op: "update", args })),
  locationFindMany: vi.fn(),
  locationFindFirst: vi.fn(),
  locationCreate: vi.fn(),
  locationUpdate: vi.fn(),
  transaction: vi.fn(async (ops: unknown[]) => ops),
  userFindFirst: vi.fn(),
  auditFindFirst: vi.fn(),
  logAuditEvent: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    office: { findMany: mocks.officeFindMany, create: mocks.officeCreate, update: mocks.officeUpdate },
    location: {
      findMany: mocks.locationFindMany,
      findFirst: mocks.locationFindFirst,
      create: mocks.locationCreate,
      update: mocks.locationUpdate,
    },
    user: { findFirst: mocks.userFindFirst },
    auditLog: { findFirst: mocks.auditFindFirst },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/audit-log", () => ({ logAuditEvent: mocks.logAuditEvent }));

import {
  DEFAULT_OFFICE_PRESENCE_URL,
  MAX_INCOMING_OFFICES,
  MAX_RESPONSE_BYTES,
  evaluateGuardrails,
  fetchPresenceExport,
  getOfficesSyncStatus,
  locationNameMatches,
  matchLocationForAddress,
  parsePresenceOffices,
  planOfficesSync,
  resolveExportUrl,
  runOfficesSync,
  runOfficesSyncWith,
  toLastRun,
  type ExistingSyncOffice,
  type OfficesSyncDeps,
  type PresenceOffice,
  type SyncLocation,
} from "@/lib/planner/offices-sync";

const SECRET = "test-secret-value";

function rawOffice(overrides: Record<string, unknown> = {}) {
  return {
    id: "op-1",
    name: "Pune Baner",
    latitude: 18.56,
    longitude: 73.78,
    radiusMeters: 150,
    pointsPerVisitDay: 3,
    addressLabel: "Baner, Pune 411045",
    status: "active",
    deletedAt: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function payload(offices: unknown[], extra: Record<string, unknown> = {}) {
  return { ok: true, generatedAt: "2026-12-09T10:00:00.000Z", offices, ...extra };
}

function presence(overrides: Partial<PresenceOffice> = {}): PresenceOffice {
  return {
    id: "op-1",
    name: "Pune Baner",
    latitude: 18.56,
    longitude: 73.78,
    radiusMeters: 150,
    pointsPerDay: 3,
    addressLabel: "Baner, Pune 411045",
    active: true,
    ...overrides,
  };
}

function existing(overrides: Partial<ExistingSyncOffice> = {}): ExistingSyncOffice {
  return {
    id: "o-1",
    name: "Pune Baner",
    locationId: "loc-pune",
    active: true,
    externalSource: "office-presence",
    externalId: "op-1",
    pointsPerDay: 3,
    latitude: 18.56,
    longitude: 73.78,
    radiusMeters: 150,
    addressLabel: "Baner, Pune 411045",
    ...overrides,
  };
}

function manual(overrides: Partial<ExistingSyncOffice> = {}): ExistingSyncOffice {
  return existing({
    id: "m-1",
    externalSource: null,
    externalId: null,
    pointsPerDay: null,
    latitude: null,
    longitude: null,
    radiusMeters: null,
    addressLabel: null,
    ...overrides,
  });
}

const LOCATIONS: SyncLocation[] = [
  { id: "loc-pune", name: "Pune", active: true },
  { id: "loc-kol", name: "Kolkata", active: true },
  { id: "loc-york", name: "York", active: true },
  { id: "loc-newyork", name: "New York", active: true },
  { id: "loc-old", name: "Delhi", active: false },
];

function parsed(json: unknown) {
  const result = parsePresenceOffices(json);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("parsePresenceOffices", () => {
  it("accepts a valid active and a valid inactive office", () => {
    const result = parsed(
      payload([rawOffice(), rawOffice({ id: "op-2", name: "Closed", status: "inactive" })]),
    );
    expect(result.offices).toHaveLength(2);
    expect(result.offices[0]).toMatchObject({ id: "op-1", pointsPerDay: 3, radiusMeters: 150, active: true });
    expect(result.offices[1]).toMatchObject({ id: "op-2", active: false });
    expect(result.skipped).toEqual([]);
  });

  it("treats a non-null deletedAt as inactive even when status is active", () => {
    const result = parsed(payload([rawOffice({ deletedAt: "2026-11-01T00:00:00.000Z" })]));
    expect(result.offices[0]!.active).toBe(false);
  });

  it("trims and collapses the name and address", () => {
    const result = parsed(
      payload([rawOffice({ name: "  Pune   Baner  ", addressLabel: "  Baner,   Pune  " })]),
    );
    expect(result.offices[0]).toMatchObject({ name: "Pune Baner", addressLabel: "Baner, Pune" });
    const empty = parsed(payload([rawOffice({ addressLabel: "   " })]));
    expect(empty.offices[0]!.addressLabel).toBeNull();
    const nullAddress = parsed(payload([rawOffice({ addressLabel: null })]));
    expect(nullAddress.offices[0]!.addressLabel).toBeNull();
  });

  it("ignores other status values and reports them", () => {
    const result = parsed(
      payload([rawOffice({ status: "pending" }), rawOffice({ id: "op-9", status: "rejected" }), rawOffice({ id: "op-3" })]),
    );
    expect(result.offices.map((o) => o.id)).toEqual(["op-3"]);
    expect(result.skipped.map((s) => s.id)).toEqual(["op-1", "op-9"]);
  });

  it("skips and reports invalid rows without failing the rest", () => {
    const result = parsed(
      payload([
        rawOffice({ id: "bad-lat", latitude: 91 }),
        rawOffice({ id: "bad-lng", longitude: -181 }),
        rawOffice({ id: "bad-radius", radiusMeters: 0 }),
        rawOffice({ id: "huge-radius", radiusMeters: 1_000_000 }),
        rawOffice({ id: "bad-points", pointsPerVisitDay: 0 }),
        rawOffice({ id: "big-points", pointsPerVisitDay: 9 }),
        rawOffice({ id: "frac-points", pointsPerVisitDay: 1.5 }),
        rawOffice({ id: "nan", latitude: "18" }),
        rawOffice({ id: "no-name", name: "  " }),
        rawOffice({ id: "bad-deleted", deletedAt: "not a date" }),
        rawOffice({ id: "bad-address", addressLabel: 5 }),
        { id: "", name: "x" },
        null,
        "text",
        rawOffice({ id: "good" }),
      ]),
    );
    expect(result.offices.map((o) => o.id)).toEqual(["good"]);
    expect(result.skipped).toHaveLength(14);
    expect(result.skipped.every((s) => s.reason.length > 0)).toBe(true);
    expect(result.skippedIds).toContain("bad-lat");
    expect(result.skippedIds).not.toContain("good");
  });

  it("rounds a fractional radius and rejects duplicate ids", () => {
    const result = parsed(payload([rawOffice({ radiusMeters: 149.6 }), rawOffice()]));
    expect(result.offices).toHaveLength(1);
    expect(result.offices[0]!.radiusMeters).toBe(150);
    expect(result.skipped).toEqual([{ id: "op-1", reason: "duplicate id" }]);
  });

  it("rejects a bad payload as a whole", () => {
    for (const bad of [null, [], "x", 5, { ok: false, offices: [] }, { ok: true }, { ok: true, offices: "no" }]) {
      expect(parsePresenceOffices(bad).ok).toBe(false);
    }
  });

  it("enforces the size cap on the list", () => {
    const many = Array.from({ length: MAX_INCOMING_OFFICES + 1 }, (_, i) => rawOffice({ id: `o${i}` }));
    expect(parsePresenceOffices(payload(many)).ok).toBe(false);
    const atCap = Array.from({ length: MAX_INCOMING_OFFICES }, (_, i) => rawOffice({ id: `o${i}` }));
    expect(parsePresenceOffices(payload(atCap)).ok).toBe(true);
  });
});

describe("city matching", () => {
  it("matches whole words, case-insensitively", () => {
    expect(locationNameMatches("Pune", "Baner, pune 411045")).toBe(true);
    expect(locationNameMatches("Pune", "PUNE")).toBe(true);
    expect(locationNameMatches("Pune", "Punekar Road")).toBe(false);
    expect(locationNameMatches("Pune", "Spunes")).toBe(false);
    expect(locationNameMatches("Pune", "Pune-411045")).toBe(true);
  });

  it("treats regex characters in a location name literally", () => {
    expect(locationNameMatches("St. John (HQ)", "Near St. John (HQ) gate")).toBe(true);
    expect(locationNameMatches("A.B", "AxB")).toBe(false);
  });

  it("picks the location only when exactly one active location matches", () => {
    expect(matchLocationForAddress("Baner, Pune", LOCATIONS)?.id).toBe("loc-pune");
    expect(matchLocationForAddress("Salt Lake, Kolkata", LOCATIONS)?.id).toBe("loc-kol");
  });

  it("returns null for no match, several matches, an inactive match or no address", () => {
    expect(matchLocationForAddress("Somewhere in Mumbai", LOCATIONS)).toBeNull();
    expect(matchLocationForAddress("Pune and Kolkata campus", LOCATIONS)).toBeNull();
    // "New York" contains the word "York", so two locations match: ambiguous.
    expect(matchLocationForAddress("New York office", LOCATIONS)).toBeNull();
    expect(matchLocationForAddress("Connaught Place, Delhi", LOCATIONS)).toBeNull();
    expect(matchLocationForAddress(null, LOCATIONS)).toBeNull();
  });

  it("never matches the Unassigned holding location itself", () => {
    const withHolding = [...LOCATIONS, { id: "loc-un", name: "Unassigned", active: true }];
    expect(matchLocationForAddress("Unassigned wing", withHolding)).toBeNull();
  });
});

describe("planOfficesSync", () => {
  it("creates a new office in the matched city", () => {
    const plan = planOfficesSync([], LOCATIONS, [presence()]);
    expect(plan.counts.create).toBe(1);
    expect(plan.actions[0]).toMatchObject({ kind: "create", externalId: "op-1", locationId: "loc-pune" });
    expect(plan.needsUnassigned).toBe(false);
  });

  it("creates an office with no city match in Unassigned (null location)", () => {
    const plan = planOfficesSync([], LOCATIONS, [presence({ addressLabel: "Mumbai" })]);
    expect(plan.actions[0]).toMatchObject({ kind: "create", locationId: null });
    expect(plan.needsUnassigned).toBe(true);
  });

  it("does not create an office that is already inactive in Office Presence", () => {
    const plan = planOfficesSync([], LOCATIONS, [presence({ active: false })]);
    expect(plan.counts.create).toBe(0);
    expect(plan.counts.skipped).toBe(1);
  });

  it("adopts a single unlinked office with the same name and keeps its city", () => {
    const plan = planOfficesSync(
      [manual({ name: "pune baner", locationId: "loc-kol" })],
      LOCATIONS,
      [presence()],
    );
    expect(plan.counts.adopt).toBe(1);
    expect(plan.counts.create).toBe(0);
    const action = plan.actions[0]!;
    expect(action).toMatchObject({ kind: "adopt", officeId: "m-1", externalId: "op-1" });
    expect(action).not.toHaveProperty("locationId");
  });

  it("does not adopt when several unlinked offices share the name", () => {
    const plan = planOfficesSync(
      [manual({ id: "m-1" }), manual({ id: "m-2" })],
      LOCATIONS,
      [presence()],
    );
    expect(plan.counts.adopt).toBe(0);
    expect(plan.counts.create).toBe(1);
  });

  it("adopts a manual office for only one of two incoming offices with the same name", () => {
    const plan = planOfficesSync(
      [manual()],
      LOCATIONS,
      [presence(), presence({ id: "op-2" })],
    );
    expect(plan.counts.adopt).toBe(1);
    expect(plan.counts.create).toBe(1);
  });

  it("does not adopt an already linked office by name", () => {
    const plan = planOfficesSync(
      [existing({ externalId: "other-id", name: "Pune Baner" })],
      LOCATIONS,
      [presence()],
    );
    expect(plan.counts.adopt).toBe(0);
    expect(plan.counts.create).toBe(1);
  });

  it("reports unchanged when nothing differs", () => {
    const plan = planOfficesSync([existing()], LOCATIONS, [presence()]);
    expect(plan.counts).toMatchObject({ unchanged: 1, update: 0, create: 0, deactivate: 0 });
  });

  it("updates changed fields and never includes locationId", () => {
    const plan = planOfficesSync(
      [existing({ locationId: "loc-kol" })],
      LOCATIONS,
      [presence({ name: "Pune Baner Hub", pointsPerDay: 4, radiusMeters: 200, addressLabel: "Mumbai" })],
    );
    expect(plan.counts.update).toBe(1);
    const action = plan.actions[0]!;
    expect(action.kind).toBe("update");
    if (action.kind !== "update") throw new Error("unreachable");
    expect(action.fields).toEqual({
      name: "Pune Baner Hub",
      pointsPerDay: 4,
      radiusMeters: 200,
      addressLabel: "Mumbai",
    });
    expect(JSON.stringify(plan)).not.toContain("loc-kol");
  });

  it("never reassigns the city of an existing synced office, even if the address now matches another", () => {
    const plan = planOfficesSync(
      [existing({ locationId: "loc-unassigned" })],
      [...LOCATIONS, { id: "loc-unassigned", name: "Unassigned", active: true }],
      [presence({ addressLabel: "Kolkata" })],
    );
    for (const action of plan.actions) expect(action).not.toHaveProperty("locationId");
  });

  it("deactivates an office that Office Presence marks inactive", () => {
    const plan = planOfficesSync([existing()], LOCATIONS, [presence({ active: false })]);
    expect(plan.counts.deactivate).toBe(1);
    expect(plan.actions[0]).toMatchObject({ kind: "deactivate", active: false });
  });

  it("deactivates a synced office that is missing from the export, never deletes", () => {
    const plan = planOfficesSync([existing()], LOCATIONS, [presence({ id: "op-other", name: "Other" })]);
    expect(plan.counts.deactivate).toBe(1);
    expect(plan.counts.create).toBe(1);
    expect(plan.actions.some((a) => (a.kind as string) === "delete")).toBe(false);
  });

  it("leaves an already inactive missing office as unchanged", () => {
    const plan = planOfficesSync([existing({ active: false })], LOCATIONS, [presence({ id: "other", name: "Other" })]);
    expect(plan.counts.deactivate).toBe(0);
    expect(plan.counts.unchanged).toBe(1);
  });

  it("does not deactivate a synced office whose row was unusable (skipped)", () => {
    const plan = planOfficesSync([existing()], LOCATIONS, [], { skippedIds: ["op-1"] });
    expect(plan.counts.deactivate).toBe(0);
  });

  it("reactivates a synced office that is active again", () => {
    const plan = planOfficesSync([existing({ active: false })], LOCATIONS, [presence()]);
    expect(plan.counts.reactivate).toBe(1);
    expect(plan.actions[0]).toMatchObject({ kind: "reactivate", active: true });
  });

  it("leaves manual offices alone", () => {
    const plan = planOfficesSync([manual({ name: "Unrelated" })], LOCATIONS, []);
    expect(plan.actions).toEqual([]);
  });

  it("counts synced offices for the guardrails", () => {
    const plan = planOfficesSync(
      [existing(), existing({ id: "o-2", externalId: "op-2", active: false }), manual()],
      LOCATIONS,
      [presence()],
    );
    expect(plan.existingSynced).toBe(2);
    expect(plan.existingSyncedActive).toBe(1);
  });
});

describe("guardrails", () => {
  function syncedSet(n: number) {
    return Array.from({ length: n }, (_, i) => existing({ id: `o-${i}`, externalId: `op-${i}`, name: `Office ${i}` }));
  }

  it("refuses zero offices when synced offices exist", () => {
    const plan = planOfficesSync(syncedSet(3), LOCATIONS, []);
    const guard = evaluateGuardrails(plan, 0);
    expect(guard.ok).toBe(false);
  });

  it("allows zero offices when nothing is synced yet", () => {
    const plan = planOfficesSync([], LOCATIONS, []);
    expect(evaluateGuardrails(plan, 0).ok).toBe(true);
  });

  it("refuses when more than half of active synced offices would be deactivated", () => {
    const offices = syncedSet(4);
    // Only op-0 remains: 3 of 4 deactivated.
    const plan = planOfficesSync(offices, LOCATIONS, [presence({ id: "op-0", name: "Office 0", addressLabel: null, latitude: 18.56 })]);
    expect(plan.counts.deactivate).toBe(3);
    const guard = evaluateGuardrails(plan, 1);
    expect(guard.ok).toBe(false);
  });

  it("allows exactly half", () => {
    const offices = syncedSet(4);
    const incoming = [0, 1].map((i) => presence({ id: `op-${i}`, name: `Office ${i}` }));
    const plan = planOfficesSync(offices, LOCATIONS, incoming);
    expect(plan.counts.deactivate).toBe(2);
    expect(evaluateGuardrails(plan, 2).ok).toBe(true);
  });
});

describe("resolveExportUrl", () => {
  it("defaults to the Office Presence deployment and builds the export path", () => {
    expect(resolveExportUrl({})).toEqual({
      ok: true,
      value: `${DEFAULT_OFFICE_PRESENCE_URL}/api/cron/offices-export`,
    });
  });

  it("uses OFFICE_PRESENCE_URL from env and trims trailing slashes", () => {
    expect(resolveExportUrl({ OFFICE_PRESENCE_URL: " https://op.example.com// " })).toEqual({
      ok: true,
      value: "https://op.example.com/api/cron/offices-export",
    });
  });

  it("requires https except for localhost, and rejects garbage", () => {
    expect(resolveExportUrl({ OFFICE_PRESENCE_URL: "http://op.example.com" }).ok).toBe(false);
    expect(resolveExportUrl({ OFFICE_PRESENCE_URL: "http://localhost:3000" }).ok).toBe(true);
    expect(resolveExportUrl({ OFFICE_PRESENCE_URL: "not a url" }).ok).toBe(false);
  });
});

describe("fetchPresenceExport", () => {
  function jsonResponse(body: unknown, init: ResponseInit = {}) {
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
      ...init,
    });
  }

  it("is 'not configured' with no network call when the secret is unset or blank", async () => {
    const fetchImpl = vi.fn();
    expect(await fetchPresenceExport({ env: {}, fetchImpl })).toEqual({ status: "not_configured" });
    expect(
      await fetchPresenceExport({ env: { OFFICE_PRESENCE_EXPORT_SECRET: "   " }, fetchImpl }),
    ).toEqual({ status: "not_configured" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("calls the export URL from env with the bearer header, no redirects and an abort signal", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(payload([rawOffice()])));
    const result = await fetchPresenceExport({
      env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET, OFFICE_PRESENCE_URL: "https://op.example.com" },
      fetchImpl,
    });
    expect(result.status).toBe("ok");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://op.example.com/api/cron/offices-export");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SECRET}`);
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("reads env at call time", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(payload([])));
    const before = await fetchPresenceExport({ env: {}, fetchImpl });
    const after = await fetchPresenceExport({ env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET }, fetchImpl });
    expect(before.status).toBe("not_configured");
    expect(after.status).toBe("ok");
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe(
      `${DEFAULT_OFFICE_PRESENCE_URL}/api/cron/offices-export`,
    );
  });

  it("reports HTTP errors without leaking the secret", async () => {
    const fetchImpl = vi.fn(async () => new Response("denied", { status: 401 }));
    const result = await fetchPresenceExport({ env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET }, fetchImpl });
    expect(result).toEqual({ status: "error", error: "Office Presence returned HTTP 401" });
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("aborts after the timeout", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const result = await fetchPresenceExport({
      env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET },
      fetchImpl,
      timeoutMs: 20,
    });
    expect(result).toEqual({ status: "error", error: "Office Presence did not answer within 10 seconds" });
  });

  it("does not leak the secret when the network fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError(`fetch failed for Bearer ${SECRET}`);
    });
    const result = await fetchPresenceExport({ env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET }, fetchImpl });
    expect(result.status).toBe("error");
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("rejects a response over the size cap, declared or streamed", async () => {
    const declared = vi.fn(
      async () => new Response("{}", { status: 200, headers: { "content-length": String(MAX_RESPONSE_BYTES + 1) } }),
    );
    const a = await fetchPresenceExport({ env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET }, fetchImpl: declared });
    expect(a).toEqual({ status: "error", error: "Office Presence response is too large" });

    const streamed = vi.fn(async () => new Response("x".repeat(MAX_RESPONSE_BYTES + 10), { status: 200 }));
    const b = await fetchPresenceExport({ env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET }, fetchImpl: streamed });
    expect(b).toEqual({ status: "error", error: "Office Presence response is too large" });
  });

  it("reports invalid JSON", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>", { status: 200 }));
    const result = await fetchPresenceExport({ env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET }, fetchImpl });
    expect(result).toEqual({ status: "error", error: "Office Presence returned invalid JSON" });
  });

  it("rejects an invalid OFFICE_PRESENCE_URL without a network call", async () => {
    const fetchImpl = vi.fn();
    const result = await fetchPresenceExport({
      env: { OFFICE_PRESENCE_EXPORT_SECRET: SECRET, OFFICE_PRESENCE_URL: "http://evil.example.com" },
      fetchImpl,
    });
    expect(result.status).toBe("error");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("runOfficesSyncWith", () => {
  function makeDeps(overrides: Partial<OfficesSyncDeps> = {}): OfficesSyncDeps & {
    applyPlan: ReturnType<typeof vi.fn>;
    record: ReturnType<typeof vi.fn>;
  } {
    return {
      fetchExport: vi.fn(async () => ({ status: "ok" as const, json: payload([rawOffice()]) })),
      loadState: vi.fn(async () => ({ offices: [] as ExistingSyncOffice[], locations: LOCATIONS })),
      applyPlan: vi.fn(async () => ({ unassignedCreated: false })),
      record: vi.fn(async () => {}),
      now: () => new Date("2026-12-09T10:00:00Z"),
      ...overrides,
    } as never;
  }

  it("returns a clear 'not configured' result, not an error, and writes nothing", async () => {
    const deps = makeDeps({ fetchExport: vi.fn(async () => ({ status: "not_configured" as const })) });
    const result = await runOfficesSyncWith(deps, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.status).toBe("not_configured");
    expect(result.report.message).toMatch(/not configured/i);
    expect(deps.loadState).not.toHaveBeenCalled();
    expect(deps.applyPlan).not.toHaveBeenCalled();
    expect(deps.record).not.toHaveBeenCalled();
  });

  it("dry run never writes and never records", async () => {
    const deps = makeDeps();
    const result = await runOfficesSyncWith(deps, { dryRun: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.status).toBe("dry_run");
    expect(result.report.counts?.create).toBe(1);
    expect(result.report.changes[0]).toMatch(/Create Pune Baner/);
    expect(deps.applyPlan).not.toHaveBeenCalled();
    expect(deps.record).not.toHaveBeenCalled();
  });

  it("dry run ignores force and still never writes, even past a guardrail", async () => {
    const deps = makeDeps({
      fetchExport: vi.fn(async () => ({ status: "ok" as const, json: payload([]) })),
      loadState: vi.fn(async () => ({ offices: [existing()], locations: LOCATIONS })),
    });
    const result = await runOfficesSyncWith(deps, { dryRun: true, force: true });
    expect(result.ok).toBe(true);
    expect(deps.applyPlan).not.toHaveBeenCalled();
  });

  it("applies, then records an 'applied' run", async () => {
    const deps = makeDeps();
    const result = await runOfficesSyncWith(deps, { source: "cron" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.status).toBe("applied");
    expect(deps.applyPlan).toHaveBeenCalledTimes(1);
    expect(deps.record).toHaveBeenCalledWith(
      expect.objectContaining({ status: "applied", source: "cron" }),
    );
  });

  it("aborts when Office Presence returns zero offices but synced offices exist", async () => {
    const deps = makeDeps({
      fetchExport: vi.fn(async () => ({ status: "ok" as const, json: payload([]) })),
      loadState: vi.fn(async () => ({ offices: [existing()], locations: LOCATIONS })),
    });
    const result = await runOfficesSyncWith(deps, {});
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(deps.applyPlan).not.toHaveBeenCalled();
    expect(deps.record).toHaveBeenCalledWith(expect.objectContaining({ status: "aborted" }));
  });

  it("aborts when more than half of the synced offices would be deactivated", async () => {
    const synced = Array.from({ length: 4 }, (_, i) =>
      existing({ id: `o-${i}`, externalId: `op-${i}`, name: `Office ${i}` }),
    );
    const deps = makeDeps({
      fetchExport: vi.fn(async () => ({
        status: "ok" as const,
        json: payload([rawOffice({ id: "op-0", name: "Office 0" })]),
      })),
      loadState: vi.fn(async () => ({ offices: synced, locations: LOCATIONS })),
    });
    const result = await runOfficesSyncWith(deps, {});
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(deps.applyPlan).not.toHaveBeenCalled();
  });

  it("applies past a guardrail only with force", async () => {
    const deps = makeDeps({
      fetchExport: vi.fn(async () => ({ status: "ok" as const, json: payload([]) })),
      loadState: vi.fn(async () => ({ offices: [existing()], locations: LOCATIONS })),
    });
    const result = await runOfficesSyncWith(deps, { force: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.forced).toBe(true);
    expect(result.report.message).toMatch(/force/i);
    expect(deps.applyPlan).toHaveBeenCalledTimes(1);
  });

  it("returns a 502 and records fetch_failed on a fetch error or a bad payload", async () => {
    const failing = makeDeps({
      fetchExport: vi.fn(async () => ({ status: "error" as const, error: "Office Presence returned HTTP 500" })),
    });
    expect(await runOfficesSyncWith(failing, {})).toMatchObject({ ok: false, status: 502 });
    expect(failing.record).toHaveBeenCalledWith(expect.objectContaining({ status: "fetch_failed" }));
    expect(failing.applyPlan).not.toHaveBeenCalled();

    const bad = makeDeps({ fetchExport: vi.fn(async () => ({ status: "ok" as const, json: { nope: true } })) });
    expect(await runOfficesSyncWith(bad, {})).toMatchObject({ ok: false, status: 502 });
  });

  it("counts offices that need a city, including ones already in Unassigned", async () => {
    const unassigned = { id: "loc-un", name: "Unassigned", active: true };
    const deps = makeDeps({
      fetchExport: vi.fn(async () => ({
        status: "ok" as const,
        json: payload([
          rawOffice({ id: "op-1" }),
          rawOffice({ id: "op-new", name: "Mystery", addressLabel: "Mumbai" }),
        ]),
      })),
      loadState: vi.fn(async () => ({
        offices: [existing({ locationId: "loc-un" })],
        locations: [...LOCATIONS, unassigned],
      })),
    });
    const result = await runOfficesSyncWith(deps, { dryRun: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.needsCity).toBe(2);
  });

  it("does not consult DISABLE_CRON_JOBS: an admin run still works when it is true", async () => {
    const previous = process.env.DISABLE_CRON_JOBS;
    process.env.DISABLE_CRON_JOBS = "true";
    try {
      const deps = makeDeps();
      const result = await runOfficesSyncWith(deps, { source: "admin" });
      expect(result.ok).toBe(true);
      expect(deps.applyPlan).toHaveBeenCalledTimes(1);
    } finally {
      if (previous === undefined) delete process.env.DISABLE_CRON_JOBS;
      else process.env.DISABLE_CRON_JOBS = previous;
    }
  });

  it("still succeeds when recording the run fails", async () => {
    const deps = makeDeps({
      record: vi.fn(async () => {
        throw new Error("audit down");
      }),
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runOfficesSyncWith(deps, {});
    spy.mockRestore();
    expect(result.ok).toBe(true);
  });
});

describe("runOfficesSync with the database layer (mocked prisma)", () => {
  const originalSecret = process.env.OFFICE_PRESENCE_EXPORT_SECRET;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.OFFICE_PRESENCE_EXPORT_SECRET = SECRET;
    mocks.locationFindMany.mockResolvedValue(LOCATIONS.map(({ id, name, active }) => ({ id, name, active })));
    mocks.userFindFirst.mockResolvedValue({ id: "admin-1" });
  });

  function mockFetchWith(offices: unknown[]) {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify(payload(offices)), { status: 200 }),
    ) as unknown as typeof fetch;
  }

  function restore() {
    globalThis.fetch = originalFetch;
    if (originalSecret === undefined) delete process.env.OFFICE_PRESENCE_EXPORT_SECRET;
    else process.env.OFFICE_PRESENCE_EXPORT_SECRET = originalSecret;
  }

  it("creates the Unassigned location on demand and writes offices in one transaction", async () => {
    mockFetchWith([
      rawOffice({ id: "op-1" }),
      rawOffice({ id: "op-2", name: "Mystery Office", addressLabel: "Mumbai" }),
    ]);
    mocks.officeFindMany.mockResolvedValue([]);
    mocks.locationFindFirst.mockResolvedValue(null);
    mocks.locationCreate.mockResolvedValue({ id: "loc-un" });
    try {
      const result = await runOfficesSync({ adminId: "admin-9" });
      expect(result.ok).toBe(true);
      expect(mocks.locationCreate).toHaveBeenCalledWith({
        data: { name: "Unassigned", pointsPerDay: 1, active: true },
        select: { id: true },
      });
      expect(mocks.transaction).toHaveBeenCalledTimes(1);
      const createArgs = mocks.officeCreate.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);
      expect(createArgs).toHaveLength(2);
      expect(createArgs[0]).toMatchObject({
        locationId: "loc-pune",
        externalSource: "office-presence",
        externalId: "op-1",
        pointsPerDay: 3,
        radiusMeters: 150,
        active: true,
      });
      expect(createArgs[1]).toMatchObject({ locationId: "loc-un", externalId: "op-2" });
      expect(mocks.logAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: "admin-9",
          action: "offices_sync",
          details: expect.objectContaining({ status: "applied", source: "admin" }),
        }),
      );
    } finally {
      restore();
    }
  });

  it("never writes locationId when updating or deactivating an existing synced office", async () => {
    mockFetchWith([rawOffice({ id: "op-1", pointsPerVisitDay: 5 })]);
    mocks.officeFindMany.mockResolvedValue([
      existing({ locationId: "loc-kol" }),
      existing({ id: "o-2", externalId: "op-2", name: "Gone", locationId: "loc-kol" }),
      existing({ id: "o-3", externalId: "op-3", name: "Stays gone", active: false }),
      existing({ id: "o-4", externalId: "op-4", name: "Another", locationId: "loc-kol", active: true }),
    ]);
    mocks.locationFindFirst.mockResolvedValue({ id: "loc-un", active: true });
    try {
      // 1 deactivation of 3 active (Gone, Another): 2 of 3 would deactivate, so use force.
      const result = await runOfficesSync({ adminId: "admin-9", force: true });
      expect(result.ok).toBe(true);
      expect(mocks.locationCreate).not.toHaveBeenCalled();
      const updates = mocks.officeUpdate.mock.calls.map((c) => c[0] as { where: { id: string }; data: Record<string, unknown> });
      expect(updates.map((u) => u.where.id).sort()).toEqual(["o-1", "o-2", "o-4"]);
      for (const update of updates) expect(update.data).not.toHaveProperty("locationId");
      expect(updates.find((u) => u.where.id === "o-1")!.data).toMatchObject({ pointsPerDay: 5 });
      expect(updates.find((u) => u.where.id === "o-2")!.data).toMatchObject({ active: false });
    } finally {
      restore();
    }
  });

  it("a dry run reads state but writes nothing and creates no location", async () => {
    mockFetchWith([rawOffice({ addressLabel: "Mumbai" })]);
    mocks.officeFindMany.mockResolvedValue([]);
    try {
      const result = await runOfficesSync({ adminId: "admin-9", dryRun: true });
      expect(result.ok).toBe(true);
      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(mocks.officeCreate).not.toHaveBeenCalled();
      expect(mocks.officeUpdate).not.toHaveBeenCalled();
      expect(mocks.locationCreate).not.toHaveBeenCalled();
      expect(mocks.logAuditEvent).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("is not configured without the secret: no fetch, no reads, no writes", async () => {
    delete process.env.OFFICE_PRESENCE_EXPORT_SECRET;
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const result = await runOfficesSync({ adminId: "admin-9" });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.report.status).toBe("not_configured");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(mocks.officeFindMany).not.toHaveBeenCalled();
      expect(mocks.logAuditEvent).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("scheduled runs attach to the first admin when no actor is given", async () => {
    mockFetchWith([rawOffice()]);
    mocks.officeFindMany.mockResolvedValue([]);
    const { runOfficesSyncScheduled } = await import("@/lib/planner/offices-sync");
    try {
      const summary = await runOfficesSyncScheduled();
      expect(summary.status).toBe("applied");
      expect(mocks.logAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({ actorId: "admin-1", details: expect.objectContaining({ source: "cron" }) }),
      );
    } finally {
      restore();
    }
  });

  it("scheduled run throws on a guardrail abort so the cron records officesSyncError", async () => {
    mockFetchWith([]);
    mocks.officeFindMany.mockResolvedValue([existing()]);
    const { runOfficesSyncScheduled } = await import("@/lib/planner/offices-sync");
    try {
      await expect(runOfficesSyncScheduled()).rejects.toThrow(/no usable offices/);
    } finally {
      restore();
    }
  });
});

describe("last run status (read back from the audit log)", () => {
  it("parses the latest offices_sync audit row", async () => {
    mocks.auditFindFirst.mockResolvedValue({
      createdAt: new Date("2026-12-09T10:00:00Z"),
      actor: { email: "admin@example.com" },
      details: JSON.stringify({
        status: "applied",
        source: "admin",
        message: "Synced: 1 new",
        counts: { create: 1, update: 0, adopt: 0, deactivate: 0, reactivate: 0, unchanged: 2, skipped: 0 },
        needsCity: 1,
      }),
    });
    const status = await getOfficesSyncStatus({ OFFICE_PRESENCE_EXPORT_SECRET: "x" });
    expect(status.configured).toBe(true);
    expect(status.lastRun).toMatchObject({
      at: "2026-12-09T10:00:00.000Z",
      status: "applied",
      source: "admin",
      needsCity: 1,
      actorEmail: "admin@example.com",
    });
    expect(mocks.auditFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { action: "offices_sync" }, orderBy: { createdAt: "desc" } }),
    );
  });

  it("returns null when nothing was recorded, and reports not configured", async () => {
    mocks.auditFindFirst.mockResolvedValue(null);
    expect(await getOfficesSyncStatus({})).toEqual({ configured: false, lastRun: null });
  });

  it("tolerates bad details JSON", () => {
    const run = toLastRun({ createdAt: new Date("2026-12-09T10:00:00Z"), details: "{not json" });
    expect(run).toMatchObject({ status: "unknown", source: "unknown", counts: null, needsCity: 0 });
  });
});
