import { describe, expect, it } from "vitest";
import {
  buildApproveRequestBody,
  buildOfficeRequestInboxItem,
  buildPlannerSettingsPatch,
  buildRejectRequestBody,
  describeOfficeCounts,
  groupOfficesByLocation,
  parsePointsInput,
  sortLocationsForAdmin,
} from "../src/lib/planner/admin-ui-helpers";
import { totalAdminInboxCount } from "../src/lib/admin-inbox";

describe("parsePointsInput", () => {
  it("accepts whole numbers from 1 to 8", () => {
    expect(parsePointsInput("1")).toEqual({ ok: true, value: 1 });
    expect(parsePointsInput(" 4 ")).toEqual({ ok: true, value: 4 });
    expect(parsePointsInput("8")).toEqual({ ok: true, value: 8 });
  });

  it("rejects empty, zero, nine, decimals, negatives and text", () => {
    for (const text of ["", "0", "9", "2.5", "-1", "abc", "1e1"]) {
      expect(parsePointsInput(text).ok).toBe(false);
    }
  });
});

describe("location grouping and display", () => {
  it("groups offices under their location and keeps locations without offices", () => {
    const grouped = groupOfficesByLocation(
      [{ id: "l1" }, { id: "l2" }],
      [
        { id: "o1", locationId: "l1" },
        { id: "o2", locationId: "l1" },
        { id: "o3", locationId: "missing" },
      ],
    );
    expect(grouped).toHaveLength(2);
    expect(grouped[0].offices.map((o) => o.id)).toEqual(["o1", "o2"]);
    expect(grouped[1].offices).toEqual([]);
  });

  it("sorts active locations first, then by name, without mutating the input", () => {
    const input = [
      { name: "Pune", active: false },
      { name: "Kolkata", active: true },
      { name: "Bangalore", active: true },
    ];
    const sorted = sortLocationsForAdmin(input);
    expect(sorted.map((l) => l.name)).toEqual(["Bangalore", "Kolkata", "Pune"]);
    expect(input[0].name).toBe("Pune");
  });

  it("describes office counts", () => {
    expect(describeOfficeCounts([])).toBe("0 active of 0 offices");
    expect(describeOfficeCounts([{ active: true }])).toBe("1 active of 1 office");
    expect(describeOfficeCounts([{ active: true }, { active: false }])).toBe("1 active of 2 offices");
  });
});

describe("buildApproveRequestBody", () => {
  const base = {
    mode: "existing" as const,
    locationId: "loc1",
    newLocationName: "",
    newLocationPoints: "1",
    officeName: "",
    adminNote: "",
  };

  it("sends only locationId for an existing location", () => {
    expect(buildApproveRequestBody(base)).toEqual({
      ok: true,
      value: { action: "approve", locationId: "loc1" },
    });
  });

  it("requires a location in existing mode", () => {
    expect(buildApproveRequestBody({ ...base, locationId: " " }).ok).toBe(false);
  });

  it("sends newLocation, never locationId, in new mode", () => {
    const result = buildApproveRequestBody({
      ...base,
      mode: "new",
      locationId: "loc1",
      newLocationName: "  Pune  ",
      newLocationPoints: "4",
      officeName: " Pune Hinjewadi ",
      adminNote: " Approved ",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        action: "approve",
        newLocation: { name: "Pune", pointsPerDay: 4 },
        officeName: "Pune Hinjewadi",
        adminNote: "Approved",
      },
    });
  });

  it("rejects a new location with bad points or a blank name", () => {
    expect(
      buildApproveRequestBody({ ...base, mode: "new", newLocationName: "Pune", newLocationPoints: "9" }).ok,
    ).toBe(false);
    expect(
      buildApproveRequestBody({ ...base, mode: "new", newLocationName: " ", newLocationPoints: "2" }).ok,
    ).toBe(false);
  });

  it("rejects an admin note that is too long", () => {
    expect(buildApproveRequestBody({ ...base, adminNote: "x".repeat(301) }).ok).toBe(false);
  });
});

describe("buildRejectRequestBody", () => {
  it("omits an empty note", () => {
    expect(buildRejectRequestBody("  ")).toEqual({ ok: true, value: { action: "reject" } });
  });

  it("keeps a trimmed note", () => {
    expect(buildRejectRequestBody(" Duplicate ")).toEqual({
      ok: true,
      value: { action: "reject", adminNote: "Duplicate" },
    });
  });
});

describe("buildPlannerSettingsPatch", () => {
  it("accepts a valid target, empty month and release flag", () => {
    expect(
      buildPlannerSettingsPatch({
        monthlyPointsTarget: 8,
        pointsStartMonthKey: "",
        plannerReleasedToAll: false,
      }),
    ).toEqual({
      ok: true,
      value: { monthlyPointsTarget: 8, pointsStartMonthKey: "", plannerReleasedToAll: false },
    });
  });

  it("accepts a YYYY-MM start month", () => {
    const result = buildPlannerSettingsPatch({
      monthlyPointsTarget: 31,
      pointsStartMonthKey: "2026-10",
      plannerReleasedToAll: true,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects targets outside 1 to 31 and non-integers", () => {
    for (const target of [0, 32, 2.5, Number.NaN]) {
      expect(
        buildPlannerSettingsPatch({
          monthlyPointsTarget: target,
          pointsStartMonthKey: "",
          plannerReleasedToAll: false,
        }).ok,
      ).toBe(false);
    }
  });

  it("rejects malformed months", () => {
    for (const month of ["2026-13", "2026-00", "26-10", "2026/10", "October"]) {
      expect(
        buildPlannerSettingsPatch({
          monthlyPointsTarget: 8,
          pointsStartMonthKey: month,
          plannerReleasedToAll: false,
        }).ok,
      ).toBe(false);
    }
  });
});

describe("buildOfficeRequestInboxItem", () => {
  it("builds an inbox item that links to the Locations page", () => {
    const item = buildOfficeRequestInboxItem({
      id: "req1",
      createdAt: new Date("2026-12-01T05:00:00.000Z"),
      name: "Pune Hinjewadi",
      locationName: "Pune",
      user: { id: "u1", email: "a@pwc.com", name: "A" },
    });
    expect(item).toEqual({
      id: "req1",
      kind: "office_request",
      label: "Office request",
      summary: "Pune Hinjewadi (Pune)",
      userId: "u1",
      userName: "A",
      userEmail: "a@pwc.com",
      createdAt: "2026-12-01T05:00:00.000Z",
      href: "/admin/locations",
    });
  });
});

describe("admin inbox total with office requests", () => {
  const legacy = {
    visit_correction: 1,
    manual_visit: 1,
    timezone_change: 1,
    profile_change: 1,
    compliance_exemption: 1,
    device_removal: 1,
    agent_token_regenerate: 1,
    admin_contact: 1,
    prior_compliance: 1,
    account_access: 1,
  };

  it("adds open office requests to the total", () => {
    expect(totalAdminInboxCount({ ...legacy, office_request: 3 })).toBe(13);
  });

  it("treats a missing office_request count as zero", () => {
    expect(totalAdminInboxCount(legacy)).toBe(10);
  });
});
