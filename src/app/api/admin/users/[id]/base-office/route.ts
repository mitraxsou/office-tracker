import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { listActiveLocationGroups } from "@/lib/planner/office-service";
import { getCurrentBaseOffice, setBaseOffice } from "@/lib/planner/base-office-service";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const target = await prisma.user.findUnique({
    where: { id },
    select: { id: true, timezone: true },
  });
  if (!target) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const [current, locations] = await Promise.all([
    getCurrentBaseOffice(target.id, target.timezone),
    listActiveLocationGroups(),
  ]);
  return NextResponse.json({ current, locations });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  let body: { officeId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (typeof body.officeId !== "string") {
    return NextResponse.json({ error: "Choose a base office" }, { status: 400 });
  }

  const target = await prisma.user.findUnique({
    where: { id },
    select: { id: true, timezone: true },
  });
  if (!target) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const result = await setBaseOffice(target.id, body.officeId, "admin", admin.id, target.timezone);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  const current = await getCurrentBaseOffice(target.id, target.timezone);
  return NextResponse.json({ ok: true, changed: result.changed, current });
}
