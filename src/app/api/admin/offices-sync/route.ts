import { NextResponse } from "next/server";
import { requirePlannerAdmin } from "@/lib/planner/admin-api-helpers";
import { badRequest, serviceFailure } from "@/lib/planner/api-helpers";
import { getOfficesSyncStatus, runOfficesSync } from "@/lib/planner/offices-sync";

/**
 * Admin only. These are explicit admin actions that call the sync service directly, so they
 * work on dev even though DISABLE_CRON_JOBS is true there (that flag guards scheduled runs).
 */

/** GET the last recorded run (from the audit log) and whether the sync is configured. */
export async function GET() {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;
  const status = await getOfficesSyncStatus();
  return NextResponse.json({ ok: true, ...status });
}

/** POST { dryRun?: boolean, force?: boolean }. dryRun previews and never writes. */
export async function POST(request: Request) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  // An empty body means a normal apply. Anything else must be a JSON object.
  let body: Record<string, unknown> = {};
  const text = await request.text();
  if (text.trim() !== "") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return badRequest("Invalid JSON");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return badRequest("Send a JSON object");
    }
    body = parsed as Record<string, unknown>;
  }
  for (const key of ["dryRun", "force"]) {
    if (body[key] !== undefined && typeof body[key] !== "boolean") {
      return badRequest(`${key} must be true or false`);
    }
  }

  try {
    const result = await runOfficesSync({
      adminId: auth.admin.id,
      dryRun: body.dryRun === true,
      force: body.force === true,
    });
    if (!result.ok) return serviceFailure(result);
    return NextResponse.json({ ok: true, report: result.report });
  } catch (error) {
    console.error("[offices-sync] admin run failed", error);
    return NextResponse.json({ error: "The sync failed. Office changes are applied all together, so try again." }, { status: 500 });
  }
}
