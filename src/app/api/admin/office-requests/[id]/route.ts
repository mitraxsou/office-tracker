import { NextResponse } from "next/server";
import {
  parseOfficeRequestDecision,
  requirePlannerAdmin,
} from "@/lib/planner/admin-api-helpers";
import { badRequest, readJsonObject, serviceFailure } from "@/lib/planner/api-helpers";
import { approveOfficeRequest, rejectOfficeRequest } from "@/lib/planner/office-service";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST review one office request. Body:
 * - { action: "approve", locationId | newLocation: { name, pointsPerDay }, officeName?, adminNote? }
 * - { action: "reject", adminNote? }
 */
export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const decision = parseOfficeRequestDecision(parsed.body);
  if (!decision.ok) return badRequest(decision.error);

  if (decision.decision.action === "reject") {
    const result = await rejectOfficeRequest({
      adminId: auth.admin.id,
      requestId: id,
      adminNote: decision.decision.adminNote,
    });
    if (!result.ok) return serviceFailure(result);
    return NextResponse.json({ ok: true, status: "rejected", requestId: result.requestId });
  }

  const approve = decision.decision;
  const result = await approveOfficeRequest({
    adminId: auth.admin.id,
    requestId: id,
    locationId: approve.locationId,
    newLocation: approve.newLocation,
    officeName: approve.officeName,
    adminNote: approve.adminNote,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({
    ok: true,
    status: "approved",
    requestId: result.requestId,
    office: result.office,
  });
}
