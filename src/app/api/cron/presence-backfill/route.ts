import { NextResponse } from "next/server";
import { authorizePresenceSyncRequest } from "@/lib/presence-sync-auth";
import {
  buildPresenceBackfillCsv,
  buildPresenceBackfillRows,
} from "@/lib/presence-backfill-export";

export const maxDuration = 300;

/**
 * Nightly pull for Office Presence. GET with Authorization: Bearer $PRESENCE_SYNC_SECRET.
 * Returns the same CSV as the admin export: one row per user per office day through yesterday.
 * Never includes coordinates.
 */
export async function GET(request: Request) {
  const auth = authorizePresenceSyncRequest(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const rows = await buildPresenceBackfillRows();
    return new NextResponse(buildPresenceBackfillCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[presence-backfill] export failed", error);
    return NextResponse.json({ error: "Presence export failed" }, { status: 500 });
  }
}
