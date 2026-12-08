import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listActiveLocationGroups } from "@/lib/planner/office-service";
import { getCurrentBaseOffice, setBaseOffice } from "@/lib/planner/base-office-service";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [current, locations] = await Promise.all([
    getCurrentBaseOffice(user.id, user.timezone),
    listActiveLocationGroups(),
  ]);
  return NextResponse.json({ current, locations });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { officeId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (typeof body.officeId !== "string") {
    return NextResponse.json({ error: "Choose a base office" }, { status: 400 });
  }

  const result = await setBaseOffice(user.id, body.officeId, "user", user.id, user.timezone);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  const current = await getCurrentBaseOffice(user.id, user.timezone);
  return NextResponse.json({ ok: true, changed: result.changed, current });
}
