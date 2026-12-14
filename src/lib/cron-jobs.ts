import { getAppConfig } from "./app-config";
import { logAuditEvent } from "./audit-log";
import { prisma } from "./db";
import { purgeOldHeartbeats } from "./heartbeat-retention";
import { purgeOldRateLimitEvents } from "./auth-rate-limit";
import { dispatchPendingAlerts } from "./power-automate-notify";

export const CRON_JOBS = [
  {
    name: "agent-alerts",
    label: "Agent alerts",
    path: "/api/cron/agent-alerts",
    schedule: "0 10 * * *",
    scheduleUtc: "Daily at 10:00 UTC",
    scheduleIst: "Daily at 15:30 IST",
    purpose:
      "Teams backup for hours_started and hours_met only. Primary delivery is from agent heartbeats. Vercel Hobby allows one run per day. Schedule-based reminders are not evaluated on this cron. Also syncs offices from Office Presence first, then sends the planner evening digest for the next working day, after the alerts run.",
    expectedIntervalMs: 24 * 60 * 60 * 1000,
    healthyWithinMs: 2 * 24 * 60 * 60 * 1000,
  },
  {
    name: "purge-heartbeats",
    label: "Purge heartbeats",
    path: "/api/cron/purge-heartbeats",
    schedule: "15 0 * * *",
    scheduleUtc: "Daily at 00:15 UTC",
    scheduleIst: "Daily at 05:45 IST",
    purpose: "Deletes raw legacy heartbeats and activity ticks older than the configured retention window. Visits and API-hit day totals are kept.",
    expectedIntervalMs: 24 * 60 * 60 * 1000,
    healthyWithinMs: 2 * 24 * 60 * 60 * 1000,
  },
  {
    name: "plan-digest",
    label: "Plan digest",
    path: "/api/cron/plan-digest",
    schedule: "Runs inside agent-alerts",
    scheduleUtc: "Daily at 10:00 UTC (with agent-alerts)",
    scheduleIst: "Daily at 15:30 IST (with agent-alerts)",
    runsWithin: "agent-alerts",
    purpose:
      "Builds the office planner digest for the next working day (Friday covers Monday) and sends it in-app and to Teams for pilot users. It is run automatically by agent-alerts, so this entry only allows a manual run.",
    expectedIntervalMs: 24 * 60 * 60 * 1000,
    healthyWithinMs: 2 * 24 * 60 * 60 * 1000,
  },
  {
    name: "offices-sync",
    label: "Offices sync",
    path: "/api/cron/offices-sync",
    schedule: "Runs inside agent-alerts",
    scheduleUtc: "Daily at 10:00 UTC (with agent-alerts)",
    scheduleIst: "Daily at 15:30 IST (with agent-alerts)",
    runsWithin: "agent-alerts",
    purpose:
      "Pulls office name, position, radius and points per office from Office Presence into Locations and Offices. Runs first inside agent-alerts, before the digest. It never deletes offices. Admins can also use Preview and Sync now on the Locations page.",
    expectedIntervalMs: 24 * 60 * 60 * 1000,
    healthyWithinMs: 2 * 24 * 60 * 60 * 1000,
  },
] as const;

export type CronJobName = (typeof CRON_JOBS)[number]["name"];
export type CronRunSource = "schedule" | "manual";

type CronResult = Record<string, unknown>;

export function isCronJobName(value: string): value is CronJobName {
  return CRON_JOBS.some((job) => job.name === value);
}

async function runJobLogic(jobName: CronJobName): Promise<CronResult> {
  if (jobName === "agent-alerts") {
    const alerts = await dispatchPendingAlerts();
    // Office Presence office sync runs first (before the digest so new points apply). A sync
    // failure must never fail agent-alerts or block the digest. Imported lazily.
    let officesPart: CronResult;
    try {
      const { runOfficesSyncScheduled } = await import("./planner/offices-sync");
      officesPart = { officesSync: await runOfficesSyncScheduled() };
    } catch (error) {
      console.error("[cron] offices sync failed inside agent-alerts", error);
      officesPart = { officesSyncError: errorMessage(error).slice(0, 200) };
    }
    // The planner digest rides on this daily job (Hobby allows only two crons). A digest failure
    // must never fail agent-alerts. Imported lazily so planner code loads only for this step.
    try {
      const { runPlanDigest } = await import("./planner/digest-service");
      const digest = await runPlanDigest();
      return {
        ...alerts,
        ...officesPart,
        planDigest: {
          skipped: digest.skipped ?? false,
          reason: digest.reason,
          recipients: digest.recipients,
          digests: digest.digests,
          inApp: digest.inApp,
          teams: digest.teams,
          errors: digest.errors,
        },
      };
    } catch (error) {
      console.error("[cron] plan digest failed inside agent-alerts", error);
      return { ...alerts, ...officesPart, planDigestError: errorMessage(error).slice(0, 200) };
    }
  }

  if (jobName === "purge-heartbeats") {
    const config = await getAppConfig();
    const result = await purgeOldHeartbeats(config.heartbeatRetentionDays);
    const rateLimitPurged = await purgeOldRateLimitEvents();
    const breakglass = await prisma.user.findFirst({ where: { role: "admin" } });
    if (breakglass && result.deleted > 0) {
      await logAuditEvent({
        actorId: breakglass.id,
        action: "heartbeat_purge",
        details: {
          deleted: result.deleted,
          activityTicksDeleted: result.activityTicksDeleted,
          retentionDays: config.heartbeatRetentionDays,
        },
      });
    }
    return { ok: true, ...result, rateLimitPurged };
  }

  if (jobName === "plan-digest") {
    // Imported lazily so the planner stack loads only when this job runs.
    const { runPlanDigest } = await import("./planner/digest-service");
    return runPlanDigest();
  }

  if (jobName === "offices-sync") {
    // Imported lazily so the planner stack loads only when this job runs.
    const { runOfficesSyncScheduled } = await import("./planner/offices-sync");
    return runOfficesSyncScheduled();
  }

  throw new Error(`Unknown cron job: ${jobName}`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function summarizeResult(result: CronResult): string {
  const entries = Object.entries(result).filter(([key]) => key !== "ok");
  if (entries.length === 0) return "Completed";
  return entries
    .map(([key, value]) => `${key}: ${typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)}`)
    .join(", ")
    .slice(0, 500);
}

async function saveRun(data: {
  jobName: CronJobName;
  source: CronRunSource;
  status: "ok" | "error";
  startedAt: Date;
  finishedAt: Date;
  resultSummary?: string;
  error?: string;
}) {
  try {
    await prisma.cronJobRun.create({
      data: {
        ...data,
        durationMs: data.finishedAt.getTime() - data.startedAt.getTime(),
      },
    });
  } catch (error) {
    console.error("[cron] Failed to save run status", error);
  }
}

/** True when DISABLE_CRON_JOBS is "true" (trimmed, case-insensitive). Used on dev. */
export function isCronJobsDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.DISABLE_CRON_JOBS?.trim().toLowerCase() === "true";
}

export const CRON_DISABLED_RESULT = {
  ok: true,
  skipped: true,
  reason: "disabled on this environment",
} as const;

export async function runCronJob(jobName: CronJobName, source: CronRunSource) {
  // Single choke point for schedule and manual runs. Skip without writing a CronJobRun row.
  if (isCronJobsDisabled()) {
    return { ...CRON_DISABLED_RESULT } as CronResult;
  }
  const startedAt = new Date();
  try {
    const result = await runJobLogic(jobName);
    if (result.ok === false) {
      throw new Error(typeof result.error === "string" ? result.error : "Job returned an error");
    }
    const finishedAt = new Date();
    await saveRun({
      jobName,
      source,
      status: "ok",
      startedAt,
      finishedAt,
      resultSummary: summarizeResult(result),
    });
    return result;
  } catch (error) {
    const finishedAt = new Date();
    const message = errorMessage(error).slice(0, 500);
    await saveRun({
      jobName,
      source,
      status: "error",
      startedAt,
      finishedAt,
      error: message,
    });
    throw error;
  }
}

export function cronHealth(
  lastRun: { status: string; finishedAt: Date } | null,
  expectedIntervalMs: number,
  now = new Date(),
  healthyWithinMs = expectedIntervalMs * 2,
): "working" | "never" | "overdue" | "failed" {
  if (!lastRun) return "never";
  if (lastRun.status !== "ok") return "failed";
  return now.getTime() - lastRun.finishedAt.getTime() <= healthyWithinMs
    ? "working"
    : "overdue";
}

export async function listCronJobs(now = new Date()) {
  return Promise.all(
    // Jobs that only run inside another job (plan-digest, offices-sync) are not listed on the
    // admin page. They still run as part of agent-alerts, and offices can be synced from the
    // Locations page.
    CRON_JOBS.filter((job) => !("runsWithin" in job)).map(async (job) => {
      const lastRun = await prisma.cronJobRun.findFirst({
        where: { jobName: job.name },
        orderBy: { startedAt: "desc" },
      });
      return {
        ...job,
        health: cronHealth(lastRun, job.expectedIntervalMs, now, job.healthyWithinMs),
        lastRun: lastRun
          ? {
              source: lastRun.source,
              status: lastRun.status,
              startedAt: lastRun.startedAt.toISOString(),
              finishedAt: lastRun.finishedAt.toISOString(),
              durationMs: lastRun.durationMs,
              resultSummary: lastRun.resultSummary,
              error: lastRun.error,
            }
          : null,
      };
    }),
  );
}
