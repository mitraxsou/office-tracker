import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cronJobRunCreate: vi.fn(),
  dispatchPendingAlerts: vi.fn(),
  getAppConfig: vi.fn(),
  purgeOldHeartbeats: vi.fn(),
  purgeOldRateLimitEvents: vi.fn(),
  runPlanDigest: vi.fn(),
}));

vi.mock("@/lib/planner/digest-service", () => ({ runPlanDigest: mocks.runPlanDigest }));
vi.mock("@/lib/db", () => ({
  prisma: {
    cronJobRun: { create: mocks.cronJobRunCreate },
    user: { findFirst: vi.fn() },
  },
}));
vi.mock("@/lib/app-config", () => ({ getAppConfig: mocks.getAppConfig }));
vi.mock("@/lib/audit-log", () => ({ logAuditEvent: vi.fn() }));
vi.mock("@/lib/heartbeat-retention", () => ({
  purgeOldHeartbeats: mocks.purgeOldHeartbeats,
}));
vi.mock("@/lib/auth-rate-limit", () => ({
  purgeOldRateLimitEvents: mocks.purgeOldRateLimitEvents,
}));
vi.mock("@/lib/power-automate-notify", () => ({
  dispatchPendingAlerts: mocks.dispatchPendingAlerts,
}));

import { isCronJobsDisabled, runCronJob } from "@/lib/cron-jobs";

describe("isCronJobsDisabled", () => {
  it("is true only for 'true' (trimmed, case-insensitive)", () => {
    expect(isCronJobsDisabled({ DISABLE_CRON_JOBS: "true" })).toBe(true);
    expect(isCronJobsDisabled({ DISABLE_CRON_JOBS: " TRUE " })).toBe(true);
    expect(isCronJobsDisabled({ DISABLE_CRON_JOBS: "True" })).toBe(true);
    expect(isCronJobsDisabled({ DISABLE_CRON_JOBS: "false" })).toBe(false);
    expect(isCronJobsDisabled({ DISABLE_CRON_JOBS: "1" })).toBe(false);
    expect(isCronJobsDisabled({ DISABLE_CRON_JOBS: "" })).toBe(false);
    expect(isCronJobsDisabled({})).toBe(false);
  });
});

describe("runCronJob with DISABLE_CRON_JOBS", () => {
  const original = process.env.DISABLE_CRON_JOBS;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (original === undefined) delete process.env.DISABLE_CRON_JOBS;
    else process.env.DISABLE_CRON_JOBS = original;
  });

  it("skips without running the job or writing a CronJobRun row", async () => {
    process.env.DISABLE_CRON_JOBS = "true";

    for (const source of ["schedule", "manual"] as const) {
      const result = await runCronJob("agent-alerts", source);
      expect(result).toEqual({
        ok: true,
        skipped: true,
        reason: "disabled on this environment",
      });
    }
    const purge = await runCronJob("purge-heartbeats", "manual");
    expect(purge.skipped).toBe(true);

    expect(mocks.dispatchPendingAlerts).not.toHaveBeenCalled();
    expect(mocks.purgeOldHeartbeats).not.toHaveBeenCalled();
    expect(mocks.cronJobRunCreate).not.toHaveBeenCalled();
  });

  it("runs the job and records a run when the flag is unset", async () => {
    delete process.env.DISABLE_CRON_JOBS;
    mocks.dispatchPendingAlerts.mockResolvedValue({ ok: true, sent: 0 });
    mocks.cronJobRunCreate.mockResolvedValue({});
    mocks.runPlanDigest.mockResolvedValue({
      ok: true,
      recipients: 3,
      digests: 2,
      inApp: 2,
      teams: 1,
      skippedWeekend: 0,
      skippedOptOut: 0,
      skippedPilot: 1,
      errors: 0,
    });

    const result = await runCronJob("agent-alerts", "manual");

    expect(result).toEqual({
      ok: true,
      sent: 0,
      planDigest: {
        skipped: false,
        reason: undefined,
        recipients: 3,
        digests: 2,
        inApp: 2,
        teams: 1,
        errors: 0,
      },
    });
    expect(mocks.dispatchPendingAlerts).toHaveBeenCalledTimes(1);
    expect(mocks.runPlanDigest).toHaveBeenCalledTimes(1);
    expect(mocks.cronJobRunCreate).toHaveBeenCalledTimes(1);
  });

  it("does not fail agent-alerts when the plan digest throws", async () => {
    delete process.env.DISABLE_CRON_JOBS;
    mocks.dispatchPendingAlerts.mockResolvedValue({ ok: true, sent: 1 });
    mocks.cronJobRunCreate.mockResolvedValue({});
    mocks.runPlanDigest.mockRejectedValue(new Error("x".repeat(300)));

    const result = await runCronJob("agent-alerts", "schedule");

    expect(result.ok).toBe(true);
    expect(result.sent).toBe(1);
    expect(result.planDigest).toBeUndefined();
    expect(result.planDigestError).toBe("x".repeat(200));
    expect(mocks.cronJobRunCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "ok" }) }),
    );
  });

  it("skips the plan digest when cron jobs are disabled", async () => {
    process.env.DISABLE_CRON_JOBS = "true";
    await runCronJob("agent-alerts", "schedule");
    expect(mocks.runPlanDigest).not.toHaveBeenCalled();
  });
});
