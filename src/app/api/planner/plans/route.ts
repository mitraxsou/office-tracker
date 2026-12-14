import { NextResponse } from "next/server";
import { currentMonthKey } from "@/lib/month-range";
import {
  badRequest,
  parseMonthParam,
  readEntriesArray,
  readJsonObject,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import {
  deletePlanEntries,
  editableMonthKeysForUser,
  listPlanEntriesForMonth,
  replaceDayPlan,
} from "@/lib/planner/plan-service";
import { isValidDayKey } from "@/lib/planner/plan-validation";

/** GET ?month=YYYY-MM lists the user's explicit plan entries for that month. */
export async function GET(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const url = new URL(request.url);
  const month = parseMonthParam(
    url.searchParams.get("month"),
    currentMonthKey(session.timezone),
  );
  if (!month.ok) return badRequest(month.error);

  const result = await listPlanEntriesForMonth(session.user.id, month.month);
  if (!result.ok) return serviceFailure(result);

  const [currentMonth, nextMonth] = editableMonthKeysForUser(session.timezone);
  return NextResponse.json({
    month: month.month,
    entries: result.entries,
    editableMonths: [currentMonth, nextMonth],
  });
}

/** PUT replaces one day. Body: { dayKey, entries: [{ officeId, slot, startTime, endTime, note }] }. */
export async function PUT(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  if (!isValidDayKey(parsed.body.dayKey)) {
    return badRequest("Day must be a date in YYYY-MM-DD format");
  }
  const entries = readEntriesArray(parsed.body);
  if (!entries.ok) return badRequest(entries.error);

  const result = await replaceDayPlan({
    userId: session.user.id,
    timezone: session.timezone,
    dayKey: parsed.body.dayKey,
    entries: entries.entries,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, dayKey: parsed.body.dayKey, entries: result.entries });
}

/** DELETE ?dayKey=YYYY-MM-DD[&officeId=...] clears a day, or one office on that day. */
export async function DELETE(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const url = new URL(request.url);
  const dayKey = url.searchParams.get("dayKey");
  if (!isValidDayKey(dayKey)) {
    return badRequest("Day must be a date in YYYY-MM-DD format");
  }
  const officeId = url.searchParams.get("officeId")?.trim() || undefined;

  const result = await deletePlanEntries({
    userId: session.user.id,
    timezone: session.timezone,
    dayKey,
    officeId,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, dayKey, deleted: result.deleted });
}
