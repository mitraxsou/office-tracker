import { recordAlertDispatches, wasAlertDispatchedToday } from "./alert-dispatch";
import { prisma } from "./db";
import { getAppConfig, getUserHoursTarget, getEffectiveAgentStaleGraceHours } from "./app-config";
import { getTodaySummary, getPulseStats } from "./heartbeat-service";
import { dayBoundsFromKey, dayKeyInTimezone } from "./timezone-dates";
import { roundHours } from "./visits";
import {
  channelForAlert,
  deliversToTeams,
  getMinutesInTimezone,
  isWorkDayNow,
  parseTimeToMinutes,
  type AlertDeliveryChannel,
  type NotificationPrefsData,
} from "./notification-prefs";
import { getNotificationPrefs } from "./notification-prefs-server";
import { buildOutOfOfficeLinkUrl, isUserOutOfOffice } from "./out-of-office";
import { agentModeUsesActivityTicks } from "./activity-signal";
import { userHasActiveInstalledDevice } from "./agent-lifecycle";
import { heartbeatInOffice } from "./heartbeat-office";
import { getApprovedExemptionsForUser } from "./compliance-exemptions";
import { getMonthlyProgress } from "./monthly-progress-server";
import { formatMonthLabel } from "./month-range";

export type IntegrationAlertType =
  | "absent"
  | "stale"
  | "behind"
  | "hours_started"
  | "hours_met"
  | "monthly_snapshot"
  | "ooo_cleared"
  | "custom";

export type IntegrationAlert = {
  type: IntegrationAlertType;
  userId: string;
  email: string;
  name: string | null;
  message: string;
  hoursToday: number;
  hoursTarget: number;
  agentHealthy: boolean;
  inOfficeNow: boolean;
  notifyTeams: boolean;
  deliveryChannel: AlertDeliveryChannel;
  dayKey: string;
  dashboardUrl: string;
  settingsUrl: string;
  helpUrl: string;
  outOfOfficeUrl: string;
};

const INTEGRATION_ALERT_ACTION = "integration_alert";

function appBaseUrl() {
  return process.env.NEXT_PUBLIC_APP_URL ?? "https://office-tracker-theta.vercel.app";
}

export async function acknowledgeIntegrationAlerts(
  actorId: string,
  items: Array<{ userId: string; type: IntegrationAlertType; dayKey: string }>,
) {
  const pending: Array<{ userId: string; type: IntegrationAlertType; dayKey: string }> = [];
  for (const item of items) {
    if (await wasAlertDispatchedToday(item.userId, item.type, item.dayKey)) continue;
    pending.push(item);
  }
  if (pending.length === 0) return;

  await recordAlertDispatches(pending);
  for (const item of pending) {
    await prisma.auditLog.create({
      data: {
        actorId,
        action: INTEGRATION_ALERT_ACTION,
        targetUserId: item.userId,
        details: JSON.stringify({
          type: item.type,
          dayKey: item.dayKey,
          acknowledgedAt: new Date().toISOString(),
        }),
      },
    });
  }
}

async function hadInOfficePresenceToday(
  userId: string,
  dayStart: Date,
  dayEnd: Date,
  allowlist: string[],
  useActivity: boolean,
): Promise<boolean> {
  const visitToday = await prisma.visit.findFirst({
    where: {
      userId,
      startAt: { lte: dayEnd },
      OR: [{ endAt: null }, { endAt: { gte: dayStart } }],
    },
    select: { id: true },
  });
  if (visitToday) return true;

  if (useActivity) {
    const inOfficeTick = await prisma.activityTick.findFirst({
      where: {
        userId,
        at: { gte: dayStart, lte: dayEnd },
        inOffice: true,
      },
      select: { id: true },
    });
    return inOfficeTick !== null;
  }

  const beats = await prisma.heartbeat.findMany({
    where: { userId, recordedAt: { gte: dayStart, lte: dayEnd } },
    select: { ssid: true, inOffice: true },
  });
  return beats.some((b) => heartbeatInOffice(b, allowlist));
}

function buildAbsentMessage(
  prefs: NotificationPrefsData,
  baseUrl: string = appBaseUrl(),
): string {
  return `My Office Pulse is not receiving a Wi-Fi name from your laptop. Your usual start time is ${prefs.officeStartTime}. To restore tracking: 1) open ${baseUrl}/settings#install, 2) download and extract the agent zip, 3) open PowerShell in that folder, 4) copy the update command, and 5) paste it. Full steps: ${baseUrl}/help#install-agent`;
}

function buildStaleMessage(minutes: number | null, baseUrl: string = appBaseUrl()): string {
  if (minutes != null) {
    return `Your My Office Pulse agent has not sent a heartbeat in about ${minutes} minutes. To restore tracking: 1) open ${baseUrl}/settings#install, 2) download and extract the agent zip, 3) open PowerShell in that folder, 4) copy the update command, and 5) paste it. Full steps: ${baseUrl}/help#install-agent`;
  }
  return `Your My Office Pulse agent is not sending heartbeats. Download the zip from ${baseUrl}/settings#install, extract it, open PowerShell in that folder, and paste the update command. Steps: ${baseUrl}/help#install-agent.`;
}

function buildBehindMessage(hoursToday: number, minExpected: number, target: number): string {
  return `You have logged ${hoursToday.toFixed(1)}h in the office so far. On a typical day you aim for at least ${minExpected}h by now (${target}h total).`;
}

function buildHoursStartedMessage(hoursTarget: number): string {
  return `Office Wi-Fi detected. Your office hours count has started for today. Your daily target is ${hoursTarget}h.`;
}

function buildHoursMetMessage(hoursToday: number, hoursTarget: number): string {
  return `You have completed your ${hoursTarget}h office target for today. My Office Pulse has counted ${hoursToday.toFixed(1)}h.`;
}

function buildMonthlySnapshotMessage(input: {
  monthKey: string;
  timezone: string;
  qualifyingDays: number;
  monthlyDaysTarget: number;
  remainingDays: number;
  todayMetTarget: boolean;
  hoursTarget: number;
  /** Set for points months. Day months leave these out and keep the day wording. */
  scoringMode?: "days" | "points";
  pointsEarned?: number;
  pointsTarget?: number;
  remainingPoints?: number;
}): string {
  const monthLabel = formatMonthLabel(input.monthKey, input.timezone);

  if (
    input.scoringMode === "points" &&
    typeof input.pointsEarned === "number" &&
    typeof input.pointsTarget === "number"
  ) {
    const earned = Math.min(input.pointsEarned, input.pointsTarget);
    const pointsRemaining = Math.max(0, input.remainingPoints ?? input.pointsTarget - earned);
    if (pointsRemaining === 0) {
      return `Monthly office snapshot for ${monthLabel}: ${earned} of ${input.pointsTarget} points earned. Your monthly target is complete.`;
    }
    const noun = pointsRemaining === 1 ? "point" : "points";
    if (input.todayMetTarget) {
      return `Monthly office snapshot for ${monthLabel}: ${earned} of ${input.pointsTarget} points earned, including today. You have ${pointsRemaining} more ${noun} to go this month.`;
    }
    return `Monthly office snapshot for ${monthLabel}: ${earned} of ${input.pointsTarget} points earned. You have ${pointsRemaining} more ${noun} to go this month. Your daily ${input.hoursTarget}h hours target is tracked separately.`;
  }

  const completed = Math.min(input.qualifyingDays, input.monthlyDaysTarget);
  const remaining = Math.max(0, input.remainingDays);

  if (remaining === 0) {
    return `Monthly office snapshot for ${monthLabel}: ${completed} of ${input.monthlyDaysTarget} days completed. Your monthly target is complete.`;
  }

  if (input.todayMetTarget) {
    const noun = remaining === 1 ? "day" : "days";
    return `Monthly office snapshot for ${monthLabel}: ${completed} of ${input.monthlyDaysTarget} days completed, including today. You have ${remaining} more office ${noun} to go this month.`;
  }

  const projected = Math.min(input.monthlyDaysTarget, completed + 1);
  const remainingAfterToday = Math.max(0, input.monthlyDaysTarget - projected);
  const noun = remainingAfterToday === 1 ? "day" : "days";
  return `Monthly office snapshot for ${monthLabel}: ${completed} of ${input.monthlyDaysTarget} days completed. If you visit the office today, you will be at ${projected} of ${input.monthlyDaysTarget}, with ${remainingAfterToday} more office ${noun} to go this month. Your daily ${input.hoursTarget}h hours target is tracked separately.`;
}

function buildOooClearedMessage(): string {
  return "Office presence detected while you were marked out of office. Your out-of-office status for today has been cleared and office hours tracking has resumed.";
}

export function classifyPresenceReminder(input: {
  inOfficeToday: boolean;
  inOfficeNow: boolean;
  agentHealthy: boolean;
  lastSsid: string | null;
}): "absent" | "stale" | null {
  if (input.inOfficeToday || input.inOfficeNow) return null;
  if (!input.agentHealthy) return "stale";
  if (!input.lastSsid?.trim()) return "absent";
  return null;
}

export function shouldQueueDailyAlert(eligible: boolean, alreadySent: boolean): boolean {
  return eligible && !alreadySent;
}

async function evaluateUserAlerts(
  user: {
    id: string;
    email: string;
    name: string | null;
    timezone: string;
    hoursTarget: number | null;
    agentStaleGraceHours: number | null;
  },
  types: Set<IntegrationAlertType>,
  now: Date,
): Promise<IntegrationAlert[]> {
  const prefs = await getNotificationPrefs(user.id);
  if (!prefs.notificationsEnabled) return [];

  const hoursTarget = await getUserHoursTarget(user);
  const graceHours = await getEffectiveAgentStaleGraceHours(user);
  const summary = await getTodaySummary(user.id, user.timezone, hoursTarget, graceHours);
  const config = await getAppConfig();
  const pulse = await getPulseStats(user.id, graceHours);

  const dayKey = dayKeyInTimezone(now, user.timezone);
  // Manual OOO (and compliance weekends) must not block office check-in / hours-met alerts.
  // OOO only suppresses schedule reminders: absent, stale, behind.
  const oooToday = await isUserOutOfOffice(user.id, dayKey);

  const { start: dayStart, end: dayEnd } = dayBoundsFromKey(dayKey, user.timezone);
  const nowMinutes = getMinutesInTimezone(now, user.timezone);
  const workDay = isWorkDayNow(prefs, now, user.timezone);

  const baseUrl = appBaseUrl();
  const outOfOfficeUrl = await buildOutOfOfficeLinkUrl(user.id, dayKey);
  const inOfficeToday = await hadInOfficePresenceToday(
    user.id,
    dayStart,
    dayEnd,
    config.officeSsids,
    agentModeUsesActivityTicks(config.agentMode),
  );

  const alerts: IntegrationAlert[] = [];

  const base = {
    userId: user.id,
    email: user.email,
    name: user.name,
    hoursToday: roundHours(summary.totalHours),
    hoursTarget,
    agentHealthy: pulse.agentHealthy,
    inOfficeNow: summary.inOfficeNow,
    notifyTeams: false,
    dayKey,
    dashboardUrl: `${baseUrl}/dashboard`,
    settingsUrl: `${baseUrl}/settings`,
    helpUrl: `${baseUrl}/help`,
    outOfOfficeUrl,
  };

  const presenceReminder = classifyPresenceReminder({
    inOfficeToday,
    inOfficeNow: summary.inOfficeNow,
    agentHealthy: pulse.agentHealthy,
    lastSsid: summary.lastHeartbeat?.ssid ?? null,
  });

  if (
    types.has("stale") &&
    prefs.alertIfAgentStale &&
    workDay &&
    !oooToday &&
    presenceReminder === "stale"
  ) {
    const hasDevice = await userHasActiveInstalledDevice(user.id);
    if (hasDevice && !(await wasAlertDispatchedToday(user.id, "stale", dayKey))) {
      const deliveryChannel = channelForAlert(prefs, "stale");
      alerts.push({
        ...base,
        type: "stale",
        message: buildStaleMessage(pulse.minutesSinceLastPulse, baseUrl),
        deliveryChannel,
        notifyTeams: deliversToTeams(deliveryChannel),
      });
    }
  }

  if (types.has("absent") && prefs.alertIfNotInOffice && workDay && !oooToday) {
    const startMinutes = parseTimeToMinutes(prefs.officeStartTime) + prefs.graceMinutes;
    if (nowMinutes >= startMinutes && presenceReminder === "absent") {
      if (
        !(await wasAlertDispatchedToday(user.id, "absent", dayKey))
      ) {
        const deliveryChannel = channelForAlert(prefs, "absent");
        alerts.push({
          ...base,
          type: "absent",
          message: buildAbsentMessage(prefs, baseUrl),
          deliveryChannel,
          notifyTeams: deliversToTeams(deliveryChannel),
        });
      }
    }
  }

  if (types.has("behind") && prefs.alertIfBehindHours && workDay && !oooToday) {
    const checkMinutes = parseTimeToMinutes(prefs.behindHoursCheckTime);
    if (
      nowMinutes >= checkMinutes &&
      summary.totalHours < prefs.behindHoursMinExpected &&
      !(await wasAlertDispatchedToday(user.id, "behind", dayKey))
    ) {
        const deliveryChannel = channelForAlert(prefs, "behind");
        alerts.push({
          ...base,
          type: "behind",
          message: buildBehindMessage(
            summary.totalHours,
            prefs.behindHoursMinExpected,
            hoursTarget,
          ),
          deliveryChannel,
          notifyTeams: deliversToTeams(deliveryChannel),
        });
    }
  }

  if (
    types.has("hours_started") &&
    prefs.alertIfHoursStarted &&
    shouldQueueDailyAlert(
      inOfficeToday,
      await wasAlertDispatchedToday(user.id, "hours_started", dayKey),
    )
  ) {
    const deliveryChannel = channelForAlert(prefs, "hours_started");
    alerts.push({
      ...base,
      type: "hours_started",
      message: buildHoursStartedMessage(hoursTarget),
      deliveryChannel,
      notifyTeams: deliversToTeams(deliveryChannel),
    });
  }

  if (
    types.has("hours_met") &&
    prefs.alertIfHoursMet &&
    shouldQueueDailyAlert(
      summary.metTarget,
      await wasAlertDispatchedToday(user.id, "hours_met", dayKey),
    )
  ) {
    const deliveryChannel = channelForAlert(prefs, "hours_met");
    alerts.push({
      ...base,
      type: "hours_met",
      message: buildHoursMetMessage(summary.liveHours ?? summary.totalHours, hoursTarget),
      deliveryChannel,
      notifyTeams: deliversToTeams(deliveryChannel),
    });
  }

  if (
    types.has("monthly_snapshot") &&
    prefs.alertIfHoursStarted &&
    inOfficeToday &&
    !(await wasAlertDispatchedToday(user.id, "monthly_snapshot", dayKey))
  ) {
    const approvedExemptions = await getApprovedExemptionsForUser(user.id);
    const monthlyProgress = await getMonthlyProgress(
      user.id,
      user.timezone,
      hoursTarget,
      config.monthlyDaysTarget,
      now,
      undefined,
      approvedExemptions,
      {
        monthlyPointsTarget: config.monthlyPointsTarget,
        pointsStartMonthKey: config.pointsStartMonthKey,
      },
    );
    // Day counted = any office presence today; hours_met stays on the 5h path.
    const todayDayCounted =
      summary.metTarget || summary.liveHours > 0 || summary.confirmedHours > 0;
    const deliveryChannel = channelForAlert(prefs, "monthly_snapshot");
    alerts.push({
      ...base,
      type: "monthly_snapshot",
      message: buildMonthlySnapshotMessage({
        monthKey: monthlyProgress.monthKey,
        timezone: user.timezone,
        qualifyingDays: monthlyProgress.qualifyingDays,
        monthlyDaysTarget: monthlyProgress.monthlyDaysTarget,
        remainingDays: monthlyProgress.remainingDays,
        todayMetTarget: todayDayCounted,
        hoursTarget,
        scoringMode: monthlyProgress.scoringMode,
        pointsEarned: monthlyProgress.pointsEarned,
        pointsTarget: monthlyProgress.pointsTarget,
        remainingPoints: monthlyProgress.remainingPoints,
      }),
      deliveryChannel,
      notifyTeams: deliversToTeams(deliveryChannel),
    });
  }

  if (
    types.has("ooo_cleared") &&
    !(await wasAlertDispatchedToday(user.id, "ooo_cleared", dayKey))
  ) {
    const deliveryChannel = channelForAlert(prefs, "ooo_cleared");
    alerts.push({
      ...base,
      type: "ooo_cleared",
      message: buildOooClearedMessage(),
      deliveryChannel,
      notifyTeams: deliversToTeams(deliveryChannel),
    });
  }

  return alerts;
}

export async function getIntegrationAlerts(typesParam?: string | null): Promise<{
  generatedAt: string;
  alerts: IntegrationAlert[];
}> {
  const allTypes: IntegrationAlertType[] = [
    "absent",
    "stale",
    "behind",
    "hours_started",
    "hours_met",
    "monthly_snapshot",
  ];
  const types = new Set<IntegrationAlertType>(
    typesParam
      ? typesParam
          .split(",")
          .map((t) => t.trim() as IntegrationAlertType)
          .filter((t) => allTypes.includes(t))
      : allTypes,
  );

  const now = new Date();
  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      name: true,
      timezone: true,
      hoursTarget: true,
      agentStaleGraceHours: true,
    },
  });

  const alerts: IntegrationAlert[] = [];
  for (const user of users) {
    const userAlerts = await evaluateUserAlerts(user, types, now);
    alerts.push(...userAlerts);
  }

  return {
    generatedAt: now.toISOString(),
    alerts,
  };
}

export async function getIntegrationAlertsForUser(
  userId: string,
  types: IntegrationAlertType[],
): Promise<IntegrationAlert[]> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      timezone: true,
      hoursTarget: true,
      agentStaleGraceHours: true,
    },
  });
  if (!user) return [];

  const dayKey = dayKeyInTimezone(new Date(), user.timezone);
  const pending: IntegrationAlertType[] = [];
  for (const type of types) {
    if (!(await wasAlertDispatchedToday(userId, type, dayKey))) {
      pending.push(type);
    }
  }
  if (pending.length === 0) return [];

  return evaluateUserAlerts(user, new Set(pending), new Date());
}

/** Exported for unit tests */
export {
  evaluateUserAlerts,
  buildAbsentMessage,
  buildStaleMessage,
  buildBehindMessage,
  buildHoursStartedMessage,
  buildHoursMetMessage,
  buildMonthlySnapshotMessage,
  buildOooClearedMessage,
};
