import Link from "next/link";
import { requireAuthenticatedUser, enforcePasswordChangeIfRequired, enforceTermsAcceptanceIfRequired } from "@/lib/session-guards";
import { getRealCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { getTodaySummary, getPulseStats } from "@/lib/heartbeat-service";
import { maybeDispatchHeartbeatAlerts } from "@/lib/heartbeat-alerts";
import { getUserHoursTarget, getAppConfig, getEffectiveAgentStaleGraceHours } from "@/lib/app-config";
import { getMonthlyProgress, getYearCompliance } from "@/lib/monthly-progress-server";
import { getCurrentBaseOffice } from "@/lib/planner/base-office-service";
import { formatBaseOfficeDayRule } from "@/lib/monthly-progress";
import { getNotificationPrefs } from "@/lib/notification-prefs-server";
import {
  getApprovedExemptionsForUser,
  getPendingExemptionMonthKeys,
} from "@/lib/compliance-exemptions";
import { getPendingPriorComplianceMonthKeys } from "@/lib/prior-compliance";
import { isUserOutOfOffice } from "@/lib/out-of-office";
import { AppNav } from "@/components/AppNav";
import { MonthlyProgressMeter } from "@/components/MonthlyProgressMeter";
import { YearComplianceMeter } from "@/components/YearComplianceMeter";
import { DeskClockPanel } from "@/components/dashboard/DeskClockPanel";
import { WelcomeBanner } from "@/components/dashboard/WelcomeBanner";
import { DashboardHeroSummary } from "@/components/dashboard/DashboardHeroSummary";
import { DashboardAlerts } from "@/components/dashboard/DashboardAlerts";
import { DashboardDetailsPanel } from "@/components/dashboard/DashboardDetailsPanel";
import { DashboardSyncRefresh } from "@/components/dashboard/DashboardSyncRefresh";
import { BaseOfficeBanner } from "@/components/BaseOfficeBanner";
import { TodayOfficeControl } from "@/components/dashboard/TodayOfficeControl";
import { TomorrowCard } from "@/components/dashboard/TomorrowCard";
import { isPlannerEnabled } from "@/lib/planner/feature-flags";
import { hasPresenceToday } from "@/lib/planner/today-tag-service";
import {
  deviceRegistrationReferenceAt,
  getLastOfficeActivityAt,
  latestDeviceLastSeenAt,
  resolveAgentSyncHealth,
} from "@/lib/activity-signal";
import { formatLastHeartbeat, formatTime, visitCountsAsOfficeSession } from "@/lib/visits";
import { formatPulseAge } from "@/lib/pulse-age";
import { getUserAgentVersionSummary } from "@/lib/agent-update";
import { resolveAgentTargetVersionFromConfig } from "@/lib/agent-rollout";
import { loadTodaySyncRevisionForUser } from "@/lib/today-sync-revision";
import {
  firstNameFromSession,
  greetingPeriodForHour,
  hourInTimezone,
  welcomeGreetingForDate,
  welcomeStatusLine,
} from "@/lib/welcome-greeting";

export default async function DashboardPage() {
  const user = await requireAuthenticatedUser();
  enforcePasswordChangeIfRequired(user);
  await enforceTermsAcceptanceIfRequired(user, "/dashboard");
  const realUser = await getRealCurrentUser();
  const adminAccess = isAdmin(realUser ?? user);

  const config = await getAppConfig();
  const hoursTarget = await getUserHoursTarget(user);
  const notificationPrefs = await getNotificationPrefs(user.id);
  const graceHours = await getEffectiveAgentStaleGraceHours(user);
  const summary = await getTodaySummary(
    user.id,
    user.timezone,
    hoursTarget,
    graceHours,
  );
  const approvedExemptions = await getApprovedExemptionsForUser(user.id);
  const pendingExemptionMonthKeys = await getPendingExemptionMonthKeys(user.id);
  const pendingPriorComplianceMonthKeys = await getPendingPriorComplianceMonthKeys(user.id);
  const monthlyProgress = await getMonthlyProgress(
    user.id,
    user.timezone,
    hoursTarget,
    config.monthlyDaysTarget,
    new Date(),
    undefined,
    approvedExemptions,
    {
      monthlyPointsTarget: config.monthlyPointsTarget,
      pointsStartMonthKey: config.pointsStartMonthKey,
    },
  );
  // "Pune day = 4 points" hint, only for points months.
  const baseOffice =
    monthlyProgress.scoringMode === "points"
      ? await getCurrentBaseOffice(user.id, user.timezone)
      : null;
  const pointsDayRule = formatBaseOfficeDayRule(baseOffice?.locationName, baseOffice?.pointsPerDay);
  const yearCompliance = await getYearCompliance(
    user.id,
    user.timezone,
    hoursTarget,
    config.monthlyDaysTarget,
    new Date(),
    approvedExemptions,
    pendingExemptionMonthKeys,
    config.pilotStartMonthKey,
    pendingPriorComplianceMonthKeys,
  );
  const pulse = await getPulseStats(user.id, graceHours);
  // Live/yellow hours can hit the target before the next agent sync. Evaluate
  // hours_started / hours_met on Today load so completion is not stuck waiting.
  if (summary.inOfficeNow || summary.metTarget) {
    try {
      await maybeDispatchHeartbeatAlerts({
        userId: user.id,
        timezone: user.timezone,
        recordedAt: new Date(),
        inOffice: summary.inOfficeNow,
        hoursTarget,
        metTarget: summary.metTarget,
      });
    } catch {
      console.error("[dashboard] Failed to evaluate office notifications");
    }
  }
  const lastOfficeActivityAt = await getLastOfficeActivityAt(user.id);
  const isOutToday = await isUserOutOfOffice(user.id, summary.dayKey);
  const lastHeartbeat = summary.lastHeartbeat;
  const lastSyncedAt = latestDeviceLastSeenAt(user.agentDevices);
  const deviceReferenceAt = deviceRegistrationReferenceAt(user.agentDevices);
  const syncHealth = resolveAgentSyncHealth({
    lastSyncedAt,
    graceHours,
    pulseAgentHealthy: pulse.agentHealthy,
    pulsesLast24h: pulse.pulsesLast24h,
    expectedPulsesPerDay: pulse.expectedPulsesPerDay,
    deviceReferenceAt,
  });
  const agentTargetVersion = resolveAgentTargetVersionFromConfig(config, {
    id: user.id,
    email: user.email,
  });
  const agentVersionSummary = getUserAgentVersionSummary(
    user.agentDevices,
    agentTargetVersion,
  );
  const agentNeverConnected = user.agentDevices.length === 0 || !lastSyncedAt;
  const agentStale =
    !isOutToday &&
    user.agentDevices.length > 0 &&
    syncHealth.showStaleWarning;
  // Tick volume is no longer a health signal for event-mode agents (hourly health +
  // end-of-day ticks). Do not warn healthy WFH users about "low office activity".
  const agentLowPulses = false;
  const minutesSinceLastSync = syncHealth.minutesSinceLastSync;
  // Missing SSID while out of office is normal (home / Ethernet). Only warn when
  // the agent claims office presence without a Wi-Fi name.
  const ssidMissing =
    !!summary.lastHeartbeat &&
    !summary.lastHeartbeat.ssid &&
    (summary.lastHeartbeat.inOffice === true || summary.inOfficeNow);
  const openVisit = summary.visits.find((v) => v.endAt === null);
  const sessionVisits = summary.visits.filter((visit) =>
    visitCountsAsOfficeSession({
      startAt: visit.startAt,
      endAt: visit.endAt,
    }),
  );
  const confirmedThroughLabel = summary.lastConfirmedOfficeAt
    ? `Confirmed through ${formatTime(summary.lastConfirmedOfficeAt, user.timezone)}.`
    : null;
  const firstCheckIn = summary.firstCheckInAt;
  const agentStatusValue = agentNeverConnected
    ? "Not connected"
    : syncHealth.healthy
      ? "Healthy"
      : "Stale / offline";
  const agentStatusTone: StatusTone = agentNeverConnected
    ? "neutral"
    : syncHealth.healthy
      ? "success"
      : "warning";
  const lastSyncedLabel = lastSyncedAt
    ? formatPulseAge({
        minutes: minutesSinceLastSync,
        lastPulseAt: lastSyncedAt,
        timezone: user.timezone,
      })
    : "None";
  const lastSyncedTone: StatusTone = !lastSyncedAt
    ? "muted"
    : syncHealth.showStaleWarning
      ? "warning"
      : "neutral";
  const lastOfficeActivityLabel = lastOfficeActivityAt
    ? formatLastHeartbeat(lastOfficeActivityAt, summary.dayKey, user.timezone)
    : "None";
  const lastOfficeActivityTone: StatusTone = lastOfficeActivityAt ? "success" : "muted";
  const firstName = firstNameFromSession(
    user.preferredName ?? user.name,
    user.email,
  );
  const greetingNow = new Date();
  const greetingPeriod = greetingPeriodForHour(
    hourInTimezone(greetingNow, user.timezone),
  );
  const statusInput = {
    totalHours: summary.liveHours,
    targetHours: summary.hoursTarget,
    metTarget: summary.metTarget,
    inOfficeNow: summary.inOfficeNow,
    outOfOfficeToday: isOutToday,
  };
  const initialGreeting = welcomeGreetingForDate(
    greetingNow,
    user.timezone,
    firstName,
  );
  const initialStatus = welcomeStatusLine({
    ...statusInput,
    period: greetingPeriod,
  });
  const syncRevision = await loadTodaySyncRevisionForUser(user.id, user.agentDevices);
  // Planner cards. Today's office needs presence today, the same rule the API enforces.
  const plannerOn = isPlannerEnabled();
  const showTodayOffice =
    plannerOn &&
    hasPresenceToday({
      inOfficeNow: summary.inOfficeNow,
      totalHours: summary.totalHours,
      liveHours: summary.liveHours,
    });

  return (
    <>
      <AppNav />
      <main className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        <DashboardSyncRefresh initialRevision={syncRevision} />
        <BaseOfficeBanner userId={user.id} timezone={user.timezone} />
        <DashboardAlerts
          agentNeverConnected={agentNeverConnected}
          ssidMissing={ssidMissing}
          agentStale={agentStale}
          agentLowPulses={agentLowPulses}
          adminAccess={adminAccess}
          agentVersionSummary={agentVersionSummary}
          minutesSinceLastSync={minutesSinceLastSync}
          lastSyncedAt={lastSyncedAt}
          timezone={user.timezone}
        />

        <WelcomeBanner
          firstName={firstName}
          timezone={user.timezone}
          initialGreeting={initialGreeting}
          initialStatus={initialStatus}
          statusInput={statusInput}
          qualifyingDays={monthlyProgress.qualifyingDays}
          monthlyDaysTarget={monthlyProgress.monthlyDaysTarget}
          todayMetTarget={summary.metTarget}
          scoringMode={monthlyProgress.scoringMode}
          pointsEarned={monthlyProgress.pointsEarned}
          pointsTarget={monthlyProgress.pointsTarget}
          pointsDayRule={pointsDayRule}
        />

        <DeskClockPanel
          timezone={user.timezone}
          dayKey={summary.dayKey}
          monthKey={monthlyProgress.monthKey}
          monthDays={monthlyProgress.days}
          officeStartTime={notificationPrefs.officeStartTime}
          todayStats={{
            totalHours: summary.liveHours,
            confirmedHours: summary.confirmedHours,
            targetHours: summary.hoursTarget,
            metTarget: summary.metTarget,
            inOfficeNow: summary.inOfficeNow,
            estimateUnconfirmedTail: summary.estimateUnconfirmedTail,
            agentStatusValue,
            agentStatusTone,
            firstCheckIn,
            laptopActiveHours: summary.laptopActiveHours,
            firstAgentOnAt: summary.firstAgentOnAt,
            lastSyncedLabel,
            lastSyncedTone,
            lastConfirmedOfficeAt: summary.lastConfirmedOfficeAt,
            asOf: summary.asOf,
          }}
        />

        <DashboardHeroSummary
          totalHours={summary.liveHours}
          confirmedHours={summary.confirmedHours}
          targetHours={summary.hoursTarget}
          metTarget={summary.metTarget}
          inOfficeNow={summary.inOfficeNow}
          estimateUnconfirmedTail={summary.estimateUnconfirmedTail}
          firstCheckIn={firstCheckIn}
          dayKey={summary.dayKey}
          timezone={user.timezone}
          lastSyncedLabel={lastSyncedLabel}
          lastSyncedTone={lastSyncedTone}
          lastOfficeActivityLabel={lastOfficeActivityLabel}
          lastOfficeActivityTone={lastOfficeActivityTone}
          confirmedThroughLabel={confirmedThroughLabel}
          lastConfirmedOfficeAt={summary.lastConfirmedOfficeAt}
          asOf={summary.asOf}
          openVisitStartAt={openVisit?.startAt ?? null}
          openVisitSsid={openVisit?.ssid ?? null}
        />

        {plannerOn && (
          <div className={`grid gap-4 ${showTodayOffice ? "lg:grid-cols-2" : ""}`}>
            {showTodayOffice && (
              <TodayOfficeControl baseOfficeName={baseOffice?.officeName ?? null} />
            )}
            <TomorrowCard />
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <MonthlyProgressMeter
            qualifyingDays={monthlyProgress.qualifyingDays}
            monthlyDaysTarget={monthlyProgress.monthlyDaysTarget}
            metTarget={monthlyProgress.metTarget}
            monthKey={monthlyProgress.monthKey}
            totalHours={monthlyProgress.totalHours}
            todayMetTarget={summary.metTarget}
            inOfficeNow={summary.inOfficeNow}
            todayHours={summary.liveHours}
            scoringMode={monthlyProgress.scoringMode}
            pointsEarned={monthlyProgress.pointsEarned}
            pointsTarget={monthlyProgress.pointsTarget}
            pointsDayRule={pointsDayRule}
            compact
          />
          <YearComplianceMeter
            compliance={yearCompliance}
            timezone={user.timezone}
            hoursTarget={hoursTarget}
            compact
          />
        </div>

        {adminAccess && user.agentDevices.length > 0 && (
          <p className="text-xs text-muted">
            Registered laptops:{" "}
            {user.agentDevices.map((d) => (
              <code key={d.id} className="mr-2 text-accent">
                {d.serialNumber}
              </code>
            ))}
          </p>
        )}

        {adminAccess && !agentNeverConnected && !syncHealth.healthy && !agentStale && (
          <p className="text-xs text-muted">
            Agent has not synced recently. Check Task Scheduler or re-run{" "}
            <Link href="/settings#install" className="text-accent hover:underline">
              install.ps1
            </Link>
            .
          </p>
        )}

        <DashboardDetailsPanel
          visits={sessionVisits}
          timezone={user.timezone}
          visitCount={sessionVisits.length}
          hoursTarget={hoursTarget}
          officeStartTime={notificationPrefs.officeStartTime}
        />

        <p className="text-xs text-muted">
          Manage Teams and email alerts in{" "}
          <Link href="/settings" className="text-accent hover:underline">
            Settings
          </Link>
          .
        </p>
      </main>
    </>
  );
}

type StatusTone = "success" | "warning" | "neutral" | "muted";
