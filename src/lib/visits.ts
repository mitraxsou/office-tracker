import {
  DEFAULT_HOURS_TARGET,
  DEFAULT_TIMEZONE,
  VISIT_GAP_MS,
} from "./constants";
import {
  dayBoundsFromKey,
  dayKeyInTimezone,
  getDayBounds,
  isCurrentCalendarDay,
} from "./timezone-dates";

export { dayKeyInTimezone, getDayBounds, dayBoundsFromKey };

export type VisitPoint = {
  id: string;
  startAt: Date;
  endAt: Date | null;
  source: string;
  ssid?: string | null;
};

export type HeartbeatPoint = {
  recordedAt: Date;
  inOffice: boolean;
};

const MS_PER_HOUR = 1000 * 60 * 60;
const MS_PER_DAY = 24 * MS_PER_HOUR;
/** NEW_DAY auto reopen usually lands in the first half hour after local midnight. */
const MIDNIGHT_ROLLOVER_START_WINDOW_MS = 30 * 60 * 1000;
/** Stub visits from that reopen end well before morning (sleep shortly after midnight). */
const MIDNIGHT_ROLLOVER_END_WINDOW_MS = 3 * 60 * 60 * 1000;
/** After the stub, a multi-hour gap means sleep/away, not a short lunch. */
const MIDNIGHT_ROLLOVER_AWAY_GAP_MS = 2 * 60 * 60 * 1000;

export function visitDurationMs(visit: VisitPoint, now = new Date()): number {
  const end = visit.endAt ?? now;
  return Math.max(0, end.getTime() - visit.startAt.getTime());
}

function hasLaterReenterAfterGap(
  sorted: VisitForDaySpan[],
  visitId: string,
  afterMs: number,
): boolean {
  return sorted.some(
    (other) =>
      other.id !== visitId &&
      other.startAt.getTime() >= afterMs + MIDNIGHT_ROLLOVER_AWAY_GAP_MS,
  );
}

/**
 * Drop wifi visits whose only "Today" signal is a midnight spill when a later
 * same-day re-enter exists after a long away gap:
 * - NEW_DAY stubs that start just after local midnight, or
 * - overnight visits that started yesterday and ended shortly after midnight.
 * Today should start at the real re-enter, not 12:00 am (sleep gap must not count).
 */
export function filterMidnightRolloverStubVisits(
  visits: VisitForDaySpan[],
  dayStart: Date,
): VisitForDaySpan[] {
  if (visits.length < 2) return visits;
  const dayStartMs = dayStart.getTime();
  const earlyMorningEnd = dayStartMs + MIDNIGHT_ROLLOVER_END_WINDOW_MS;
  const sorted = [...visits].sort(
    (a, b) => a.startAt.getTime() - b.startAt.getTime(),
  );
  const dropIds = new Set<string>();

  for (const visit of sorted) {
    if (isManualSource(visit.source)) continue;
    if (!visit.endAt) continue;
    const startMs = visit.startAt.getTime();
    const endMs = visit.endAt.getTime();

    const isMidnightStub =
      startMs >= dayStartMs &&
      startMs <= dayStartMs + MIDNIGHT_ROLLOVER_START_WINDOW_MS &&
      endMs <= earlyMorningEnd;

    // Overnight carry that only spills a little past midnight before sleep.
    const isOvernightMidnightSpill =
      startMs < dayStartMs &&
      endMs >= dayStartMs &&
      endMs <= earlyMorningEnd;

    if (!isMidnightStub && !isOvernightMidnightSpill) continue;
    if (hasLaterReenterAfterGap(sorted, visit.id, endMs)) {
      dropIds.add(visit.id);
    }
  }

  if (dropIds.size === 0) return visits;
  return visits.filter((visit) => !dropIds.has(visit.id));
}

export type VisitForDaySpan = VisitPoint & {
  updatedAt?: Date;
};

export type DaySpanParams = {
  dayStart: Date;
  dayEnd: Date;
  now: Date;
  staleMs: number;
  /** Latest heartbeat overall (agent health / open visit stale detection). */
  lastHeartbeatAt: Date | null;
  /** First in-office heartbeat on this calendar day. */
  firstInOfficeHeartbeatAt?: Date | null;
  /** Last in-office heartbeat on this calendar day (implicit wifi checkout). */
  lastInOfficeHeartbeatAt?: Date | null;
};

function clipToDay(ts: number, dayStart: Date, dayEnd: Date): number | null {
  const clipped = Math.max(ts, dayStart.getTime());
  if (clipped > dayEnd.getTime()) return null;
  return clipped;
}

function isManualSource(source: string): boolean {
  return source === "manual";
}

type OfficeInterval = {
  start: number;
  end: number;
  source: string;
  closed: boolean;
};

function officeIntervalsForDay(
  visits: VisitForDaySpan[],
  params: DaySpanParams,
): Array<{ start: number; end: number }> {
  const dayVisits = filterMidnightRolloverStubVisits(visits, params.dayStart);
  const dayEndMs = params.dayEnd.getTime();
  const isCurrentDay = isCurrentCalendarDay(params.dayStart, params.dayEnd, params.now);
  // Confirmed allowlisted office only. Never fall back to any agent sync.
  const lastHb = params.lastInOfficeHeartbeatAt ?? null;
  const intervals: OfficeInterval[] = [];

  const firstHbMs = params.firstInOfficeHeartbeatAt
    ? clipToDay(params.firstInOfficeHeartbeatAt.getTime(), params.dayStart, params.dayEnd)
    : null;

  for (const visit of dayVisits) {
    // Inverted or zero-duration closed rows are not presence. Do not keep them as
    // anchors: a later in-office heartbeat would stretch 0h 0m into a phantom day.
    if (visit.endAt && visit.endAt.getTime() <= visit.startAt.getTime()) {
      continue;
    }
    if (visit.endAt === null && !isCurrentDay) {
      // Past day: open visits only count with same-day office heartbeats (Visit-backed).
      const hbEnd = lastHb ? Math.min(lastHb.getTime(), dayEndMs) : null;
      if (hbEnd === null && firstHbMs === null) continue;
      if (visit.startAt.getTime() > dayEndMs) continue;
      const start =
        firstHbMs ??
        clipToDay(visit.startAt.getTime(), params.dayStart, params.dayEnd);
      const end = hbEnd ?? firstHbMs;
      if (start === null || end === null || end < start) continue;
      intervals.push({
        start,
        end,
        source: visit.source,
        closed: false,
      });
      continue;
    }
    if (visit.endAt === null && isManualSource(visit.source) && isCurrentDay) continue;

    // Overnight / multi-day: closed visits split at timezone midnight (day1
    // through dayEnd, day2 from dayStart to checkout). Open overnight visits
    // never invent midnight without confirmed office presence today (BUG-022).
    const startedBeforeDay = visit.startAt.getTime() < params.dayStart.getTime();
    if (startedBeforeDay) {
      if (visit.endAt) {
        const clippedEnd = Math.min(visit.endAt.getTime(), dayEndMs);
        const start = params.dayStart.getTime();
        // Exact midnight checkout belongs to the previous day only.
        if (clippedEnd <= start) continue;
        // Sub-minute midnight spill must not count as a second office day.
        if (roundHoursToMinute((clippedEnd - start) / MS_PER_HOUR) === 0) continue;
        intervals.push({
          start,
          end: clippedEnd,
          source: visit.source,
          closed: true,
        });
        continue;
      }
      if (firstHbMs === null && !lastHb) continue;
      const end = effectiveVisitEnd({
        endAt: visit.endAt,
        updatedAt: visit.updatedAt ?? visit.startAt,
        startAt: visit.startAt,
        now: params.now,
        staleMs: params.staleMs,
        lastHeartbeatAt: params.lastHeartbeatAt,
        dayEnd: params.dayEnd,
      });
      const clippedEnd = Math.min(end.getTime(), dayEndMs);
      // Open carry: start at first confirmed pulse today, never invent midnight alone.
      const start = firstHbMs ?? (lastHb ? clipToDay(lastHb.getTime(), params.dayStart, params.dayEnd) : null);
      if (start === null || clippedEnd < start) continue;
      intervals.push({
        start,
        end: clippedEnd,
        source: visit.source,
        closed: false,
      });
      continue;
    }

    const end = effectiveVisitEnd({
      endAt: visit.endAt,
      updatedAt: visit.updatedAt ?? visit.startAt,
      startAt: visit.startAt,
      now: params.now,
      staleMs: params.staleMs,
      lastHeartbeatAt: params.lastHeartbeatAt,
      dayEnd: params.dayEnd,
    });
    const clippedEnd = Math.min(end.getTime(), dayEndMs);
    const start = clipToDay(visit.startAt.getTime(), params.dayStart, params.dayEnd);
    if (start === null || clippedEnd < start) continue;
    // Closed sub-minute slices (incl. midnight spill) must not become heartbeat hosts.
    if (
      visit.endAt &&
      roundHoursToMinute((clippedEnd - start) / MS_PER_HOUR) === 0
    ) {
      continue;
    }
    intervals.push({
      start,
      end: clippedEnd,
      source: visit.source,
      closed: visit.endAt !== null,
    });
  }

  const openVisit = dayVisits.find((visit) => visit.endAt === null) ?? null;
  if (openVisit && isCurrentDay) {
    const startedBeforeDay = openVisit.startAt.getTime() < params.dayStart.getTime();
    // Overnight open with no office pulse today: do not paint a phantom day span.
    if (startedBeforeDay && firstHbMs === null && !lastHb) {
      // skip
    } else {
      const end = isManualSource(openVisit.source)
        ? params.now
        : effectiveVisitEnd({
            endAt: null,
            updatedAt: openVisit.updatedAt ?? openVisit.startAt,
            startAt: openVisit.startAt,
            now: params.now,
            staleMs: params.staleMs,
            lastHeartbeatAt: params.lastHeartbeatAt,
            dayEnd: params.dayEnd,
          });
      const start = startedBeforeDay
        ? (firstHbMs ??
          (lastHb ? clipToDay(lastHb.getTime(), params.dayStart, params.dayEnd) : null))
        : clipToDay(openVisit.startAt.getTime(), params.dayStart, params.dayEnd);
      const endMs = Math.min(end.getTime(), dayEndMs);
      if (start !== null && endMs >= start) {
        intervals.push({
          start,
          end: endMs,
          source: openVisit.source,
          closed: false,
        });
      }
    }
  }

  if (lastHb) {
    const hbEnd = Math.min(lastHb.getTime(), dayEndMs);
    const host = intervals
      .filter(
        (interval) =>
          interval.start <= hbEnd &&
          !(isManualSource(interval.source) && interval.closed),
      )
      .sort((a, b) => b.start - a.start)[0];
    if (host) {
      host.end = Math.max(host.end, hbEnd);
    }
  }

  if (firstHbMs !== null) {
    const host = intervals
      .filter(
        (interval) =>
          interval.end >= firstHbMs &&
          !(isManualSource(interval.source) && interval.closed),
      )
      .sort((a, b) => a.start - b.start)[0];
    if (host && firstHbMs < host.start && host.start - firstHbMs <= params.staleMs) {
      host.start = firstHbMs;
    }
  }

  // No pulse-only invent: hours require a Visit interval (closed or open Visit-backed).

  return intervals.map(({ start, end }) => ({ start, end }));
}

/**
 * First check-in on the day from visits.
 * Closed overnight visits that checkout after midnight start at dayStart (hour split).
 * Open overnight visits that started before dayStart never invent midnight; they only
 * contribute when there is confirmed office presence today (use that pulse time).
 * Short NEW_DAY midnight stubs before a long sleep are ignored when a later
 * re-enter exists (Today starts at that enter, not 12:00 am).
 */
export function firstOfficeInMsForDay(
  visits: VisitForDaySpan[],
  params: DaySpanParams,
): number | null {
  const dayVisits = filterMidnightRolloverStubVisits(visits, params.dayStart);
  const firstHb = params.firstInOfficeHeartbeatAt ?? null;
  let firstIn: number | null = null;
  const isCurrentDay = isCurrentCalendarDay(params.dayStart, params.dayEnd, params.now);
  const dayStartMs = params.dayStart.getTime();

  for (const v of dayVisits) {
    if (v.endAt && v.endAt.getTime() <= v.startAt.getTime()) continue;
    const startedBeforeDay = v.startAt.getTime() < dayStartMs;

    if (startedBeforeDay) {
      if (v.endAt) {
        // Closed overnight: geometric midnight split for today's portion.
        if (v.endAt.getTime() <= dayStartMs) continue;
        // Ignore sub-minute spill so first-in is not midnight from a phantom slice.
        if (
          roundHoursToMinute((v.endAt.getTime() - dayStartMs) / MS_PER_HOUR) === 0
        ) {
          continue;
        }
        if (firstIn === null || dayStartMs < firstIn) firstIn = dayStartMs;
        continue;
      }
      // Open overnight: Do not clip yesterday's start to today's midnight without a pulse.
      if (!firstHb && !params.lastInOfficeHeartbeatAt) continue;
      const start = firstHb
        ? clipToDay(firstHb.getTime(), params.dayStart, params.dayEnd)
        : null;
      if (start === null) continue;
      if (firstIn === null || start < firstIn) firstIn = start;
      continue;
    }

    if (v.endAt === null && !isCurrentDay) {
      // Past open visit on its own day: use same-day office pulse start when present.
      if (!firstHb && !params.lastInOfficeHeartbeatAt) continue;
      const start =
        (firstHb
          ? clipToDay(firstHb.getTime(), params.dayStart, params.dayEnd)
          : null) ??
        clipToDay(v.startAt.getTime(), params.dayStart, params.dayEnd);
      if (start === null) continue;
      if (firstIn === null || start < firstIn) firstIn = start;
      continue;
    }
    const start = clipToDay(v.startAt.getTime(), params.dayStart, params.dayEnd);
    if (start === null) continue;
    if (firstIn === null || start < firstIn) firstIn = start;
  }

  // Pulses alone never invent a check-in; they may only adjust an existing Visit start.
  if (firstHb && firstIn !== null) {
    const hbStart = clipToDay(firstHb.getTime(), params.dayStart, params.dayEnd);
    if (hbStart !== null && hbStart < firstIn && firstIn - hbStart <= params.staleMs) {
      firstIn = hbStart;
    }
  }

  return firstIn;
}

function firstLastMsFromIntervals(
  intervals: Array<{ start: number; end: number }>,
): number {
  if (intervals.length === 0) return 0;
  let firstIn = intervals[0].start;
  let lastOut = intervals[0].end;
  for (const interval of intervals) {
    if (interval.start < firstIn) firstIn = interval.start;
    if (interval.end > lastOut) lastOut = interval.end;
  }
  return Math.max(0, lastOut - firstIn);
}

/**
 * While still in office, stretch last-out to the page clock so the user
 * can see remaining time until the 5h target. Does not change stored hours.
 */
export function liveOfficeMsForDay(
  visits: VisitForDaySpan[],
  params: DaySpanParams,
  inOfficeNow: boolean,
): number {
  const intervals = officeIntervalsForDay(visits, params);
  if (
    inOfficeNow &&
    isCurrentCalendarDay(params.dayStart, params.dayEnd, params.now)
  ) {
    const nowMs = Math.min(params.now.getTime(), params.dayEnd.getTime());
    const last = [...intervals].sort((a, b) => b.end - a.end)[0];
    if (last) {
      last.end = Math.max(last.end, nowMs);
    } else {
      const firstIn = firstOfficeInMsForDay(visits, params);
      if (firstIn !== null && nowMs >= firstIn) {
        intervals.push({ start: firstIn, end: nowMs });
      }
    }
  }
  return Math.min(firstLastMsFromIntervals(intervals), MS_PER_DAY);
}

/**
 * Daily total: first check-in to last check-out (gaps between visits count).
 * Closed manual visits keep their own endAt and are not stretched by agent syncs.
 * A later confirmed office snapshot can extend a wifi session. A stray early
 * pulse does not open a day-long span. Capped at 24 hours.
 */
export function daySpanMsForDay(
  visits: VisitForDaySpan[],
  params: DaySpanParams
): number {
  return Math.min(firstLastMsFromIntervals(officeIntervalsForDay(visits, params)), MS_PER_DAY);
}

/** Last check-out instant for the day (same intervals as daySpanMsForDay), or null. */
export function lastOfficeOutMsForDay(
  visits: VisitForDaySpan[],
  params: DaySpanParams,
): number | null {
  const intervals = officeIntervalsForDay(visits, params);
  if (intervals.length === 0) return null;
  return intervals.reduce((max, i) => Math.max(max, i.end), intervals[0].end);
}

export function daySpanHoursForDay(
  visits: VisitForDaySpan[],
  params: DaySpanParams
): number {
  return daySpanMsForDay(visits, params) / MS_PER_HOUR;
}

/** Alias for report and dashboard daily hour totals. */
export function dailyOfficeHours(
  visits: VisitForDaySpan[],
  params: DaySpanParams
): number {
  return daySpanHoursForDay(visits, params);
}

/**
 * Open visits normally end on the next out-of-office heartbeat or after a gap.
 * If the agent goes silent, infer end at last activity + staleMs.
 * When the calendar day has ended, treat the last heartbeat as logout (not "now").
 * If lastHeartbeatAt is null on the current day, use now (never invent startAt+staleMs
 * when there was never a pulse - event-mode first signup before any ActivityTick).
 */
export function effectiveVisitEnd(params: {
  endAt: Date | null;
  updatedAt: Date;
  startAt: Date;
  now: Date;
  staleMs: number;
  lastHeartbeatAt: Date | null;
  dayEnd?: Date | null;
}): Date {
  if (params.endAt) return params.endAt;

  const lastActivity = params.updatedAt ?? params.startAt;

  if (params.dayEnd && params.now > params.dayEnd) {
    if (params.lastHeartbeatAt && params.lastHeartbeatAt <= params.dayEnd) {
      return params.lastHeartbeatAt;
    }
    if (params.lastHeartbeatAt && params.lastHeartbeatAt > params.dayEnd) {
      return params.dayEnd;
    }
    return lastActivity <= params.dayEnd ? lastActivity : params.dayEnd;
  }

  // Current day, open visit, no pulse yet: count elapsed to now (not startAt+staleMs).
  if (
    !params.lastHeartbeatAt &&
    params.dayEnd &&
    params.now.getTime() <= params.dayEnd.getTime()
  ) {
    return params.now;
  }

  const agentStale =
    !params.lastHeartbeatAt ||
    params.now.getTime() - params.lastHeartbeatAt.getTime() > params.staleMs;

  if (!agentStale) return params.now;

  return new Date(lastActivity.getTime() + params.staleMs);
}

/** Daily total for visits already scoped to one day: first in to last out. */
export function totalHoursFromVisits(visits: VisitPoint[], now = new Date()): number {
  if (visits.length === 0) return 0;
  const firstIn = Math.min(...visits.map((v) => v.startAt.getTime()));
  const lastOut = Math.max(...visits.map((v) => (v.endAt ?? now).getTime()));
  return Math.min(Math.max(0, lastOut - firstIn), MS_PER_DAY) / MS_PER_HOUR;
}

export function meetsHoursTarget(
  visits: VisitPoint[],
  targetHours = DEFAULT_HOURS_TARGET,
  now = new Date()
): boolean {
  return totalHoursFromVisits(visits, now) >= targetHours;
}

export function remainingHours(
  visits: VisitPoint[],
  targetHours = DEFAULT_HOURS_TARGET,
  now = new Date()
): number {
  return Math.max(0, targetHours - totalHoursFromVisits(visits, now));
}

export function mergeHeartbeatsIntoVisits(
  heartbeats: HeartbeatPoint[],
  gapMs = VISIT_GAP_MS
): Array<{ startAt: Date; endAt: Date }> {
  if (heartbeats.length === 0) return [];

  const sorted = [...heartbeats].sort(
    (a, b) => a.recordedAt.getTime() - b.recordedAt.getTime()
  );

  const visits: Array<{ startAt: Date; endAt: Date }> = [];
  let currentStart: Date | null = null;
  let currentEnd: Date | null = null;
  let lastInOfficeAt: Date | null = null;

  for (const beat of sorted) {
    if (!beat.inOffice) {
      if (currentStart && currentEnd) {
        visits.push({ startAt: currentStart, endAt: currentEnd });
        currentStart = null;
        currentEnd = null;
        lastInOfficeAt = null;
      }
      continue;
    }

    if (!currentStart) {
      currentStart = beat.recordedAt;
      currentEnd = beat.recordedAt;
      lastInOfficeAt = beat.recordedAt;
      continue;
    }

    const gap = beat.recordedAt.getTime() - lastInOfficeAt!.getTime();
    if (gap <= gapMs) {
      currentEnd = beat.recordedAt;
    } else {
      visits.push({ startAt: currentStart, endAt: currentEnd! });
      currentStart = beat.recordedAt;
      currentEnd = beat.recordedAt;
    }
    lastInOfficeAt = beat.recordedAt;
  }

  if (currentStart && currentEnd) {
    visits.push({ startAt: currentStart, endAt: currentEnd });
  }

  return visits;
}

export function roundHours(hours: number): number {
  return Math.round(hours * 10) / 10;
}

/**
 * Round to the nearest minute. Use this for totals shown as "Xh Ym" so the total
 * matches the check-in and check-out times on screen. Rounding to 0.1 h first
 * shifts a total by up to 3 minutes.
 */
export function roundHoursToMinute(hours: number): number {
  return Math.round(hours * 60) / 60;
}

export function formatHours(hours: number): string {
  const safe = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  const h = Math.floor(safe);
  const m = Math.round((safe - h) * 60);
  return `${h}h ${m}m`;
}

/**
 * Compact calendar cell label. Never shows "0h" when there is still countable
 * presence (sub-0.1h days show as minutes instead).
 */
export function formatCalendarHours(hours: number): string {
  const safe = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  const tenths = roundHours(safe);
  if (tenths > 0) return `${tenths}h`;
  if (roundHoursToMinute(safe) > 0 || safe > 0) {
    return `${Math.max(1, Math.round(safe * 60))}m`;
  }
  return "0h";
}

/** Live dashboard durations: hours, minutes, and seconds. */
export function formatHoursHms(hours: number): string {
  const safe = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  const totalSeconds = Math.floor(safe * 3600 + 1e-9);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h}h ${m}m ${s}s`;
}

/** First check-in plus the daily hours target. */
export function idealCheckoutAt(firstCheckIn: Date, targetHours: number): Date {
  const hours = Number.isFinite(targetHours) ? Math.max(0, targetHours) : 0;
  return new Date(firstCheckIn.getTime() + hours * 60 * 60 * 1000);
}

/** True when a closed visit has endAt strictly before startAt. */
export function visitHasInvalidTimestamps(visit: {
  startAt: Date;
  endAt: Date | null;
}): boolean {
  return Boolean(visit.endAt && visit.endAt.getTime() < visit.startAt.getTime());
}

/**
 * Real office session for Activity lists and session counts.
 * Open visits always qualify. Closed visits need at least one minute after
 * minute-rounding (same bar as {@link dayCountsAsVisited}); 0h 0m estimated
 * checkouts and other sub-minute phantoms do not.
 */
export function visitCountsAsOfficeSession(
  visit: { startAt: Date; endAt: Date | null },
  now = new Date(),
): boolean {
  if (!visit.endAt) return true;
  if (visit.endAt.getTime() <= visit.startAt.getTime()) return false;
  const hours =
    Math.max(0, visit.endAt.getTime() - visit.startAt.getTime()) / MS_PER_HOUR;
  return roundHoursToMinute(hours) > 0;
}

/** Duration label that surfaces corrupted end-before-start rows instead of 0h 0m. */
export function formatVisitDurationLabel(
  visit: { startAt: Date; endAt: Date | null },
  now = new Date(),
): string {
  if (visitHasInvalidTimestamps(visit)) return "Invalid times";
  const end = visit.endAt ?? now;
  const hours = Math.max(0, end.getTime() - visit.startAt.getTime()) / (1000 * 60 * 60);
  return formatHours(hours);
}

export function formatTime(date: Date, timezone = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function formatDate(date: Date, timezone = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
}

function formatTimeLower(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(date)
    .toLowerCase();
}

/** Last heartbeat label: "Today, 1:14 am" or "5 Sep 2026, 8:18 pm". */
export function formatLastHeartbeat(
  date: Date,
  todayDayKey: string,
  timezone = DEFAULT_TIMEZONE,
): string {
  const heartbeatDayKey = dayKeyInTimezone(date, timezone);
  const time = formatTimeLower(date, timezone);
  if (heartbeatDayKey === todayDayKey) {
    return `Today, ${time}`;
  }
  const datePart = new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
  return `${datePart}, ${time}`;
}

export function isVisitOnDay(
  visit: VisitPoint,
  dayStart: Date,
  dayEnd: Date,
  now = new Date()
): boolean {
  const end = visit.endAt ?? now;
  return visit.startAt <= dayEnd && end >= dayStart;
}

export function clipVisitToDay(
  visit: VisitPoint,
  dayStart: Date,
  dayEnd: Date,
  now = new Date()
): VisitPoint | null {
  const end = visit.endAt ?? now;
  if (!isVisitOnDay(visit, dayStart, dayEnd, now)) return null;
  return {
    ...visit,
    startAt: new Date(Math.max(visit.startAt.getTime(), dayStart.getTime())),
    endAt: new Date(Math.min(end.getTime(), dayEnd.getTime())),
  };
}

export function visitsForDay(
  visits: VisitPoint[],
  date: Date,
  timezone = DEFAULT_TIMEZONE,
  now = new Date()
): VisitPoint[] {
  const { start, end } = getDayBounds(date, timezone);
  return visits
    .map((v) => clipVisitToDay(v, start, end, now))
    .filter((v): v is VisitPoint => v !== null);
}
