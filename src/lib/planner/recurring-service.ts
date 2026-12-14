/**
 * Recurring "go-to day" rules (weekday 0 to 6, Sunday 0) and day plan resolution.
 * Plans are resolved, not copied: nothing is written each month.
 */
import { prisma } from "../db";
import {
  isPlanSlot,
  isValidWeekday,
  validateTimeRange,
  type PlanSlot,
} from "./plan-validation";
import {
  resolveDayPlan,
  type ExplicitPlanRow,
  type RecurringRuleRow,
  type ResolvedDayPlan,
} from "./resolve-plan";
import type { ServiceResult } from "./office-service";
import { effectivePointsPerDay } from "./office-points";

export type RecurringRule = {
  id: string;
  weekday: number;
  officeId: string;
  officeName: string;
  locationName: string;
  pointsPerDay: number;
  slot: string;
  startTime: string | null;
  endTime: string | null;
};

function fail(error: string, status = 400): { ok: false; error: string; status: number } {
  return { ok: false, error, status };
}

const ruleSelect = {
  id: true,
  weekday: true,
  officeId: true,
  slot: true,
  startTime: true,
  endTime: true,
  office: {
    select: {
      name: true,
      pointsPerDay: true,
      location: { select: { name: true, pointsPerDay: true } },
    },
  },
} as const;

type RuleDbRow = {
  id: string;
  weekday: number;
  officeId: string;
  slot: string;
  startTime: string | null;
  endTime: string | null;
  office: { name: string; pointsPerDay: number | null; location: { name: string; pointsPerDay: number } };
};

function toRule(row: RuleDbRow): RecurringRule {
  return {
    id: row.id,
    weekday: row.weekday,
    officeId: row.officeId,
    officeName: row.office.name,
    locationName: row.office.location.name,
    pointsPerDay: effectivePointsPerDay(row.office),
    slot: row.slot,
    startTime: row.startTime,
    endTime: row.endTime,
  };
}

export async function listRecurringRules(userId: string): Promise<RecurringRule[]> {
  const rows = await prisma.recurringPlanRule.findMany({
    where: { userId },
    orderBy: [{ weekday: "asc" }, { createdAt: "asc" }],
    select: ruleSelect,
  });
  return rows.map(toRule);
}

export async function upsertRecurringRule(params: {
  userId: string;
  weekday: unknown;
  officeId: unknown;
  slot?: unknown;
  startTime?: unknown;
  endTime?: unknown;
}): Promise<ServiceResult<{ rule: RecurringRule }>> {
  if (!isValidWeekday(params.weekday)) {
    return fail("Weekday must be a number from 0 (Sunday) to 6 (Saturday)");
  }
  const officeId = typeof params.officeId === "string" ? params.officeId.trim() : "";
  if (!officeId) return fail("Choose an office");

  const slotRaw =
    params.slot === undefined || params.slot === null || params.slot === "" ? "any" : params.slot;
  if (!isPlanSlot(slotRaw)) {
    return fail("Slot must be morning, afternoon, evening, night, custom or any");
  }
  const slot: PlanSlot = slotRaw;
  const range = validateTimeRange(slot, params.startTime, params.endTime);
  if (!range.ok) return fail(range.error);

  const office = await prisma.office.findFirst({
    where: { id: officeId, active: true, location: { active: true } },
    select: { id: true },
  });
  if (!office) return fail("That office is not available");

  const weekday = params.weekday;
  const data = { slot, startTime: range.value.startTime, endTime: range.value.endTime };
  const row = await prisma.recurringPlanRule.upsert({
    where: { userId_weekday_officeId: { userId: params.userId, weekday, officeId } },
    create: { userId: params.userId, weekday, officeId, ...data },
    update: data,
    select: ruleSelect,
  });
  return { ok: true, rule: toRule(row) };
}

/** Delete one rule by id (owner only), or every rule for a weekday. */
export async function deleteRecurringRule(params: {
  userId: string;
  ruleId?: string;
  weekday?: number;
}): Promise<ServiceResult<{ deleted: number }>> {
  if (params.ruleId) {
    const result = await prisma.recurringPlanRule.deleteMany({
      where: { id: params.ruleId, userId: params.userId },
    });
    if (result.count === 0) return fail("Rule not found", 404);
    return { ok: true, deleted: result.count };
  }
  if (params.weekday !== undefined) {
    if (!isValidWeekday(params.weekday)) return fail("Weekday must be a number from 0 to 6");
    const result = await prisma.recurringPlanRule.deleteMany({
      where: { userId: params.userId, weekday: params.weekday },
    });
    return { ok: true, deleted: result.count };
  }
  return fail("Provide a rule id or a weekday");
}

/**
 * Plan for one day: the explicit OfficePlan entries if any (a skip row means no plan and
 * suppresses the recurring rule), else the recurring rules for that weekday.
 */
export async function resolvePlanForDay(userId: string, dayKey: string): Promise<ResolvedDayPlan> {
  const plans = await resolvePlansForDays(userId, [dayKey]);
  return plans.get(dayKey) ?? { dayKey, source: "none", entries: [] };
}

/** Resolve many days with two queries. */
export async function resolvePlansForDays(
  userId: string,
  dayKeys: readonly string[],
): Promise<Map<string, ResolvedDayPlan>> {
  const result = new Map<string, ResolvedDayPlan>();
  if (dayKeys.length === 0) return result;

  const [explicit, rules] = await Promise.all([
    prisma.officePlan.findMany({
      where: { userId, dayKey: { in: [...dayKeys] } },
      orderBy: { createdAt: "asc" },
      select: {
        dayKey: true,
        officeId: true,
        slot: true,
        startTime: true,
        endTime: true,
        note: true,
        skip: true,
      },
    }),
    prisma.recurringPlanRule.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { weekday: true, officeId: true, slot: true, startTime: true, endTime: true },
    }),
  ]);

  const explicitRows: ExplicitPlanRow[] = explicit;
  const ruleRows: RecurringRuleRow[] = rules;
  for (const dayKey of dayKeys) {
    result.set(dayKey, resolveDayPlan(dayKey, explicitRows, ruleRows));
  }
  return result;
}
