import { NextResponse } from "next/server";
import {
  readJsonObject,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import { listUserOfficeRequests, requestNewOffice } from "@/lib/planner/office-service";

/** GET the user's own office requests, newest first. */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const requests = await listUserOfficeRequests(session.user.id);
  return NextResponse.json({ requests });
}

/** POST a new office request. Body: { name, locationName }. */
export async function POST(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const result = await requestNewOffice({
    userId: session.user.id,
    name: parsed.body.name,
    locationName: parsed.body.locationName,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, requestId: result.request.id, request: result.request });
}
