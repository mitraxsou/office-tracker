import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { DEFAULT_MONTHLY_POINTS_TARGET } from "./compliance-points";
import {
  DEFAULT_HOURS_TARGET,
  DEFAULT_MONTHLY_DAYS_TARGET,
  mergeRequiredOfficeSsids,
  officeSsidAllowlistChanged,
  parseDefaultSsidsFromEnv,
} from "./constants";
import {
  DEFAULT_FISCAL_YEAR_END_MONTH,
  DEFAULT_FISCAL_YEAR_START_MONTH,
  normalizeFiscalYearConfig,
} from "./fiscal-year";
import {
  backfillHeartbeatsAndVisitsAfterAllowlistChange,
  hasHeartbeatAllowlistMismatches,
} from "./ssid-backfill";
import { invalidateAgentConfigCache } from "./agent-config-cache";
import {
  DEFAULT_AGENT_FLEET_STABLE_VERSION,
  DEFAULT_AGENT_ROLLOUT_ALLOWLIST,
  DEFAULT_AGENT_ROLLOUT_MODE,
  normalizeAgentRolloutAllowlist,
  normalizeAgentRolloutMode,
  parseAgentRolloutAllowlist,
  type AgentRolloutMode,
} from "./agent-rollout";
import { getAgentVersion } from "./agent-version";

export const DEFAULT_PENDING_TOKEN_TTL_DAYS = 7;
export const DEFAULT_HEARTBEAT_RETENTION_DAYS = 7;
export const DEFAULT_HEARTBEAT_INTERVAL_MINUTES = 5;
export const DEFAULT_AGENT_STALE_MINUTES = 15;
/** Event-mode agents send an hourly health snapshot; allow slightly over one hour. */
export const DEFAULT_EVENT_MODE_STALE_MINUTES = 70;
export const DEFAULT_AGENT_STALE_GRACE_HOURS = 24;
export const DEFAULT_PILOT_START_MONTH_KEY = "2026-09";

/** Stored points target, falling back to the default when missing or out of range. */
export function normalizeMonthlyPointsTarget(value: number | null | undefined): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 31) {
    return value;
  }
  return DEFAULT_MONTHLY_POINTS_TARGET;
}

/** Stored points start month: a valid YYYY-MM, else empty (points off). */
export function normalizePointsStartMonthKey(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!/^\d{4}-\d{2}$/.test(trimmed)) return "";
  const month = Number(trimmed.slice(5, 7));
  return month >= 1 && month <= 12 ? trimmed : "";
}

export function resolveDefaultHeartbeatIntervalMinutes(): number {
  const parsed = Number(process.env.DEFAULT_HEARTBEAT_INTERVAL_MINUTES);
  if (Number.isInteger(parsed) && parsed >= 2 && parsed <= 60) return parsed;
  return DEFAULT_HEARTBEAT_INTERVAL_MINUTES;
}

export function resolvePilotStartMonthKey(stored?: string | null): string {
  const fromEnv = process.env.PILOT_START_MONTH?.trim();
  if (fromEnv && /^\d{4}-\d{2}$/.test(fromEnv)) {
    const month = Number(fromEnv.slice(5, 7));
    if (month >= 1 && month <= 12) return fromEnv;
  }
  if (stored && /^\d{4}-\d{2}$/.test(stored)) {
    const month = Number(stored.slice(5, 7));
    if (month >= 1 && month <= 12) return stored;
  }
  return DEFAULT_PILOT_START_MONTH_KEY;
}

export function logAppConfigSchemaDriftIfNeeded(err: unknown): boolean {
  const isMissingColumn =
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2022" &&
    String(err.message).includes("allowRegistration");

  if (!isMissingColumn) return false;

  console.error(
    "[app-config] Database schema is behind the app (missing AppConfig.allowRegistration).\n" +
      "Fix now - Neon SQL Editor (fastest, no redeploy):\n" +
      '  ALTER TABLE "AppConfig" ADD COLUMN IF NOT EXISTS "allowRegistration" BOOLEAN NOT NULL DEFAULT false;\n' +
      "Or redeploy with RUN_DB_SETUP_ON_DEPLOY=true on Vercel. Startup also auto-adds this column when missing."
  );
  return true;
}

/** Neon rejects every connection (P1010) when the role, password, or project is no longer valid. */
export function logDatabaseAccessDeniedIfNeeded(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  const isAccessDenied =
    message.includes("User was denied access on the database") || message.includes("P1010");

  if (!isAccessDenied) return false;

  console.error(
    "[startup] Postgres refused the connection (access denied for the configured role).\n" +
      "  The app cannot read or write anything until this is fixed, so every page will fail.\n" +
      "  Check Vercel -> Storage -> Postgres (or the Neon dashboard) for a suspended or\n" +
      "  over-quota project, then copy fresh POSTGRES_PRISMA_URL and POSTGRES_URL_NON_POOLING\n" +
      "  values into .env.vercel.local and restart the dev server."
  );
  return true;
}

export type AppConfigData = {
  hoursTarget: number;
  monthlyDaysTarget: number;
  /** Points target for months at or after pointsStartMonthKey. */
  monthlyPointsTarget: number;
  /** YYYY-MM, or empty when points scoring is off. */
  pointsStartMonthKey: string;
  /** True once the planner is released to all users (not only the pilot list). */
  plannerReleasedToAll: boolean;
  officeSsids: string[];
  maxDevicesPerUser: number;
  allowRegistration: boolean;
  allowOtpSelfRegistration: boolean;
  pendingTokenTtlDays: number;
  heartbeatRetentionDays: number;
  heartbeatIntervalMinutes: number;
  agentStaleMinutes: number;
  agentStaleGraceHours: number;
  agentMode: string;
  agentRolloutMode: AgentRolloutMode;
  agentFleetStableVersion: string;
  /** Empty means use repo agent/version.txt as canary. */
  agentCanaryVersion: string;
  agentRolloutAllowlistEmails: string[];
  complianceExemptionRequiresApproval: boolean;
  pilotStartMonthKey: string;
  fiscalYearStartMonth: number;
  fiscalYearEndMonth: number;
};

const CONFIG_ID = "global";
let allowlistReconciliationChecked = false;

async function reconcileHeartbeatsWithAllowlist(parsed: AppConfigData) {
  if (allowlistReconciliationChecked) return;
  allowlistReconciliationChecked = true;

  const mismatched = await hasHeartbeatAllowlistMismatches(
    parsed.officeSsids,
    parsed.heartbeatRetentionDays,
  );
  if (mismatched) {
    await backfillHeartbeatsAndVisitsAfterAllowlistChange(parsed.officeSsids);
  }
}

export async function ensureAppConfig(): Promise<AppConfigData> {
  try {
    let config = await prisma.appConfig.findUnique({ where: { id: CONFIG_ID } });
    if (!config) {
      config = await prisma.appConfig.create({
        data: {
          id: CONFIG_ID,
          hoursTarget: DEFAULT_HOURS_TARGET,
          monthlyDaysTarget: DEFAULT_MONTHLY_DAYS_TARGET,
          officeSsids: JSON.stringify(parseDefaultSsidsFromEnv()),
          maxDevicesPerUser: 10,
          allowRegistration: false,
          allowOtpSelfRegistration: true,
          pendingTokenTtlDays: DEFAULT_PENDING_TOKEN_TTL_DAYS,
          heartbeatRetentionDays: DEFAULT_HEARTBEAT_RETENTION_DAYS,
          heartbeatIntervalMinutes: resolveDefaultHeartbeatIntervalMinutes(),
          agentStaleMinutes: DEFAULT_AGENT_STALE_MINUTES,
          agentStaleGraceHours: DEFAULT_AGENT_STALE_GRACE_HOURS,
          complianceExemptionRequiresApproval: true,
          pilotStartMonthKey: resolvePilotStartMonthKey(),
          fiscalYearStartMonth: DEFAULT_FISCAL_YEAR_START_MONTH,
          fiscalYearEndMonth: DEFAULT_FISCAL_YEAR_END_MONTH,
          agentRolloutMode: DEFAULT_AGENT_ROLLOUT_MODE,
          agentFleetStableVersion: DEFAULT_AGENT_FLEET_STABLE_VERSION,
          agentCanaryVersion: "",
          agentRolloutAllowlist: JSON.stringify([...DEFAULT_AGENT_ROLLOUT_ALLOWLIST]),
        },
      });
    } else {
      const stored = storedOfficeSsids(config.officeSsids);
      const merged = mergeRequiredOfficeSsids(stored);
      if (officeSsidAllowlistChanged(stored, merged)) {
        config = await prisma.appConfig.update({
          where: { id: CONFIG_ID },
          data: { officeSsids: JSON.stringify(merged) },
        });
        invalidateAgentConfigCache();
      }
      await reconcileHeartbeatsWithAllowlist(parseConfig(config));
    }
    return parseConfig(config);
  } catch (err) {
    logAppConfigSchemaDriftIfNeeded(err);
    throw err;
  }
}

export async function getAppConfig(): Promise<AppConfigData> {
  return ensureAppConfig();
}

export async function updateAppConfig(data: Partial<AppConfigData>) {
  await ensureAppConfig();
  const update: Record<string, unknown> = {};
  if (data.hoursTarget !== undefined) update.hoursTarget = data.hoursTarget;
  if (data.monthlyDaysTarget !== undefined) update.monthlyDaysTarget = data.monthlyDaysTarget;
  if (data.monthlyPointsTarget !== undefined) update.monthlyPointsTarget = data.monthlyPointsTarget;
  if (data.pointsStartMonthKey !== undefined) update.pointsStartMonthKey = data.pointsStartMonthKey;
  if (data.plannerReleasedToAll !== undefined) update.plannerReleasedToAll = data.plannerReleasedToAll;
  if (data.officeSsids !== undefined) {
    update.officeSsids = JSON.stringify(mergeRequiredOfficeSsids(data.officeSsids));
  }
  if (data.maxDevicesPerUser !== undefined) update.maxDevicesPerUser = data.maxDevicesPerUser;
  if (data.allowRegistration !== undefined) update.allowRegistration = data.allowRegistration;
  if (data.allowOtpSelfRegistration !== undefined) {
    update.allowOtpSelfRegistration = data.allowOtpSelfRegistration;
  }
  if (data.pendingTokenTtlDays !== undefined) update.pendingTokenTtlDays = data.pendingTokenTtlDays;
  if (data.heartbeatRetentionDays !== undefined) update.heartbeatRetentionDays = data.heartbeatRetentionDays;
  if (data.heartbeatIntervalMinutes !== undefined) {
    update.heartbeatIntervalMinutes = data.heartbeatIntervalMinutes;
  }
  if (data.agentStaleMinutes !== undefined) update.agentStaleMinutes = data.agentStaleMinutes;
  if (data.agentStaleGraceHours !== undefined) update.agentStaleGraceHours = data.agentStaleGraceHours;
  if (data.complianceExemptionRequiresApproval !== undefined) {
    update.complianceExemptionRequiresApproval = data.complianceExemptionRequiresApproval;
  }
  if (data.pilotStartMonthKey !== undefined) update.pilotStartMonthKey = data.pilotStartMonthKey;
  if (data.fiscalYearStartMonth !== undefined) update.fiscalYearStartMonth = data.fiscalYearStartMonth;
  if (data.fiscalYearEndMonth !== undefined) update.fiscalYearEndMonth = data.fiscalYearEndMonth;
  if (data.agentMode !== undefined) update.agentMode = data.agentMode;
  if (data.agentRolloutMode !== undefined) {
    update.agentRolloutMode = normalizeAgentRolloutMode(data.agentRolloutMode);
  }
  if (data.agentFleetStableVersion !== undefined) {
    update.agentFleetStableVersion = data.agentFleetStableVersion.trim();
  }
  if (data.agentCanaryVersion !== undefined) {
    update.agentCanaryVersion = data.agentCanaryVersion.trim();
  }
  if (data.agentRolloutAllowlistEmails !== undefined) {
    update.agentRolloutAllowlist = JSON.stringify(
      normalizeAgentRolloutAllowlist(data.agentRolloutAllowlistEmails),
    );
  }

  const config = await prisma.appConfig.update({
    where: { id: CONFIG_ID },
    data: update,
  });
  invalidateAgentConfigCache();
  return parseConfig(config);
}

/** Promote current canary (deploy-tree version) to fleet-wide (BUG-018 explicit approval). */
export async function promoteAgentCanaryToEveryone(): Promise<AppConfigData> {
  const canary = getAgentVersion().trim();
  return updateAppConfig({
    agentRolloutMode: "everyone",
    agentFleetStableVersion: canary,
    agentCanaryVersion: canary,
  });
}

export async function getUserHoursTarget(user: { hoursTarget: number | null }) {
  const global = await getAppConfig();
  return user.hoursTarget ?? global.hoursTarget;
}

export async function getAgentStaleMs() {
  const config = await getAppConfig();
  return config.agentStaleMinutes * 60 * 1000;
}

/** Stale window for event-mode agents that only send hourly health snapshots. */
export async function getEventModeAgentStaleMs() {
  return DEFAULT_EVENT_MODE_STALE_MINUTES * 60 * 1000;
}

export async function getEffectiveAgentStaleGraceHours(user: {
  agentStaleGraceHours: number | null;
}) {
  const global = await getAppConfig();
  return user.agentStaleGraceHours ?? global.agentStaleGraceHours;
}

export function agentHealthGraceMs(graceHours: number) {
  return graceHours * 60 * 60 * 1000;
}

function storedOfficeSsids(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((ssid): ssid is string => typeof ssid === "string");
    }
  } catch {
    /* ignore */
  }
  return [];
}

function parseConfig(config: {
  hoursTarget: number;
  monthlyDaysTarget?: number;
  monthlyPointsTarget?: number;
  pointsStartMonthKey?: string;
  plannerReleasedToAll?: boolean;
  officeSsids: string;
  maxDevicesPerUser: number;
  allowRegistration: boolean;
  allowOtpSelfRegistration?: boolean;
  pendingTokenTtlDays?: number;
  heartbeatRetentionDays?: number;
  heartbeatIntervalMinutes?: number;
  agentStaleMinutes?: number;
  agentStaleGraceHours?: number;
  agentMode?: string;
  agentRolloutMode?: string;
  agentFleetStableVersion?: string;
  agentCanaryVersion?: string;
  agentRolloutAllowlist?: string;
  complianceExemptionRequiresApproval?: boolean;
  pilotStartMonthKey?: string;
  fiscalYearStartMonth?: number;
  fiscalYearEndMonth?: number;
}): AppConfigData {
  let ssids: string[] = parseDefaultSsidsFromEnv();
  try {
    const parsed = JSON.parse(config.officeSsids);
    if (Array.isArray(parsed)) ssids = mergeRequiredOfficeSsids(parsed.filter((s) => typeof s === "string"));
  } catch {
    /* use default */
  }
  const fiscalYear = normalizeFiscalYearConfig({
    startMonth: config.fiscalYearStartMonth,
    endMonth: config.fiscalYearEndMonth,
  });
  return {
    hoursTarget: config.hoursTarget,
    monthlyDaysTarget: config.monthlyDaysTarget ?? DEFAULT_MONTHLY_DAYS_TARGET,
    monthlyPointsTarget: normalizeMonthlyPointsTarget(config.monthlyPointsTarget),
    pointsStartMonthKey: normalizePointsStartMonthKey(config.pointsStartMonthKey),
    plannerReleasedToAll: config.plannerReleasedToAll ?? false,
    officeSsids: ssids,
    maxDevicesPerUser: config.maxDevicesPerUser,
    allowRegistration: config.allowRegistration,
    allowOtpSelfRegistration: config.allowOtpSelfRegistration ?? true,
    pendingTokenTtlDays: config.pendingTokenTtlDays ?? DEFAULT_PENDING_TOKEN_TTL_DAYS,
    heartbeatRetentionDays: config.heartbeatRetentionDays ?? DEFAULT_HEARTBEAT_RETENTION_DAYS,
    heartbeatIntervalMinutes:
      config.heartbeatIntervalMinutes ?? resolveDefaultHeartbeatIntervalMinutes(),
    agentStaleMinutes: config.agentStaleMinutes ?? DEFAULT_AGENT_STALE_MINUTES,
    agentStaleGraceHours: config.agentStaleGraceHours ?? DEFAULT_AGENT_STALE_GRACE_HOURS,
    agentMode: config.agentMode ?? "events",
    agentRolloutMode: normalizeAgentRolloutMode(config.agentRolloutMode),
    agentFleetStableVersion:
      (config.agentFleetStableVersion || DEFAULT_AGENT_FLEET_STABLE_VERSION).trim() ||
      DEFAULT_AGENT_FLEET_STABLE_VERSION,
    agentCanaryVersion: (config.agentCanaryVersion ?? "").trim(),
    agentRolloutAllowlistEmails: parseAgentRolloutAllowlist(config.agentRolloutAllowlist),
    complianceExemptionRequiresApproval: config.complianceExemptionRequiresApproval ?? true,
    pilotStartMonthKey: resolvePilotStartMonthKey(config.pilotStartMonthKey),
    fiscalYearStartMonth: fiscalYear.startMonth,
    fiscalYearEndMonth: fiscalYear.endMonth,
  };
}

export function fiscalYearConfigFromApp(config: AppConfigData) {
  return normalizeFiscalYearConfig({
    startMonth: config.fiscalYearStartMonth,
    endMonth: config.fiscalYearEndMonth,
  });
}
