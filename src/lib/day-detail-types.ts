/** Client-safe types and helpers for the selected-day view (no server imports). */

/** issueType used by the "ask admin about this day" correction request. */
export function dayCorrectionIssueType(dayKey: string): string {
  return `day:${dayKey}`;
}

export type UserDayDetail = {
  dayKey: string;
  /** Any office time that day counts as an office visit. */
  visited: boolean;
  totalHours: number;
  hoursTarget: number;
  metTarget: boolean;
  firstCheckIn: string | null;
  lastCheckOut: string | null;
  laptopActiveHours: number;
  visits: Array<{
    id: string;
    startAt: string;
    endAt: string | null;
    source: string;
    ssid: string | null;
    endSource: string | null;
  }>;
  pendingManualRequests: Array<{
    id: string;
    startAt: string;
    endAt: string | null;
    message: string | null;
    createdAt: string;
  }>;
  openCorrectionRequests: Array<{
    id: string;
    message: string;
    createdAt: string;
  }>;
};
