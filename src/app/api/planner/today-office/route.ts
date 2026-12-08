import { NextResponse } from "next/server";
import {
  badRequest,
  readJsonObject,
  readRequiredString,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import {
  clearTodayOfficeTag,
  getTodayOfficeTag,
  setTodayOfficeTag,
} from "@/lib/planner/today-tag-service";

/** GET today's office tag, or { tag: null }. */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const tag = await getTodayOfficeTag(session.user.id, session.timezone);
  return NextResponse.json({ tag });
}

/** PUT set or change today's office. Body: { officeId }. Needs presence in the office today. */
export async function PUT(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const officeId = readRequiredString(parsed.body, "officeId");
  if (!officeId) return badRequest("Choose an office");

  const result = await setTodayOfficeTag(session.user.id, officeId, session.timezone);
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, dayKey: result.dayKey, officeId: result.officeId });
}

/** DELETE clear today's office so the base office applies again. */
export async function DELETE() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const result = await clearTodayOfficeTag(session.user.id, session.timezone);
  return NextResponse.json({ ok: true, removed: result.removed });
}
