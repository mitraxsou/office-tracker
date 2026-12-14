/**
 * Daily plan digest. For each recipient (someone who follows people or subscribes to
 * locations) it lists who plans to be in the office on the next working day, recommends a
 * window and writes a rule-based summary. The result is stored in PlanDigest and delivered
 * in-app and, when chosen, to Teams.
 *
 * Rules:
 * - The target is the next working day. Saturday and Sunday are skipped, so Friday covers
 *   Monday. Digests are sent on weekdays only.
 * - Owners with shareMyPlans off are excluded, and a recipient never sees their own plan.
 * - Respects digestEnabled and the pilot gate (canNotifyPlannerUser).
 * - The in-app row uses the send day as dayKey, not the target day, because the header bell
 *   hides unread rows whose dayKey is not today.
 * - A rerun does not double-send: delivery flags are kept in summaryJson, and the in-app row is
 *   unique on user, type and day.
 */
import { prisma } from "../db";
import { DEFAULT_TIMEZONE } from "../constants";
import { createInAppNotification } from "../in-app-notifications";
import { deliversToApp, deliversToTeams } from "../notification-prefs";
import { isUserOutOfOffice } from "../out-of-office";
import { postWebhookPayload } from "../power-automate-notify";
import { dayKeyInTimezone } from "../timezone-dates";
import { isUniqueViolation } from "./db-errors";
import { plannerNotificationsEnabled } from "./notify-gate";
import { canNotifyPlannerUser } from "./pilot-service";
import { weekdayOfDayKey } from "./plan-validation";
import { DEFAULT_PLANNER_PREFS, isDigestChannel } from "./prefs-service";
import {
  recommendWindow,
  type PlanSlot,
  type PlannedEntry,
  type RecommendationResult,
} from "./recommendation";
import { resolvePlansForDays } from "./recurring-service";
import { filterPlanOwnersVisibleTo, getAudienceForUser } from "./subscription-service";
import { RuleBasedSummaryProvider } from "./summary/rule-based";
import type { SummaryOutput } from "./summary/types";

export const PLANNER_DIGEST_TYPE = "planner_digest";

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export function addDaysToDayKey(dayKey: string, delta: number): string {
  const [year, month, day] = dayKey.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  const yy = String(date.getUTCFullYear()).padStart(4, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function isWeekendDayKey(dayKey: string): boolean {
  const weekday = weekdayOfDayKey(dayKey);
  return weekday === 0 || weekday === 6;
}

/**
 * The next working day after `sendDayKey`. Monday to Thursday gives the next day. Friday,
 * Saturday and Sunday give Monday.
 */
export function nextWorkingDayKey(sendDayKey: string): string {
  const weekday = weekdayOfDayKey(sendDayKey);
  if (weekday === 5) return addDaysToDayKey(sendDayKey, 3);
  if (weekday === 6) return addDaysToDayKey(sendDayKey, 2);
  return addDaysToDayKey(sendDayKey, 1);
}

/** For example "Wednesday 9 December". */
export function formatDayLabel(dayKey: string): string {
  const [, month, day] = dayKey.split("-").map(Number) as [number, number, number];
  return `${WEEKDAY_NAMES[weekdayOfDayKey(dayKey)]} ${day} ${MONTH_NAMES[month - 1]}`;
}

export type DigestDelivery = { app: boolean; teams: boolean };

export type DigestPayload = SummaryOutput & {
  dayLabel: string;
  targetDayKey: string;
  sendDayKey: string;
  headcount: number;
  perOffice: RecommendationResult["perOffice"];
  confidence: RecommendationResult["confidence"];
  delivered: DigestDelivery;
};

export function parseDeliveryFlags(summaryJson: string | null | undefined): DigestDelivery {
  const none: DigestDelivery = { app: false, teams: false };
  if (!summaryJson) return none;
  try {
    const parsed = JSON.parse(summaryJson) as { delivered?: Partial<DigestDelivery> };
    return {
      app: parsed.delivered?.app === true,
      teams: parsed.delivered?.teams === true,
    };
  } catch {
    return none;
  }
}

/** Short text for the in-app row and Teams: the headline and the people per office. */
export function digestMessage(payload: Pick<DigestPayload, "headline" | "perOffice">): string {
  if (payload.perOffice.length === 0) return payload.headline;
  const offices = payload.perOffice
    .map((office) => `${office.officeName}: ${office.count}`)
    .join(", ");
  return `${payload.headline} By office: ${offices}.`;
}

function toPlanSlot(slot: string): PlanSlot {
  if (slot === "morning" || slot === "afternoon" || slot === "evening" || slot === "night") {
    return slot;
  }
  // "any" and "custom" without a usable range have no preset window.
  return "flexible";
}

export type OwnerEntries = Map<string, PlannedEntry[]>;

/**
 * Entries a recipient may see: only owners the recipient is connected to, never the recipient,
 * and never owners who turned off shareMyPlans.
 */
export async function visibleEntriesForRecipient(
  recipientId: string,
  ownerEntries: OwnerEntries,
  connectedOwnerIds: readonly string[],
): Promise<PlannedEntry[]> {
  const candidates = connectedOwnerIds.filter((id) => id !== recipientId && ownerEntries.has(id));
  if (candidates.length === 0) return [];
  const visible = await filterPlanOwnersVisibleTo(recipientId, candidates);
  const entries: PlannedEntry[] = [];
  for (const ownerId of candidates) {
    if (ownerId === recipientId || !visible.has(ownerId)) continue;
    entries.push(...(ownerEntries.get(ownerId) ?? []));
  }
  return entries;
}

export function buildDigestPayload(params: {
  entries: readonly PlannedEntry[];
  recipientId: string;
  sendDayKey: string;
  targetDayKey: string;
  delivered?: DigestDelivery;
}): DigestPayload {
  const recommendation = recommendWindow(params.entries, { excludeUserId: params.recipientId });
  const dayLabel = formatDayLabel(params.targetDayKey);
  const summary = new RuleBasedSummaryProvider().summarize({ dayLabel, recommendation });
  return {
    ...summary,
    dayLabel,
    targetDayKey: params.targetDayKey,
    sendDayKey: params.sendDayKey,
    headcount: recommendation.headcount,
    perOffice: recommendation.perOffice,
    confidence: recommendation.confidence,
    delivered: params.delivered ?? { app: false, teams: false },
  };
}

type RecipientRow = {
  id: string;
  email: string;
  name: string | null;
  preferredName: string | null;
  timezone: string;
  plannerPrefs: { digestEnabled: boolean; digestChannel: string } | null;
};

async function loadRecipients(): Promise<RecipientRow[]> {
  const [follows, locations] = await Promise.all([
    prisma.presenceSubscription.findMany({
      distinct: ["subscriberId"],
      select: { subscriberId: true },
    }),
    prisma.locationSubscription.findMany({
      distinct: ["userId"],
      select: { userId: true },
    }),
  ]);
  const ids = new Set<string>();
  for (const row of follows) ids.add(row.subscriberId);
  for (const row of locations) ids.add(row.userId);
  if (ids.size === 0) return [];

  return prisma.user.findMany({
    where: { id: { in: Array.from(ids) }, agentDeregisteredAt: null },
    select: {
      id: true,
      email: true,
      name: true,
      preferredName: true,
      timezone: true,
      plannerPrefs: { select: { digestEnabled: true, digestChannel: true } },
    },
  });
}

/**
 * Everyone with a planned office on `targetDayKey` (explicit plan or usual day, minus skipped
 * days and out of office days), plus the recipients who should hear about each of them.
 */
async function collectOwnerPlans(
  targetDayKey: string,
  recipientIds: ReadonlySet<string>,
): Promise<{ ownerEntries: OwnerEntries; connected: Map<string, string[]> }> {
  const weekday = weekdayOfDayKey(targetDayKey);
  const [explicitOwners, recurringOwners] = await Promise.all([
    prisma.officePlan.findMany({
      where: { dayKey: targetDayKey, skip: false },
      distinct: ["userId"],
      select: { userId: true },
    }),
    prisma.recurringPlanRule.findMany({
      where: { weekday },
      distinct: ["userId"],
      select: { userId: true },
    }),
  ]);
  const ownerIds = new Set<string>();
  for (const row of explicitOwners) ownerIds.add(row.userId);
  for (const row of recurringOwners) ownerIds.add(row.userId);

  const resolved = new Map<string, { officeId: string; slot: string; startTime: string | null; endTime: string | null }[]>();
  for (const ownerId of ownerIds) {
    const plan = (await resolvePlansForDays(ownerId, [targetDayKey])).get(targetDayKey);
    if (!plan || plan.entries.length === 0) continue;
    if (await isUserOutOfOffice(ownerId, targetDayKey)) continue;
    resolved.set(ownerId, plan.entries);
  }

  const officeIds = new Set<string>();
  for (const entries of resolved.values()) {
    for (const entry of entries) officeIds.add(entry.officeId);
  }
  const offices = officeIds.size
    ? await prisma.office.findMany({
        where: { id: { in: Array.from(officeIds) } },
        select: { id: true, name: true, location: { select: { id: true, name: true } } },
      })
    : [];
  const officeById = new Map(offices.map((office) => [office.id, office]));

  const ownerEntries: OwnerEntries = new Map();
  const connected = new Map<string, string[]>();
  for (const [ownerId, entries] of resolved) {
    const planned: PlannedEntry[] = [];
    const locationIds = new Set<string>();
    for (const entry of entries) {
      const office = officeById.get(entry.officeId);
      if (!office) continue;
      locationIds.add(office.location.id);
      planned.push({
        userId: ownerId,
        officeId: entry.officeId,
        locationName: office.location.name,
        officeName: office.name,
        slot: toPlanSlot(entry.slot),
        startTime: entry.startTime,
        endTime: entry.endTime,
      });
    }
    if (planned.length === 0) continue;
    ownerEntries.set(ownerId, planned);

    const audience = await getAudienceForUser(ownerId, { locationIds: Array.from(locationIds) });
    for (const member of audience.all) {
      if (member.userId === ownerId || !recipientIds.has(member.userId)) continue;
      const list = connected.get(member.userId) ?? [];
      list.push(ownerId);
      connected.set(member.userId, list);
    }
  }
  return { ownerEntries, connected };
}

function appBaseUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? "https://office-tracker-theta.vercel.app";
}

async function sendTeamsDigest(recipient: RecipientRow, message: string): Promise<boolean> {
  const baseUrl = appBaseUrl();
  const result = await postWebhookPayload({
    type: "custom",
    email: recipient.email,
    name: recipient.name ?? recipient.email,
    message,
    hoursToday: 0,
    hoursTarget: 0,
    notifyTeams: true,
    dashboardUrl: `${baseUrl}/plan`,
    settingsUrl: `${baseUrl}/settings`,
    helpUrl: `${baseUrl}/help`,
    outOfOfficeUrl: `${baseUrl}/settings#out-of-office`,
  });
  return result.ok;
}

export type DigestRunResult = {
  ok: true;
  skipped?: boolean;
  reason?: string;
  recipients: number;
  digests: number;
  inApp: number;
  teams: number;
  skippedWeekend: number;
  skippedOptOut: number;
  skippedPilot: number;
  errors: number;
};

function emptyResult(extra: Partial<DigestRunResult> = {}): DigestRunResult {
  return {
    ok: true,
    recipients: 0,
    digests: 0,
    inApp: 0,
    teams: 0,
    skippedWeekend: 0,
    skippedOptOut: 0,
    skippedPilot: 0,
    errors: 0,
    ...extra,
  };
}

/** Build and deliver the digest for every eligible recipient. Called by the plan-digest cron job. */
export async function runPlanDigest(now: Date = new Date()): Promise<DigestRunResult> {
  if (!plannerNotificationsEnabled()) {
    return emptyResult({ skipped: true, reason: "planner disabled" });
  }

  const recipients = await loadRecipients();
  const result = emptyResult({ recipients: recipients.length });

  type Eligible = { row: RecipientRow; sendDayKey: string; targetDayKey: string; channel: "app" | "teams" | "both" };
  const byTarget = new Map<string, Eligible[]>();

  for (const row of recipients) {
    if (row.plannerPrefs && row.plannerPrefs.digestEnabled === false) {
      result.skippedOptOut += 1;
      continue;
    }
    const sendDayKey = dayKeyInTimezone(now, row.timezone || DEFAULT_TIMEZONE);
    if (isWeekendDayKey(sendDayKey)) {
      result.skippedWeekend += 1;
      continue;
    }
    if (!(await canNotifyPlannerUser(row.id))) {
      result.skippedPilot += 1;
      continue;
    }
    const channelRaw = row.plannerPrefs?.digestChannel;
    const channel = isDigestChannel(channelRaw) ? channelRaw : DEFAULT_PLANNER_PREFS.digestChannel;
    const targetDayKey = nextWorkingDayKey(sendDayKey);
    const list = byTarget.get(targetDayKey) ?? [];
    list.push({ row, sendDayKey, targetDayKey, channel });
    byTarget.set(targetDayKey, list);
  }

  for (const [targetDayKey, group] of byTarget) {
    let plans: Awaited<ReturnType<typeof collectOwnerPlans>>;
    try {
      plans = await collectOwnerPlans(targetDayKey, new Set(group.map((item) => item.row.id)));
    } catch (error) {
      console.error("[planner] digest facts failed", error);
      result.errors += group.length;
      continue;
    }

    for (const item of group) {
      try {
        const entries = await visibleEntriesForRecipient(
          item.row.id,
          plans.ownerEntries,
          plans.connected.get(item.row.id) ?? [],
        );
        const existing = await prisma.planDigest.findUnique({
          where: { userId_targetDayKey: { userId: item.row.id, targetDayKey } },
          select: { summaryJson: true },
        });
        const delivered = parseDeliveryFlags(existing?.summaryJson);
        const payload = buildDigestPayload({
          entries,
          recipientId: item.row.id,
          sendDayKey: item.sendDayKey,
          targetDayKey,
          delivered,
        });
        const message = digestMessage(payload);

        // Only tell people when there is something to report. The stored digest is still written
        // so the plan page can show "nobody planned yet".
        if (payload.headcount > 0) {
          if (deliversToApp(item.channel) && !payload.delivered.app) {
            try {
              await createInAppNotification({
                userId: item.row.id,
                type: PLANNER_DIGEST_TYPE,
                dayKey: item.sendDayKey,
                message,
              });
              result.inApp += 1;
              payload.delivered.app = true;
            } catch (error) {
              if (isUniqueViolation(error)) payload.delivered.app = true;
              else throw error;
            }
          }
          if (deliversToTeams(item.channel) && !payload.delivered.teams) {
            if (await sendTeamsDigest(item.row, message)) {
              result.teams += 1;
              payload.delivered.teams = true;
            }
          }
        }

        const summaryJson = JSON.stringify(payload);
        await prisma.planDigest.upsert({
          where: { userId_targetDayKey: { userId: item.row.id, targetDayKey } },
          create: { userId: item.row.id, targetDayKey, summaryJson, provider: payload.provider },
          update: { summaryJson, provider: payload.provider },
        });
        result.digests += 1;
      } catch (error) {
        console.error("[planner] digest failed for a recipient", error);
        result.errors += 1;
      }
    }
  }

  return result;
}
