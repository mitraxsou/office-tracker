import { NextResponse } from "next/server";
import {
  parseOfficeRequestStatus,
  requirePlannerAdmin,
} from "@/lib/planner/admin-api-helpers";
import { badRequest } from "@/lib/planner/api-helpers";
import { listOfficeRequests } from "@/lib/planner/office-service";

/** GET ?status=open|approved|rejected|all (default open). */
export async function GET(request: Request) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const status = parseOfficeRequestStatus(new URL(request.url).searchParams.get("status"));
  if (!status.ok) return badRequest(status.error);

  const requests = await listOfficeRequests(status.status);
  return NextResponse.json({ status: status.status, requests });
}
