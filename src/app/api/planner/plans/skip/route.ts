import { NextResponse } from "next/server";
import {
  badRequest,
  readJsonObject,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import { skipDay } from "@/lib/planner/plan-service";
import { isValidDayKey } from "@/lib/planner/plan-validation";

/** POST skip a usual (go-to) day. Body: { dayKey, officeId? }. */
export async function POST(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  if (!isValidDayKey(parsed.body.dayKey)) {
    return badRequest("Day must be a date in YYYY-MM-DD format");
  }
  const officeId = parsed.body.officeId;
  if (officeId !== undefined && officeId !== null && typeof officeId !== "string") {
    return badRequest("officeId must be text");
  }

  const result = await skipDay({
    userId: session.user.id,
    timezone: session.timezone,
    dayKey: parsed.body.dayKey,
    officeId: typeof officeId === "string" ? officeId : undefined,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, dayKey: parsed.body.dayKey, entries: result.entries });
}
