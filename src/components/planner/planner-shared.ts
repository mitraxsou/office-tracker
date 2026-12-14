/**
 * Small helpers shared by the planner client components: typed fetch, office lookup, and
 * labels for slots and times. No React here.
 */
import { SLOT_WINDOWS } from "@/lib/planner/recommendation";
import type { OfficeLocationGroup } from "@/lib/planner/office-validation";

export type OfficeInfo = {
  id: string;
  name: string;
  locationId: string;
  locationName: string;
  pointsPerDay: number;
};

export type OfficeLookup = Record<string, OfficeInfo>;

export function buildOfficeLookup(groups: readonly OfficeLocationGroup[]): OfficeLookup {
  const lookup: OfficeLookup = {};
  for (const group of groups) {
    for (const office of group.offices) {
      lookup[office.id] = {
        id: office.id,
        name: office.name,
        locationId: group.id,
        locationName: group.name,
        pointsPerDay: office.pointsPerDay ?? group.pointsPerDay,
      };
    }
  }
  return lookup;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

/** JSON fetch against the planner API. Never throws. */
export async function plannerFetch<T>(
  url: string,
  init?: { method?: string; body?: unknown },
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const error = typeof data.error === "string" ? data.error : "Something went wrong. Try again.";
      return { ok: false, error, status: res.status };
    }
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, error: "Could not reach the server. Check your connection.", status: 0 };
  }
}

export type SlotOption = { value: string; label: string; hint: string };

export const SLOT_OPTIONS: readonly SlotOption[] = [
  { value: "morning", label: "Morning", hint: `${SLOT_WINDOWS.morning.start}-${SLOT_WINDOWS.morning.end}` },
  {
    value: "afternoon",
    label: "Afternoon",
    hint: `${SLOT_WINDOWS.afternoon.start}-${SLOT_WINDOWS.afternoon.end}`,
  },
  { value: "evening", label: "Evening", hint: `${SLOT_WINDOWS.evening.start}-${SLOT_WINDOWS.evening.end}` },
  { value: "night", label: "Night", hint: `${SLOT_WINDOWS.night.start}-${SLOT_WINDOWS.night.end}` },
  { value: "custom", label: "Custom", hint: "Set a start and end time" },
  { value: "any", label: "Any time", hint: "No time set" },
];

/** "Morning", "09:00-13:00", "Any time". */
export function formatSlotLabel(
  slot: string,
  startTime: string | null | undefined,
  endTime: string | null | undefined,
): string {
  if (startTime && endTime) return `${startTime}-${endTime}`;
  const match = SLOT_OPTIONS.find((option) => option.value === slot);
  if (!match) return "Any time";
  return match.label;
}

/** "Pune, Baner" style label for an office. */
export function formatOfficeLabel(office: OfficeInfo | undefined): string {
  if (!office) return "Unknown office";
  return office.name;
}

export function pointsLabel(points: number): string {
  return `${points} ${points === 1 ? "point" : "points"}`;
}

/** What /api/planner/digest returns inside digest.summary (the rule-based digest payload). */
export type DigestSummary = {
  headline: string;
  bullets: string[];
  recommendedWindow: { start: string; end: string } | null;
  dayLabel: string | null;
  headcount: number;
};

/** Read the digest summary defensively: the API returns it as untyped JSON. */
export function parseDigestSummary(value: unknown): DigestSummary | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.headline !== "string" || raw.headline.trim() === "") return null;
  const bullets = Array.isArray(raw.bullets)
    ? raw.bullets.filter((item): item is string => typeof item === "string")
    : [];
  let recommendedWindow: DigestSummary["recommendedWindow"] = null;
  const window = raw.recommendedWindow;
  if (window && typeof window === "object") {
    const { start, end } = window as Record<string, unknown>;
    if (typeof start === "string" && typeof end === "string") {
      recommendedWindow = { start, end };
    }
  }
  return {
    headline: raw.headline,
    bullets,
    recommendedWindow,
    dayLabel: typeof raw.dayLabel === "string" ? raw.dayLabel : null,
    headcount: typeof raw.headcount === "number" ? raw.headcount : 0,
  };
}

export type DigestResponse = {
  digest: { targetDayKey: string; summary: unknown } | null;
};
