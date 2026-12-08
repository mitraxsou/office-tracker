import { NextResponse } from "next/server";
import {
  badRequest,
  readJsonObject,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import { bulkApplyPlan, bulkClearPlan } from "@/lib/planner/plan-service";

/**
 * POST bulk edit. Body:
 * - { action: "apply", dayKeys: [...], entry: { officeId, slot, startTime, endTime, note } }
 * - { action: "clear", dayKeys: [...] }
 */
export async function POST(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { action, dayKeys, entry } = parsed.body;

  if (action === "apply") {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return badRequest("Send the plan entry to apply");
    }
    const result = await bulkApplyPlan({
      userId: session.user.id,
      timezone: session.timezone,
      dayKeys,
      entry: entry as Record<string, unknown>,
    });
    if (!result.ok) return serviceFailure(result);
    return NextResponse.json({ ok: true, dayKeys: result.dayKeys });
  }

  if (action === "clear") {
    const result = await bulkClearPlan({
      userId: session.user.id,
      timezone: session.timezone,
      dayKeys,
    });
    if (!result.ok) return serviceFailure(result);
    return NextResponse.json({ ok: true, dayKeys: result.dayKeys, deleted: result.deleted });
  }

  return badRequest('action must be "apply" or "clear"');
}
