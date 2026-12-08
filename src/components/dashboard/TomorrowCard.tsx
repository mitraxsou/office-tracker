"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  parseDigestSummary,
  plannerFetch,
  type DigestResponse,
  type DigestSummary,
} from "@/components/planner/planner-shared";

/**
 * Tomorrow's digest headline and recommended window, or "Nobody planned yet". Renders nothing
 * when the digest cannot be loaded, so a planner problem never breaks the dashboard.
 */
export function TomorrowCard() {
  const [state, setState] = useState<
    { status: "loading" } | { status: "failed" } | { status: "ready"; digest: DigestSummary | null }
  >({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const result = await plannerFetch<DigestResponse>("/api/planner/digest");
      if (cancelled) return;
      if (!result.ok) {
        setState({ status: "failed" });
        return;
      }
      setState({
        status: "ready",
        digest: result.data.digest ? parseDigestSummary(result.data.digest.summary) : null,
      });
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.status === "failed") return null;

  return (
    <section aria-labelledby="tomorrow-heading" className="card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="tomorrow-heading" className="text-sm font-medium">
          Tomorrow
        </h2>
        <Link href="/plan?tab=digest" className="text-xs text-accent hover:underline">
          Open digest
        </Link>
      </div>
      {state.status === "loading" && <p className="mt-2 text-sm text-muted">Loading...</p>}
      {state.status === "ready" && !state.digest && (
        <div className="mt-2 space-y-1 text-sm">
          <p>Nobody planned yet.</p>
          <p className="text-xs text-muted">
            <Link href="/plan" className="text-accent hover:underline">
              Plan your days
            </Link>{" "}
            or follow a colleague to see who is coming.
          </p>
        </div>
      )}
      {state.status === "ready" && state.digest && (
        <div className="mt-2 space-y-1 text-sm">
          <p>{state.digest.headline}</p>
          {state.digest.recommendedWindow && (
            <p className="text-xs text-muted">
              Recommended window:{" "}
              <span className="font-medium text-accent">
                {state.digest.recommendedWindow.start} to {state.digest.recommendedWindow.end}
              </span>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
