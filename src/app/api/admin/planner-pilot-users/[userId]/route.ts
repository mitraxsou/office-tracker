import { NextResponse } from "next/server";
import { requirePlannerAdmin } from "@/lib/planner/admin-api-helpers";
import { serviceFailure } from "@/lib/planner/api-helpers";
import { removePilotUser } from "@/lib/planner/pilot-service";

/** DELETE remove a user from the pilot list. Safe to repeat. */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const { userId } = await params;
  const result = await removePilotUser({ adminId: auth.admin.id, userId });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, removed: result.removed });
}
