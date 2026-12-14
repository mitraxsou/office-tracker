import { notFound } from "next/navigation";
import { AppNav } from "@/components/AppNav";
import {
  PlanPageClient,
  type PlanTabId,
} from "@/components/planner/PlanPageClient";
import type { MyPlanOffice } from "@/components/planner/MyPlanTab";
import { getAppConfig } from "@/lib/app-config";
import { DEFAULT_TIMEZONE } from "@/lib/constants";
import { isPointsMonth } from "@/lib/compliance-points";
import { getNotificationPrefs } from "@/lib/notification-prefs-server";
import { getCurrentBaseOffice } from "@/lib/planner/base-office-service";
import { isPlannerEnabled } from "@/lib/planner/feature-flags";
import { listActiveLocationGroups } from "@/lib/planner/office-service";
import type { OfficeLocationGroup } from "@/lib/planner/office-validation";
import { editableMonthKeys } from "@/lib/planner/plan-validation";
import { getTodayOfficeTag } from "@/lib/planner/today-tag-service";
import {
  enforcePasswordChangeIfRequired,
  enforceTermsAcceptanceIfRequired,
  requireAuthenticatedUser,
} from "@/lib/session-guards";
import { dayKeyInTimezone } from "@/lib/timezone-dates";

type PlanPageProps = {
  searchParams: Promise<{ tab?: string | string[] }>;
};

function parseTab(raw: string | string[] | undefined): PlanTabId {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === "colleagues" || value === "digest" ? value : "plan";
}

export default async function PlanPage({ searchParams }: PlanPageProps) {
  if (!isPlannerEnabled()) notFound();

  const user = await requireAuthenticatedUser();
  enforcePasswordChangeIfRequired(user);
  await enforceTermsAcceptanceIfRequired(user, "/plan");

  const { tab } = await searchParams;
  const timezone = user.timezone || DEFAULT_TIMEZONE;
  const now = new Date();
  const todayKey = dayKeyInTimezone(now, timezone);
  const months = editableMonthKeys(todayKey);

  let groups: OfficeLocationGroup[] = [];
  let baseOffice: MyPlanOffice | null = null;
  let todayOffice: MyPlanOffice | null = null;
  let pointsMonthKeys: string[] = [];
  let suggestedWeekdays: number[] = [];
  let loadFailed = false;

  try {
    const [config, notificationPrefs] = await Promise.all([
      getAppConfig(),
      getNotificationPrefs(user.id),
    ]);
    pointsMonthKeys = months.filter((monthKey) =>
      isPointsMonth(monthKey, config.pointsStartMonthKey),
    );
    // workDays use 1 (Monday) to 7 (Sunday). The go-to day chips cover Monday to Friday.
    suggestedWeekdays = notificationPrefs.workDays
      .filter((day) => day >= 1 && day <= 5)
      .sort((a, b) => a - b);

    const [locationGroups, base, tag] = await Promise.all([
      listActiveLocationGroups(),
      getCurrentBaseOffice(user.id, timezone, now),
      getTodayOfficeTag(user.id, timezone, now),
    ]);
    groups = locationGroups;
    baseOffice = base
      ? {
          officeId: base.officeId,
          officeName: base.officeName,
          locationName: base.locationName,
          pointsPerDay: base.pointsPerDay,
        }
      : null;
    todayOffice = tag
      ? {
          officeId: tag.officeId,
          officeName: tag.officeName,
          locationName: tag.locationName,
          pointsPerDay: tag.pointsPerDay,
        }
      : null;
  } catch (err) {
    console.error("[plan] Could not load planner data", err);
    loadFailed = true;
  }

  return (
    <>
      <AppNav />
      <main className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        <header className="page-hero">
          <h1 className="text-2xl font-semibold">Plan</h1>
          <p className="mt-1 text-sm text-muted">
            Plan which office you will be in and when. Colleagues you allow can see your plans, and you can
            follow theirs.
          </p>
        </header>
        {loadFailed ? (
          <p role="alert" className="card p-4 text-sm">
            The planner could not load. Refresh the page, or contact your admin if it keeps happening.
          </p>
        ) : (
          <PlanPageClient
            initialTab={parseTab(tab)}
            groups={groups}
            timezone={timezone}
            todayKey={todayKey}
            pointsMonthKeys={pointsMonthKeys}
            baseOffice={baseOffice}
            todayOffice={todayOffice}
            suggestedWeekdays={suggestedWeekdays}
          />
        )}
      </main>
    </>
  );
}
