import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isPlannerEnabled,
  PLANNER_ENABLED_ENV,
  requirePlannerEnabled,
} from "@/lib/planner/feature-flags";

describe("planner feature flag", () => {
  const original = process.env[PLANNER_ENABLED_ENV];

  beforeEach(() => {
    delete process.env[PLANNER_ENABLED_ENV];
  });

  afterEach(() => {
    if (original === undefined) delete process.env[PLANNER_ENABLED_ENV];
    else process.env[PLANNER_ENABLED_ENV] = original;
  });

  it("uses the PLANNER_ENABLED variable", () => {
    expect(PLANNER_ENABLED_ENV).toBe("PLANNER_ENABLED");
  });

  it("is off when the variable is not set", () => {
    expect(isPlannerEnabled()).toBe(false);
  });

  it.each(["true", "TRUE", "True", "  true  ", "\ttrue\n"])("is on for %j", (value) => {
    process.env[PLANNER_ENABLED_ENV] = value;
    expect(isPlannerEnabled()).toBe(true);
  });

  it.each(["", "false", "1", "yes", "on", "truthy", "tru"])("is off for %j", (value) => {
    process.env[PLANNER_ENABLED_ENV] = value;
    expect(isPlannerEnabled()).toBe(false);
  });

  it("requirePlannerEnabled returns a 404 Not found response when off", async () => {
    const response = requirePlannerEnabled();
    expect(response).not.toBeNull();
    expect(response!.status).toBe(404);
    expect(await response!.json()).toEqual({ error: "Not found" });
  });

  it("requirePlannerEnabled returns null when on", () => {
    process.env[PLANNER_ENABLED_ENV] = "true";
    expect(requirePlannerEnabled()).toBeNull();
  });
});
