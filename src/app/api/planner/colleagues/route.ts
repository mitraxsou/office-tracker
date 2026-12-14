import { NextResponse } from "next/server";
import { badRequest, maskEmail, requirePlannerUser } from "@/lib/planner/api-helpers";
import {
  MIN_COLLEAGUE_QUERY_LENGTH,
  searchActiveUsers,
} from "@/lib/planner/subscription-service";

/**
 * GET ?q=... searches active colleagues by name or email (2 or more characters).
 * Email is returned in full only for people the viewer already follows.
 */
export async function GET(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < MIN_COLLEAGUE_QUERY_LENGTH) {
    return badRequest(`Type at least ${MIN_COLLEAGUE_QUERY_LENGTH} characters to search`);
  }

  const found = await searchActiveUsers(session.user.id, q);
  const results = found.map((person) => ({
    userId: person.userId,
    name: person.name,
    email: person.following ? person.email : maskEmail(person.email),
    following: person.following,
    canFollow: person.canFollow,
  }));
  return NextResponse.json({ results });
}
