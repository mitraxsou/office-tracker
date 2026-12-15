import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getUserHoursTarget } from "@/lib/app-config";
import { getUserDayDetail } from "@/lib/day-detail";
import { isValidMarkDayKey } from "@/lib/manual-visit-requests";
import { isFutureDayKey } from "@/lib/timezone-dates";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const day = new URL(request.url).searchParams.get("day")?.trim() ?? "";
  if (!isValidMarkDayKey(day)) {
    return NextResponse.json({ error: "Invalid day" }, { status: 400 });
  }
  if (isFutureDayKey(day, user.timezone)) {
    return NextResponse.json({ error: "Cannot open a future day" }, { status: 400 });
  }

  const hoursTarget = await getUserHoursTarget(user);
  const detail = await getUserDayDetail(user.id, user.timezone, day, hoursTarget);
  return NextResponse.json({ detail, timezone: user.timezone });
}
