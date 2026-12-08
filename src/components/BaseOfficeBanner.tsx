import Link from "next/link";
import { needsBaseOffice } from "@/lib/planner/base-office-service";

type Props = {
  userId: string;
  timezone: string;
};

/**
 * Asks the user to pick a base office. Renders nothing when the user has one, when no active
 * office exists yet, or when the planner tables are not available.
 */
export async function BaseOfficeBanner({ userId, timezone }: Props) {
  let show = false;
  try {
    show = await needsBaseOffice(userId, timezone);
  } catch (err) {
    console.error("[base-office-banner] Could not check base office", err);
  }
  if (!show) return null;

  return (
    <div className="rounded-lg border border-[var(--pwc-orange)]/40 bg-[var(--pwc-orange-muted)] px-4 py-3 text-sm">
      <span className="font-medium">Pick your base office.</span>{" "}
      <span className="text-muted">
        Wi-Fi cannot tell which office you are in, so it is used for your points and plans.
      </span>{" "}
      <Link href="/settings#base-office" className="text-accent hover:underline">
        Choose base office
      </Link>
    </div>
  );
}
