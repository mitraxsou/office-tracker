import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cronJobRunCreate: vi.fn(),
  dispatchPendingAlerts: vi.fn(),
  getAppConfig: vi.fn(),
  purgeOldHeartbeats: vi.fn(),
  purgeOldRateLimitEvents: vi.fn(),
  runPlanDigest: vi.fn(),
  runOfficesSyncScheduled: vi.fn(),
}));

vi.mock("@/lib/planner/digest-service", () => ({ runPlanDigest: mocks.runPlanDigest }));
vi.mock("@/lib/planner/offices-sync", () => ({
  runOfficesSyncScheduled: mocks.runOfficesSyncScheduled,
}));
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
    mocks.runOfficesSyncScheduled.mockResolvedValue({ status: "not_configured" });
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
      officesSync: { status: "not_configured" },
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

  it("skips the offices sync when cron jobs are disabled, for schedule and manual runs", async () => {
    process.env.DISABLE_CRON_JOBS = "true";
    await runCronJob("agent-alerts", "schedule");
    await runCronJob("agent-alerts", "manual");
    await runCronJob("offices-sync", "manual");
    expect(mocks.runOfficesSyncScheduled).not.toHaveBeenCalled();
  });

  it("runs the offices sync first inside agent-alerts, before the digest", async () => {
    delete process.env.DISABLE_CRON_JOBS;
    const order: string[] = [];
    mocks.dispatchPendingAlerts.mockImplementation(async () => {
      order.push("alerts");
      return { ok: true, sent: 0 };
    });
    mocks.runOfficesSyncScheduled.mockImplementation(async () => {
      order.push("officesSync");
      return { status: "applied", counts: { create: 1 } };
    });
    mocks.runPlanDigest.mockImplementation(async () => {
      order.push("digest");
      return { ok: true, recipients: 0, digests: 0, inApp: 0, teams: 0, errors: 0 };
    });
    mocks.cronJobRunCreate.mockResolvedValue({});

    const result = await runCronJob("agent-alerts", "schedule");

    expect(order).toEqual(["alerts", "officesSync", "digest"]);
    expect(result.officesSync).toEqual({ status: "applied", counts: { create: 1 } });
    expect(result.officesSyncError).toBeUndefined();
  });

  it("does not fail agent-alerts or block the digest when the offices sync throws", async () => {
    delete process.env.DISABLE_CRON_JOBS;
    mocks.dispatchPendingAlerts.mockResolvedValue({ ok: true, sent: 1 });
    mocks.cronJobRunCreate.mockResolvedValue({});
    mocks.runOfficesSyncScheduled.mockRejectedValue(new Error("y".repeat(300)));
    mocks.runPlanDigest.mockResolvedValue({
      ok: true,
      recipients: 1,
      digests: 1,
      inApp: 1,
      teams: 0,
      errors: 0,
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await runCronJob("agent-alerts", "schedule");
    spy.mockRestore();

    expect(result.ok).toBe(true);
    expect(result.officesSync).toBeUndefined();
    expect(result.officesSyncError).toBe("y".repeat(200));
    expect(result.planDigest).toBeDefined();
    expect(mocks.runPlanDigest).toHaveBeenCalledTimes(1);
    expect(mocks.cronJobRunCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "ok" }) }),
    );
  });

  it("keeps officesSyncError when the digest also fails", async () => {
    delete process.env.DISABLE_CRON_JOBS;
    mocks.dispatchPendingAlerts.mockResolvedValue({ ok: true, sent: 0 });
    mocks.cronJobRunCreate.mockResolvedValue({});
    mocks.runOfficesSyncScheduled.mockRejectedValue(new Error("sync down"));
    mocks.runPlanDigest.mockRejectedValue(new Error("digest down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await runCronJob("agent-alerts", "schedule");
    spy.mockRestore();

    expect(result.officesSyncError).toBe("sync down");
    expect(result.planDigestError).toBe("digest down");
  });

  it("the standalone offices-sync entry runs the sync when enabled", async () => {
    delete process.env.DISABLE_CRON_JOBS;
    mocks.cronJobRunCreate.mockResolvedValue({});
    mocks.runOfficesSyncScheduled.mockResolvedValue({ status: "applied" });
    const result = await runCronJob("offices-sync", "manual");
    expect(result).toEqual({ status: "applied" });
    expect(mocks.runOfficesSyncScheduled).toHaveBeenCalledTimes(1);
  });
});
