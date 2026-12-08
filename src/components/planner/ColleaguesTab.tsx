"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatSlotLabel, plannerFetch } from "@/components/planner/planner-shared";
import {
  addDaysToKey,
  formatDayKeyLong,
  formatDayKeyShort,
} from "@/lib/planner/calendar-selection";
import {
  selectableLocationGroups,
  type OfficeLocationGroup,
} from "@/lib/planner/office-validation";

type SearchResult = {
  userId: string;
  name: string | null;
  email: string;
  following: boolean;
  canFollow: boolean;
};

type FollowedPerson = {
  userId: string;
  name: string | null;
  email: string;
  plansVisible: boolean;
};

type ComingEntry = {
  officeId: string;
  officeName: string;
  locationName: string;
  slot: string;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
};

type ComingPerson = {
  userId: string;
  name: string;
  email?: string;
  followed: boolean;
  source: "explicit" | "recurring";
  entries: ComingEntry[];
};

type ComingDay = { dayKey: string; people: ComingPerson[] };

type WhoIsComing = {
  days: ComingDay[];
  followingCount: number;
  subscribedLocationCount: number;
};

const MIN_QUERY = 2;

type Props = {
  groups: OfficeLocationGroup[];
  todayKey: string;
};

function dayHeading(dayKey: string, todayKey: string): string {
  if (dayKey === todayKey) return `Today, ${formatDayKeyShort(dayKey)}`;
  if (dayKey === addDaysToKey(todayKey, 1)) return `Tomorrow, ${formatDayKeyShort(dayKey)}`;
  return formatDayKeyLong(dayKey).replace(/ \d{4}$/, "");
}

export function ColleaguesTab({ groups, todayKey }: Props) {
  const locations = useMemo(() => selectableLocationGroups(groups), [groups]);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [following, setFollowing] = useState<FollowedPerson[]>([]);
  const [subscribedIds, setSubscribedIds] = useState<string[]>([]);
  const [coming, setComing] = useState<WhoIsComing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadCommon = useCallback(async () => {
    const [followRes, subsRes, comingRes] = await Promise.all([
      plannerFetch<{ following: FollowedPerson[] }>("/api/planner/follow"),
      plannerFetch<{ locationIds: string[] }>("/api/planner/location-subscriptions"),
      plannerFetch<WhoIsComing>("/api/planner/who-is-coming"),
    ]);
    if (followRes.ok) setFollowing(followRes.data.following);
    if (subsRes.ok) setSubscribedIds(subsRes.data.locationIds);
    if (comingRes.ok) setComing(comingRes.data);
    const failed = [followRes, subsRes, comingRes].find((res) => !res.ok);
    setLoadError(failed && !failed.ok ? failed.error : null);
  }, []);

  useEffect(() => {
    void loadCommon();
  }, [loadCommon]);

  const reloadComing = useCallback(async () => {
    const [followRes, comingRes] = await Promise.all([
      plannerFetch<{ following: FollowedPerson[] }>("/api/planner/follow"),
      plannerFetch<WhoIsComing>("/api/planner/who-is-coming"),
    ]);
    if (followRes.ok) setFollowing(followRes.data.following);
    if (comingRes.ok) setComing(comingRes.data);
  }, []);

  // Debounced search. Fewer than 2 characters never calls the API.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY) {
      setResults([]);
      setSearchError(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(async () => {
      const result = await plannerFetch<{ results: SearchResult[] }>(
        `/api/planner/colleagues?q=${encodeURIComponent(trimmed)}`,
      );
      setSearching(false);
      if (!result.ok) {
        setSearchError(result.error);
        setResults([]);
        return;
      }
      setSearchError(null);
      setResults(result.data.results);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  async function toggleFollow(userId: string, currentlyFollowing: boolean) {
    setBusyId(userId);
    setActionError(null);
    try {
      const result = currentlyFollowing
        ? await plannerFetch(`/api/planner/follow?userId=${encodeURIComponent(userId)}`, {
            method: "DELETE",
          })
        : await plannerFetch("/api/planner/follow", { method: "POST", body: { userId } });
      if (!result.ok) {
        setActionError(result.error);
        return;
      }
      setResults((current) =>
        current.map((row) => (row.userId === userId ? { ...row, following: !currentlyFollowing } : row)),
      );
      await reloadComing();
    } finally {
      setBusyId(null);
    }
  }

  async function toggleLocation(locationId: string, subscribed: boolean) {
    setBusyId(locationId);
    setActionError(null);
    try {
      const result = subscribed
        ? await plannerFetch(`/api/planner/location-subscriptions?locationId=${encodeURIComponent(locationId)}`, {
            method: "DELETE",
          })
        : await plannerFetch("/api/planner/location-subscriptions", {
            method: "PUT",
            body: { locationId },
          });
      if (!result.ok) {
        setActionError(result.error);
        return;
      }
      setSubscribedIds((current) =>
        subscribed ? current.filter((id) => id !== locationId) : [...current, locationId],
      );
      await reloadComing();
    } finally {
      setBusyId(null);
    }
  }

  const daysWithPeople = coming?.days.filter((day) => day.people.length > 0) ?? [];
  const nothingFollowed =
    coming !== null && coming.followingCount === 0 && coming.subscribedLocationCount === 0;

  return (
    <div className="space-y-4">
      {loadError && (
        <p role="alert" className="rounded-lg border border-[var(--pwc-orange)]/40 bg-[var(--pwc-orange-muted)] px-4 py-3 text-sm">
          {loadError}
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-sm text-red-400">
          {actionError}
        </p>
      )}

      <section aria-labelledby="locations-heading" className="card p-4 sm:p-5">
        <h2 id="locations-heading" className="text-lg font-medium">
          Locations
        </h2>
        <p className="mt-1 text-xs text-muted">
          Subscribe to a location to see everyone planning to be there, and to get them in your daily digest.
        </p>
        {locations.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No locations are set up yet.</p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {locations.map((location) => {
              const subscribed = subscribedIds.includes(location.id);
              return (
                <button
                  key={location.id}
                  type="button"
                  aria-pressed={subscribed}
                  aria-label={`${subscribed ? "Unsubscribe from" : "Subscribe to"} ${location.name}`}
                  disabled={busyId === location.id}
                  onClick={() => void toggleLocation(location.id, subscribed)}
                  className={`rounded-full border px-3 py-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pwc-orange)] disabled:opacity-50 ${
                    subscribed
                      ? "border-[var(--pwc-orange)] bg-[var(--pwc-orange-muted)] text-accent"
                      : "border-[var(--border)] text-muted hover:border-[var(--pwc-orange)]"
                  }`}
                >
                  {location.name}
                  {subscribed ? " (subscribed)" : ""}
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="follow-heading" className="card p-4 sm:p-5">
        <h2 id="follow-heading" className="text-lg font-medium">
          Follow colleagues
        </h2>
        <p className="mt-1 text-xs text-muted">
          You see the days people plan to be in the office. They can turn sharing off at any time.
        </p>

        <label htmlFor="colleague-search" className="mt-3 block text-sm text-muted">
          Search by name or email
        </label>
        <input
          id="colleague-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type at least 2 characters"
          autoComplete="off"
          className="mt-1 w-full max-w-md rounded-lg border px-3 py-2 text-sm"
        />
        {query.trim().length > 0 && query.trim().length < MIN_QUERY && (
          <p className="mt-1 text-xs text-muted">Type at least {MIN_QUERY} characters to search.</p>
        )}
        {searchError && (
          <p role="alert" className="mt-2 text-sm text-red-400">
            {searchError}
          </p>
        )}
        {searching && <p className="mt-2 text-xs text-muted">Searching...</p>}
        {!searching && query.trim().length >= MIN_QUERY && !searchError && results.length === 0 && (
          <p className="mt-2 text-sm text-muted">No colleagues found.</p>
        )}
        {results.length > 0 && (
          <ul className="mt-3 divide-y divide-[var(--border)]" aria-label="Search results">
            {results.map((person) => (
              <li key={person.userId} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{person.name ?? person.email}</p>
                  {person.name && <p className="truncate text-xs text-muted">{person.email}</p>}
                  {!person.canFollow && !person.following && (
                    <p className="text-xs text-muted">Not accepting followers</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busyId === person.userId || (!person.canFollow && !person.following)}
                  aria-pressed={person.following}
                  aria-label={`${person.following ? "Unfollow" : "Follow"} ${person.name ?? "this colleague"}`}
                  onClick={() => void toggleFollow(person.userId, person.following)}
                  className={`${person.following ? "btn-secondary" : "btn-primary"} shrink-0 px-3 py-1.5 text-sm disabled:opacity-50`}
                >
                  {person.following ? "Unfollow" : "Follow"}
                </button>
              </li>
            ))}
          </ul>
        )}

        <h3 className="mt-5 text-sm font-medium">People you follow</h3>
        {following.length === 0 ? (
          <p className="mt-1 text-sm text-muted">You are not following anyone yet.</p>
        ) : (
          <ul className="mt-1 divide-y divide-[var(--border)]" aria-label="People you follow">
            {following.map((person) => (
              <li key={person.userId} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm">{person.name ?? person.email}</p>
                  {!person.plansVisible && (
                    <p className="text-xs text-muted">Not sharing plans right now</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busyId === person.userId}
                  aria-label={`Unfollow ${person.name ?? person.email}`}
                  onClick={() => void toggleFollow(person.userId, true)}
                  className="btn-secondary shrink-0 px-3 py-1.5 text-sm disabled:opacity-50"
                >
                  Unfollow
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="coming-heading" className="card p-4 sm:p-5">
        <h2 id="coming-heading" className="text-lg font-medium">
          Who is coming
        </h2>
        <p className="mt-1 text-xs text-muted">
          The next 7 days, for people you follow and the locations you subscribed to. Others show a first
          name only.
        </p>
        {coming === null && !loadError && <p className="mt-3 text-sm text-muted">Loading...</p>}
        {nothingFollowed && (
          <p className="mt-3 text-sm text-muted">
            Follow a colleague or subscribe to a location to see who is coming.
          </p>
        )}
        {coming !== null && !nothingFollowed && daysWithPeople.length === 0 && (
          <p className="mt-3 text-sm text-muted">Nobody has planned a day in the next 7 days.</p>
        )}
        <div className="mt-3 space-y-4">
          {daysWithPeople.map((day) => (
            <div key={day.dayKey}>
              <h3 className="text-sm font-medium">{dayHeading(day.dayKey, todayKey)}</h3>
              <ul className="mt-1 divide-y divide-[var(--border)]">
                {day.people.map((person) => (
                  <li key={person.userId} className="py-2 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium">{person.name}</span>
                      {person.followed && <span className="text-xs text-muted">Following</span>}
                      {person.source === "recurring" && (
                        <span className="badge-pending rounded px-1.5 py-0.5 text-[10px]">Usual day</span>
                      )}
                    </div>
                    <ul className="mt-0.5 text-xs text-muted">
                      {person.entries.map((entry, index) => (
                        <li key={`${entry.officeId}-${index}`}>
                          {entry.officeName}, {formatSlotLabel(entry.slot, entry.startTime, entry.endTime)}
                          {entry.note ? `: ${entry.note}` : ""}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
