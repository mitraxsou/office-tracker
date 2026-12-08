"use client";

import { useCallback, useEffect, useState } from "react";
import {
  parseDigestSummary,
  plannerFetch,
  type DigestResponse,
  type DigestSummary,
} from "@/components/planner/planner-shared";

type Prefs = {
  shareMyPlans: boolean;
  allowFollowers: boolean;
  digestEnabled: boolean;
  arrivalAlerts: boolean;
  digestChannel: "app" | "teams" | "both";
};

type ToggleKey = "arrivalAlerts" | "digestEnabled" | "shareMyPlans" | "allowFollowers";

const TOGGLES: Array<{ key: ToggleKey; label: string; help: string }> = [
  {
    key: "arrivalAlerts",
    label: "Alert me when a colleague arrives",
    help: "For people you follow. Sent once a day, when they are first seen in the office.",
  },
  {
    key: "digestEnabled",
    label: "Send me the daily digest",
    help: "A summary of tomorrow, built each evening from plans shared with you.",
  },
  {
    key: "shareMyPlans",
    label: "Share my plans",
    help: "Followers and location subscribers can see the days and offices you plan. Off hides them all.",
  },
  {
    key: "allowFollowers",
    label: "Let colleagues follow me",
    help: "Turning this off removes everyone who follows you now.",
  },
];

const CHANNELS: Array<{ value: Prefs["digestChannel"]; label: string }> = [
  { value: "app", label: "In the app" },
  { value: "teams", label: "Teams" },
  { value: "both", label: "App and Teams" },
];

export function DigestTab() {
  const [digest, setDigest] = useState<DigestSummary | null>(null);
  const [digestLoaded, setDigestLoaded] = useState(false);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [digestRes, prefsRes] = await Promise.all([
      plannerFetch<DigestResponse>("/api/planner/digest"),
      plannerFetch<{ prefs: Prefs }>("/api/planner/prefs"),
    ]);
    if (digestRes.ok) {
      setDigest(digestRes.data.digest ? parseDigestSummary(digestRes.data.digest.summary) : null);
    }
    setDigestLoaded(true);
    if (prefsRes.ok) setPrefs(prefsRes.data.prefs);
    const failed = [digestRes, prefsRes].find((res) => !res.ok);
    setError(failed && !failed.ok ? failed.error : null);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function updatePref(patch: Partial<Prefs>) {
    if (!prefs) return;
    const previous = prefs;
    setPrefs({ ...prefs, ...patch });
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      const result = await plannerFetch<{ prefs: Prefs; removedFollowers?: number }>(
        "/api/planner/prefs",
        { method: "PATCH", body: patch },
      );
      if (!result.ok) {
        setPrefs(previous);
        setError(result.error);
        return;
      }
      setPrefs(result.data.prefs);
      const removed = result.data.removedFollowers ?? 0;
      if (removed > 0) {
        setNote(
          removed === 1
            ? "1 person no longer follows you."
            : `${removed} people no longer follow you.`,
        );
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-lg border border-[var(--pwc-orange)]/40 bg-[var(--pwc-orange-muted)] px-4 py-3 text-sm">
          {error}
        </p>
      )}

      <section aria-labelledby="digest-heading" className="card card-brand card-wash p-4 sm:p-5">
        <h2 id="digest-heading" className="text-lg font-medium">
          {digest?.dayLabel ? `Tomorrow, ${digest.dayLabel}` : "Tomorrow"}
        </h2>
        {!digestLoaded && <p className="mt-2 text-sm text-muted">Loading...</p>}
        {digestLoaded && !digest && (
          <div className="mt-2 space-y-1 text-sm">
            <p>Nobody planned yet.</p>
            <p className="text-xs text-muted">
              The digest is built each evening from the plans of people you follow and the locations you
              subscribed to. Follow a colleague or subscribe to a location on the Colleagues tab.
            </p>
          </div>
        )}
        {digest && (
          <div className="mt-2 space-y-3">
            <p className="text-sm font-medium">{digest.headline}</p>
            {digest.recommendedWindow && (
              <p className="text-sm">
                <span className="text-muted">Recommended window: </span>
                <span className="font-medium text-accent">
                  {digest.recommendedWindow.start} to {digest.recommendedWindow.end}
                </span>
              </p>
            )}
            {digest.bullets.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
                {digest.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted">Generated from plans shared by colleagues.</p>
          </div>
        )}
      </section>

      <section aria-labelledby="prefs-heading" className="card p-4 sm:p-5">
        <h2 id="prefs-heading" className="text-lg font-medium">
          Alerts and privacy
        </h2>
        {!prefs && !error && <p className="mt-2 text-sm text-muted">Loading...</p>}
        {prefs && (
          <div className="mt-3 space-y-4">
            {TOGGLES.map((toggle) => {
              const id = `pref-${toggle.key}`;
              return (
                <div key={toggle.key} className="flex items-start gap-3">
                  <input
                    id={id}
                    type="checkbox"
                    checked={prefs[toggle.key]}
                    disabled={saving}
                    onChange={(e) => void updatePref({ [toggle.key]: e.target.checked })}
                    className="mt-1 h-4 w-4 shrink-0"
                  />
                  <label htmlFor={id} className="min-w-0 text-sm">
                    <span className="font-medium">{toggle.label}</span>
                    <span className="block text-xs text-muted">{toggle.help}</span>
                  </label>
                </div>
              );
            })}

            <fieldset className="border-0 p-0">
              <legend className="text-sm font-medium">Send the digest to</legend>
              <div role="radiogroup" aria-label="Digest channel" className="mt-2 flex flex-wrap gap-1.5">
                {CHANNELS.map((channel) => {
                  const active = prefs.digestChannel === channel.value;
                  return (
                    <button
                      key={channel.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={saving || !prefs.digestEnabled}
                      onClick={() => void updatePref({ digestChannel: channel.value })}
                      className={`rounded-full border px-3 py-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pwc-orange)] disabled:opacity-50 ${
                        active
                          ? "border-[var(--pwc-orange)] bg-[var(--pwc-orange-muted)] text-accent"
                          : "border-[var(--border)] text-muted hover:border-[var(--pwc-orange)]"
                      }`}
                    >
                      {channel.label}
                    </button>
                  );
                })}
              </div>
              {!prefs.digestEnabled && (
                <p className="mt-1 text-xs text-muted">Turn on the daily digest to choose a channel.</p>
              )}
            </fieldset>

            {note && (
              <p role="status" className="text-sm text-green-500">
                {note}
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
