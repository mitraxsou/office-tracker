import { NextResponse } from "next/server";
import {
  badRequest,
  readJsonObject,
  readRequiredString,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import { followUser, listFollowing, unfollowUser } from "@/lib/planner/subscription-service";

/** GET the people the user follows. */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const following = await listFollowing(session.user.id);
  return NextResponse.json({ following });
}

/** POST follow a user. Body: { userId }. */
export async function POST(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const targetUserId = readRequiredString(parsed.body, "userId");
  if (!targetUserId) return badRequest("Choose a person to follow");

  const result = await followUser(session.user.id, targetUserId);
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, following: true, userId: targetUserId });
}

/** DELETE ?userId=... unfollows a user. */
export async function DELETE(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const targetUserId = new URL(request.url).searchParams.get("userId")?.trim();
  if (!targetUserId) return badRequest("Choose a person to unfollow");

  const result = await unfollowUser(session.user.id, targetUserId);
  return NextResponse.json({ ok: true, following: false, userId: targetUserId, removed: result.removed });
}
