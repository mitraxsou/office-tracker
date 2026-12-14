import { NextResponse } from "next/server";
import {
  badRequest,
  parseWeekdayParam,
  readJsonObject,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import {
  deleteRecurringRule,
  listRecurringRules,
  upsertRecurringRule,
} from "@/lib/planner/recurring-service";

/** GET the user's go-to day rules. */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const rules = await listRecurringRules(session.user.id);
  return NextResponse.json({ rules });
}

/** PUT one rule. Body: { weekday, officeId, slot?, startTime?, endTime? }. */
export async function PUT(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const result = await upsertRecurringRule({
    userId: session.user.id,
    weekday: parsed.body.weekday,
    officeId: parsed.body.officeId,
    slot: parsed.body.slot,
    startTime: parsed.body.startTime,
    endTime: parsed.body.endTime,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, rule: result.rule });
}

/** DELETE ?ruleId=... removes one rule, or ?weekday=0..6 removes every rule for that weekday. */
export async function DELETE(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const url = new URL(request.url);
  const ruleId = url.searchParams.get("ruleId")?.trim() || undefined;
  const weekday = parseWeekdayParam(url.searchParams.get("weekday"));
  if (!weekday.ok) return badRequest(weekday.error);
  if (!ruleId && weekday.weekday === null) {
    return badRequest("Provide a rule id or a weekday");
  }

  const result = await deleteRecurringRule({
    userId: session.user.id,
    ruleId,
    weekday: weekday.weekday ?? undefined,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, deleted: result.deleted });
}
