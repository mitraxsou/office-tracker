import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { addDaysToDayKey } from "@/lib/office-schedule";
import { dayKeyInTimezone } from "@/lib/timezone-dates";
import { requirePlannerUser } from "@/lib/planner/api-helpers";

function parseSummary(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/**
 * GET the viewer's digest for tomorrow, or { digest: null }. Read only: another job writes
 * PlanDigest rows.
 */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const tomorrowKey = addDaysToDayKey(dayKeyInTimezone(new Date(), session.timezone), 1);
  const row = await prisma.planDigest.findUnique({
    where: { userId_targetDayKey: { userId: session.user.id, targetDayKey: tomorrowKey } },
    select: { targetDayKey: true, summaryJson: true, provider: true, createdAt: true },
  });
  if (!row) return NextResponse.json({ digest: null });

  return NextResponse.json({
    digest: {
      targetDayKey: row.targetDayKey,
      provider: row.provider,
      createdAt: row.createdAt,
      summary: parseSummary(row.summaryJson),
    },
  });
}
