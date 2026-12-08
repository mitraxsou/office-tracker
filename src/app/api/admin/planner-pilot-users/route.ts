import { NextResponse } from "next/server";
import { requirePlannerAdmin } from "@/lib/planner/admin-api-helpers";
import {
  badRequest,
  readJsonObject,
  readRequiredString,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import { addPilotUser, listPilotUsers } from "@/lib/planner/pilot-service";

/** GET the planner pilot list. */
export async function GET() {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const users = await listPilotUsers();
  return NextResponse.json({ users });
}

/** POST add a pilot user. Body: { email } or { userId }. */
export async function POST(request: Request) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const email = readRequiredString(parsed.body, "email");
  const userId = readRequiredString(parsed.body, "userId");
  if (!email && !userId) return badRequest("Provide a user id or email");

  const result = await addPilotUser({
    adminId: auth.admin.id,
    userId: userId ?? undefined,
    email: email ?? undefined,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({
    ok: true,
    userId: result.userId,
    alreadyPilot: result.alreadyPilot,
  });
}
