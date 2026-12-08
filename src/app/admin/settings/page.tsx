import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { enforcePasswordChangeIfRequired, enforceTermsAcceptanceIfRequired } from "@/lib/session-guards";
import { getAppConfig } from "@/lib/app-config";
import { prisma } from "@/lib/db";
import { AppNav } from "@/components/AppNav";
import { AdminSettingsForm } from "@/components/AdminSettingsForm";
import { AdminAgentRolloutPanel } from "@/components/AdminAgentRolloutPanel";
import { AdminPilotControls } from "@/components/AdminPilotControls";
import { AdminSubNav } from "@/components/AdminSubNav";
import { getAgentVersion } from "@/lib/agent-version";
import { AdminComplianceExemptionControls } from "@/components/AdminComplianceExemptionControls";
import { AdminIntegrationKeys } from "@/components/AdminIntegrationKeys";
import { AdminMaintenance } from "@/components/AdminMaintenance";
import { listIntegrationApiKeys } from "@/lib/integration-api-keys";
import { AdminCronJobs } from "@/components/AdminCronJobs";
import { listCronJobs } from "@/lib/cron-jobs";
import { AdminDatabaseStats } from "@/components/AdminDatabaseStats";
import { AdminLegalSettings } from "@/components/AdminLegalSettings";
import { formatLegalUpdatedLabel, getAdminLegalDraft } from "@/lib/legal-config";
import { getDatabaseStats } from "@/lib/db-stats";

export default async function AdminSettingsPage() {
  const admin = await requireAdmin();
  if (!admin) redirect("/dashboard");
  enforcePasswordChangeIfRequired(admin);
  await enforceTermsAcceptanceIfRequired(admin, "/admin/settings");

  const [config, integrationKeys, cronJobs, databaseStats, legalDraft, rolloutUsers] =
    await Promise.all([
      getAppConfig(),
      listIntegrationApiKeys(),
      listCronJobs(),
      getDatabaseStats(),
      getAdminLegalDraft(),
      prisma.user.findMany({
        orderBy: { email: "asc" },
        select: { email: true, name: true },
      }),
    ]);

  return (
    <>
      <AppNav />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <header className="page-hero">
          <h1 className="text-2xl font-semibold">Global settings</h1>
          <p className="mt-1 text-sm text-muted">Hours and monthly days targets, office SSIDs for all users</p>
        </header>
        <AdminSubNav active="settings" />
        <AdminSettingsForm
          hoursTarget={config.hoursTarget}
          monthlyDaysTarget={config.monthlyDaysTarget}
          monthlyPointsTarget={config.monthlyPointsTarget}
          pointsStartMonthKey={config.pointsStartMonthKey}
          plannerReleasedToAll={config.plannerReleasedToAll}
          officeSsids={config.officeSsids}
          maxDevicesPerUser={config.maxDevicesPerUser}
          pendingTokenTtlDays={config.pendingTokenTtlDays}
          heartbeatRetentionDays={config.heartbeatRetentionDays}
          heartbeatIntervalMinutes={config.heartbeatIntervalMinutes}
          agentStaleMinutes={config.agentStaleMinutes}
          agentStaleGraceHours={config.agentStaleGraceHours}
          agentMode={config.agentMode}
          fiscalYearStartMonth={config.fiscalYearStartMonth}
          fiscalYearEndMonth={config.fiscalYearEndMonth}
        />
        <AdminAgentRolloutPanel
          repoVersion={getAgentVersion()}
          agentRolloutMode={config.agentRolloutMode}
          agentFleetStableVersion={config.agentFleetStableVersion}
          agentCanaryVersion={config.agentCanaryVersion || getAgentVersion()}
          agentRolloutAllowlistEmails={config.agentRolloutAllowlistEmails}
          users={rolloutUsers}
        />
        <AdminComplianceExemptionControls
          complianceExemptionRequiresApproval={config.complianceExemptionRequiresApproval}
        />
        <AdminCronJobs initialJobs={cronJobs} />
        <AdminIntegrationKeys
          initialKeys={integrationKeys}
          webhookConfigured={Boolean(process.env.POWER_AUTOMATE_WEBHOOK_URL?.trim())}
          envSecretConfigured={Boolean(process.env.POWER_AUTOMATE_WEBHOOK_SECRET?.trim())}
        />
        <AdminDatabaseStats stats={databaseStats} />
        <AdminMaintenance />
        <AdminPilotControls allowOtpSelfRegistration={config.allowOtpSelfRegistration} />
        <AdminLegalSettings
          legalVersion={legalDraft.legalVersion}
          updatedLabel={formatLegalUpdatedLabel(legalDraft.publishedAt)}
          initialTermsSections={legalDraft.draftTermsSections}
          initialPrivacySections={legalDraft.draftPrivacySections}
          initialChangeSummary={legalDraft.draftChangeSummary}
        />
      </main>
    </>
  );
}
