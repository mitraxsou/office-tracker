import { timingSafeEqual } from "node:crypto";

export type PresenceSyncAuthResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; error: string };

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Auth for the Office Presence nightly pull. Uses its own secret (PRESENCE_SYNC_SECRET),
 * separate from CRON_SECRET, so the Office Presence side never holds the Tracker cron key.
 */
export function authorizePresenceSyncRequest(request: Request): PresenceSyncAuthResult {
  const secret = process.env.PRESENCE_SYNC_SECRET?.trim();
  if (!secret) {
    return { ok: false, status: 503, error: "PRESENCE_SYNC_SECRET not configured" };
  }

  const header = request.headers.get("authorization") ?? "";
  if (!safeEqual(header, `Bearer ${secret}`)) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  return { ok: true };
}
