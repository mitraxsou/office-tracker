import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  requireAdmin: vi.fn(),
  listPlanEntriesForMonth: vi.fn(),
  replaceDayPlan: vi.fn(),
  deletePlanEntries: vi.fn(),
  updatePlannerPrefs: vi.fn(),
  searchActiveUsers: vi.fn(),
  officeRequests: vi.fn(),
  approveOfficeRequest: vi.fn(),
  rejectOfficeRequest: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/admin", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/planner/plan-service", () => ({
  listPlanEntriesForMonth: mocks.listPlanEntriesForMonth,
  replaceDayPlan: mocks.replaceDayPlan,
  deletePlanEntries: mocks.deletePlanEntries,
  editableMonthKeysForUser: () => ["2026-12", "2027-01"],
}));
vi.mock("@/lib/planner/prefs-service", () => ({
  getOrCreatePlannerPrefs: vi.fn(),
  updatePlannerPrefs: mocks.updatePlannerPrefs,
}));
vi.mock("@/lib/planner/subscription-service", () => ({
  MIN_COLLEAGUE_QUERY_LENGTH: 2,
  searchActiveUsers: mocks.searchActiveUsers,
}));
vi.mock("@/lib/planner/office-service", () => ({
  listOfficeRequests: mocks.officeRequests,
  approveOfficeRequest: mocks.approveOfficeRequest,
  rejectOfficeRequest: mocks.rejectOfficeRequest,
}));

import {
  maskEmail,
  parseMonthParam,
  parseWeekdayParam,
  readEntriesArray,
  readJsonObject,
  requirePlannerUser,
} from "@/lib/planner/api-helpers";
import {
  parseOfficeRequestDecision,
  parseOfficeRequestStatus,
} from "@/lib/planner/admin-api-helpers";
import * as plansRoute from "@/app/api/planner/plans/route";
import * as prefsRoute from "@/app/api/planner/prefs/route";
import * as colleaguesRoute from "@/app/api/planner/colleagues/route";
import * as officeRequestsAdminRoute from "@/app/api/admin/office-requests/route";
import * as officeRequestDecisionRoute from "@/app/api/admin/office-requests/[id]/route";

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("planner API glue", () => {
  const original = process.env.PLANNER_ENABLED;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PLANNER_ENABLED = "true";
    mocks.getCurrentUser.mockResolvedValue({ id: "u1", timezone: "Asia/Kolkata" });
  });

  afterEach(() => {
    if (original === undefined) delete process.env.PLANNER_ENABLED;
    else process.env.PLANNER_ENABLED = original;
  });

  describe("requirePlannerUser", () => {
    it("answers 404 without looking at the session when the flag is off", async () => {
      process.env.PLANNER_ENABLED = "false";
      const result = await requirePlannerUser();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.response.status).toBe(404);
        expect(await result.response.json()).toEqual({ error: "Not found" });
      }
      expect(mocks.getCurrentUser).not.toHaveBeenCalled();
    });

    it("answers 401 when signed out", async () => {
      mocks.getCurrentUser.mockResolvedValue(null);
      const result = await requirePlannerUser();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.response.status).toBe(401);
    });

    it("returns the user and a timezone", async () => {
      const result = await requirePlannerUser();
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.user.id).toBe("u1");
        expect(result.timezone).toBe("Asia/Kolkata");
      }
    });

    it("falls back to the default timezone when the user has none", async () => {
      mocks.getCurrentUser.mockResolvedValue({ id: "u1", timezone: "" });
      const result = await requirePlannerUser();
      expect(result.ok && result.timezone).toBe("Asia/Kolkata");
    });
  });

  describe("readJsonObject", () => {
    it("accepts an object", async () => {
      const result = await readJsonObject(jsonRequest("http://x/y", "POST", { a: 1 }));
      expect(result).toEqual({ ok: true, body: { a: 1 } });
    });

    it.each([["not json"], ["[1,2]"], ['"text"'], ["null"]])("rejects %s with 400", async (raw) => {
      const result = await readJsonObject(jsonRequest("http://x/y", "POST", raw));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.response.status).toBe(400);
    });
  });

  describe("query and body parsers", () => {
    it("parseMonthParam defaults, accepts and rejects", () => {
      expect(parseMonthParam(null, "2026-12")).toEqual({ ok: true, month: "2026-12" });
      expect(parseMonthParam("", "2026-12")).toEqual({ ok: true, month: "2026-12" });
      expect(parseMonthParam("2027-01", "2026-12")).toEqual({ ok: true, month: "2027-01" });
      expect(parseMonthParam("2027-13", "2026-12").ok).toBe(false);
      expect(parseMonthParam("12-2026", "2026-12").ok).toBe(false);
    });

    it("parseWeekdayParam handles missing, valid and invalid values", () => {
      expect(parseWeekdayParam(null)).toEqual({ ok: true, weekday: null });
      expect(parseWeekdayParam("0")).toEqual({ ok: true, weekday: 0 });
      expect(parseWeekdayParam("6")).toEqual({ ok: true, weekday: 6 });
      expect(parseWeekdayParam("7").ok).toBe(false);
      expect(parseWeekdayParam("-1").ok).toBe(false);
      expect(parseWeekdayParam("abc").ok).toBe(false);
    });

    it("readEntriesArray needs a list of objects, at most 10", () => {
      expect(readEntriesArray({ entries: [{ officeId: "o1" }] }).ok).toBe(true);
      expect(readEntriesArray({ entries: [] }).ok).toBe(true);
      expect(readEntriesArray({}).ok).toBe(false);
      expect(readEntriesArray({ entries: "x" }).ok).toBe(false);
      expect(readEntriesArray({ entries: [1] }).ok).toBe(false);
      expect(readEntriesArray({ entries: Array.from({ length: 11 }, () => ({})) }).ok).toBe(false);
    });

    it("maskEmail hides most of the local part", () => {
      expect(maskEmail("soumitra.m@pwc.com")).toBe("so***@pwc.com");
      expect(maskEmail("a@pwc.com")).toBe("a***@pwc.com");
      expect(maskEmail("nonsense")).toBe("***");
    });
  });

  describe("plans route", () => {
    it("GET is 404 when the planner is off", async () => {
      process.env.PLANNER_ENABLED = "";
      const response = await plansRoute.GET(new Request("http://x/api/planner/plans"));
      expect(response.status).toBe(404);
      expect(mocks.listPlanEntriesForMonth).not.toHaveBeenCalled();
    });

    it("GET returns 400 for a bad month without calling the service", async () => {
      const response = await plansRoute.GET(
        new Request("http://x/api/planner/plans?month=2026-99"),
      );
      expect(response.status).toBe(400);
      expect(mocks.listPlanEntriesForMonth).not.toHaveBeenCalled();
    });

    it("GET lists the requested month", async () => {
      mocks.listPlanEntriesForMonth.mockResolvedValue({ ok: true, entries: [{ id: "e1" }] });
      const response = await plansRoute.GET(
        new Request("http://x/api/planner/plans?month=2027-01"),
      );
      expect(response.status).toBe(200);
      expect(mocks.listPlanEntriesForMonth).toHaveBeenCalledWith("u1", "2027-01");
      const json = await response.json();
      expect(json.entries).toEqual([{ id: "e1" }]);
      expect(json.editableMonths).toEqual(["2026-12", "2027-01"]);
    });

    it("PUT returns 400 for a bad day or bad entries", async () => {
      const badDay = await plansRoute.PUT(
        jsonRequest("http://x/p", "PUT", { dayKey: "2026-02-31", entries: [] }),
      );
      expect(badDay.status).toBe(400);
      const badEntries = await plansRoute.PUT(
        jsonRequest("http://x/p", "PUT", { dayKey: "2026-12-10", entries: "x" }),
      );
      expect(badEntries.status).toBe(400);
      expect(mocks.replaceDayPlan).not.toHaveBeenCalled();
    });

    it("PUT passes the user timezone to the service and relays its failure status", async () => {
      mocks.replaceDayPlan.mockResolvedValue({ ok: false, error: "Past days cannot be edited", status: 400 });
      const response = await plansRoute.PUT(
        jsonRequest("http://x/p", "PUT", {
          dayKey: "2026-12-01",
          entries: [{ officeId: "o1" }],
        }),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Past days cannot be edited" });
      expect(mocks.replaceDayPlan).toHaveBeenCalledWith(
        expect.objectContaining({ userId: "u1", timezone: "Asia/Kolkata", dayKey: "2026-12-01" }),
      );
    });

    it("DELETE needs a valid dayKey", async () => {
      const response = await plansRoute.DELETE(new Request("http://x/p?dayKey=nope"));
      expect(response.status).toBe(400);
      expect(mocks.deletePlanEntries).not.toHaveBeenCalled();
    });

    it("mutations need a session", async () => {
      mocks.getCurrentUser.mockResolvedValue(null);
      const response = await plansRoute.PUT(
        jsonRequest("http://x/p", "PUT", { dayKey: "2026-12-10", entries: [] }),
      );
      expect(response.status).toBe(401);
    });
  });

  describe("prefs route", () => {
    it("PATCH returns removedFollowers from the service", async () => {
      mocks.updatePlannerPrefs.mockResolvedValue({
        ok: true,
        prefs: { allowFollowers: false },
        removedFollowers: 3,
      });
      const response = await prefsRoute.PATCH(
        jsonRequest("http://x/prefs", "PATCH", { allowFollowers: false }),
      );
      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.removedFollowers).toBe(3);
      expect(mocks.updatePlannerPrefs).toHaveBeenCalledWith("u1", { allowFollowers: false });
    });

    it("PATCH relays a validation failure as 400", async () => {
      mocks.updatePlannerPrefs.mockResolvedValue({
        ok: false,
        error: "shareMyPlans must be true or false",
        status: 400,
      });
      const response = await prefsRoute.PATCH(
        jsonRequest("http://x/prefs", "PATCH", { shareMyPlans: "yes" }),
      );
      expect(response.status).toBe(400);
    });
  });

  describe("colleagues route", () => {
    it("needs 2 or more characters", async () => {
      const response = await colleaguesRoute.GET(new Request("http://x/c?q=a"));
      expect(response.status).toBe(400);
      expect(mocks.searchActiveUsers).not.toHaveBeenCalled();
    });

    it("shows the full email only for people the viewer follows", async () => {
      mocks.searchActiveUsers.mockResolvedValue([
        { userId: "a", name: "Asha", email: "asha.rao@pwc.com", following: true, canFollow: true },
        { userId: "b", name: "Ben", email: "ben.lee@pwc.com", following: false, canFollow: true },
      ]);
      const response = await colleaguesRoute.GET(new Request("http://x/c?q=as"));
      const json = await response.json();
      expect(json.results[0].email).toBe("asha.rao@pwc.com");
      expect(json.results[1].email).toBe("be***@pwc.com");
      expect(JSON.stringify(json)).not.toContain("ben.lee");
    });
  });

  describe("admin office request parsing", () => {
    it("parses the status filter", () => {
      expect(parseOfficeRequestStatus(null)).toEqual({ ok: true, status: "open" });
      expect(parseOfficeRequestStatus("approved")).toEqual({ ok: true, status: "approved" });
      expect(parseOfficeRequestStatus("all")).toEqual({ ok: true, status: "all" });
      expect(parseOfficeRequestStatus("pending").ok).toBe(false);
    });

    it("approve needs exactly one of locationId or newLocation", () => {
      expect(parseOfficeRequestDecision({ action: "approve" }).ok).toBe(false);
      expect(
        parseOfficeRequestDecision({
          action: "approve",
          locationId: "l1",
          newLocation: { name: "Pune", pointsPerDay: 4 },
        }).ok,
      ).toBe(false);
      expect(parseOfficeRequestDecision({ action: "approve", locationId: "l1" })).toEqual({
        ok: true,
        decision: {
          action: "approve",
          locationId: "l1",
          newLocation: undefined,
          officeName: undefined,
          adminNote: undefined,
        },
      });
      const created = parseOfficeRequestDecision({
        action: "approve",
        newLocation: { name: "Pune", pointsPerDay: 4 },
      });
      expect(created.ok && created.decision.action === "approve" && created.decision.newLocation).toEqual({
        name: "Pune",
        pointsPerDay: 4,
      });
    });

    it("reject only needs an optional note, anything else is an error", () => {
      expect(parseOfficeRequestDecision({ action: "reject", adminNote: "dup" })).toEqual({
        ok: true,
        decision: { action: "reject", adminNote: "dup" },
      });
      expect(parseOfficeRequestDecision({ action: "maybe" }).ok).toBe(false);
      expect(parseOfficeRequestDecision({}).ok).toBe(false);
    });
  });

  describe("admin routes", () => {
    it("are 403 for a non-admin and skip the service", async () => {
      mocks.requireAdmin.mockResolvedValue(null);
      const list = await officeRequestsAdminRoute.GET(new Request("http://x/a"));
      expect(list.status).toBe(403);
      const decide = await officeRequestDecisionRoute.POST(
        jsonRequest("http://x/a", "POST", { action: "reject" }),
        { params: Promise.resolve({ id: "r1" }) },
      );
      expect(decide.status).toBe(403);
      expect(mocks.rejectOfficeRequest).not.toHaveBeenCalled();
    });

    it("do not depend on the planner flag", async () => {
      process.env.PLANNER_ENABLED = "";
      mocks.requireAdmin.mockResolvedValue({ id: "admin1" });
      mocks.officeRequests.mockResolvedValue([]);
      const response = await officeRequestsAdminRoute.GET(new Request("http://x/a?status=all"));
      expect(response.status).toBe(200);
      expect(mocks.officeRequests).toHaveBeenCalledWith("all");
    });

    it("GET office requests returns 400 for an unknown status", async () => {
      mocks.requireAdmin.mockResolvedValue({ id: "admin1" });
      const response = await officeRequestsAdminRoute.GET(new Request("http://x/a?status=zzz"));
      expect(response.status).toBe(400);
    });

    it("approve passes the admin id and relays service failures", async () => {
      mocks.requireAdmin.mockResolvedValue({ id: "admin1" });
      mocks.approveOfficeRequest.mockResolvedValue({
        ok: false,
        error: "Request is already reviewed",
        status: 400,
      });
      const response = await officeRequestDecisionRoute.POST(
        jsonRequest("http://x/a", "POST", { action: "approve", locationId: "l1" }),
        { params: Promise.resolve({ id: "r1" }) },
      );
      expect(response.status).toBe(400);
      expect(mocks.approveOfficeRequest).toHaveBeenCalledWith(
        expect.objectContaining({ adminId: "admin1", requestId: "r1", locationId: "l1" }),
      );
    });
  });
});
