import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { enforcePasswordChangeIfRequired, enforceTermsAcceptanceIfRequired } from "@/lib/session-guards";
import { getAppConfig } from "@/lib/app-config";
import { listAllLocationsForAdmin } from "@/lib/planner/office-service";
import { listPilotUsers } from "@/lib/planner/pilot-service";
import { AppNav } from "@/components/AppNav";
import { AdminSubNav } from "@/components/AdminSubNav";
import { AdminLocationsManager } from "@/components/AdminLocationsManager";
import { AdminOfficePresenceSync } from "@/components/AdminOfficePresenceSync";
import { AdminOfficeRequests } from "@/components/AdminOfficeRequests";
import { AdminPlannerPilotUsers } from "@/components/AdminPlannerPilotUsers";

export const dynamic = "force-dynamic";

export default async function AdminLocationsPage() {
  const admin = await requireAdmin();
  if (!admin) redirect("/dashboard");
  enforcePasswordChangeIfRequired(admin);
  await enforceTermsAcceptanceIfRequired(admin, "/admin/locations");

  const [locations, pilotUsers, config] = await Promise.all([
    listAllLocationsForAdmin(),
    listPilotUsers(),
    getAppConfig(),
  ]);

  return (
    <>
      <AppNav />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <header className="page-hero">
          <h1 className="text-2xl font-semibold">Locations and offices</h1>
          <p className="mt-1 text-sm text-muted">
            Points per day by location, offices, office requests and the planner pilot list
          </p>
        </header>
        <AdminSubNav active="locations" />
        <AdminOfficePresenceSync locations={locations} />
        <AdminLocationsManager locations={locations} />
        <AdminOfficeRequests
          locations={locations
            .filter((location) => location.active)
            .map(({ id, name, pointsPerDay }) => ({ id, name, pointsPerDay }))}
        />
        <AdminPlannerPilotUsers
          users={pilotUsers.map((user) => ({
            userId: user.userId,
            email: user.email,
            name: user.name,
            addedAt: user.addedAt.toISOString(),
            addedByEmail: user.addedByEmail,
          }))}
          releasedToAll={config.plannerReleasedToAll}
        />
      </main>
    </>
  );
}
