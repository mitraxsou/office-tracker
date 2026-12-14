import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { requestNewOffice } from "@/lib/planner/office-service";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { name?: unknown; locationName?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const result = await requestNewOffice({
    userId: user.id,
    name: body.name,
    locationName: body.locationName,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true, requestId: result.request.id });
}
