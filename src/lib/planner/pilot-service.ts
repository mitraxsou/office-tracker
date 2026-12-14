/**
 * Planner pilot list. Digests and arrival alerts go only to pilot users until
 * AppConfig.plannerReleasedToAll is on.
 */
import { prisma } from "../db";
import { getAppConfig } from "../app-config";
import { logAuditEvent } from "../audit-log";
import { normalizeProfileEmail } from "../profile-change-requests";
import type { ServiceResult } from "./office-service";

export type PilotUser = {
  userId: string;
  email: string;
  name: string | null;
  addedAt: Date;
  addedByEmail: string | null;
};

function fail(error: string, status = 400): { ok: false; error: string; status: number } {
  return { ok: false, error, status };
}

export async function listPilotUsers(): Promise<PilotUser[]> {
  const rows = await prisma.plannerPilotUser.findMany({
    orderBy: { addedAt: "asc" },
    select: {
      userId: true,
      addedAt: true,
      user: { select: { email: true, name: true } },
      addedBy: { select: { email: true } },
    },
  });
  return rows.map((row) => ({
    userId: row.userId,
    email: row.user.email,
    name: row.user.name,
    addedAt: row.addedAt,
    addedByEmail: row.addedBy?.email ?? null,
  }));
}

export async function listPilotUserIds(): Promise<string[]> {
  const rows = await prisma.plannerPilotUser.findMany({ select: { userId: true } });
  return rows.map((row) => row.userId);
}

export async function addPilotUser(params: {
  adminId: string;
  userId?: string;
  email?: string;
}): Promise<ServiceResult<{ userId: string; alreadyPilot: boolean }>> {
  const email = params.email ? normalizeProfileEmail(params.email) : "";
  if (!params.userId && !email) return fail("Provide a user id or email");

  const user = await prisma.user.findUnique({
    where: params.userId ? { id: params.userId } : { email },
    select: { id: true, email: true },
  });
  if (!user) return fail("User not found", 404);

  const existing = await prisma.plannerPilotUser.findUnique({
    where: { userId: user.id },
    select: { id: true },
  });
  if (existing) return { ok: true, userId: user.id, alreadyPilot: true };

  await prisma.plannerPilotUser.create({
    data: { userId: user.id, addedById: params.adminId },
  });
  await logAuditEvent({
    actorId: params.adminId,
    action: "planner_pilot_add",
    targetUserId: user.id,
    details: { email: user.email },
  });
  return { ok: true, userId: user.id, alreadyPilot: false };
}

export async function removePilotUser(params: {
  adminId: string;
  userId: string;
}): Promise<ServiceResult<{ removed: boolean }>> {
  const result = await prisma.plannerPilotUser.deleteMany({ where: { userId: params.userId } });
  if (result.count === 0) return { ok: true, removed: false };
  await logAuditEvent({
    actorId: params.adminId,
    action: "planner_pilot_remove",
    targetUserId: params.userId,
  });
  return { ok: true, removed: true };
}

export async function isPilotUser(userId: string): Promise<boolean> {
  const row = await prisma.plannerPilotUser.findUnique({
    where: { userId },
    select: { id: true },
  });
  return row !== null;
}

/**
 * Reads AppConfig.plannerReleasedToAll. The AppConfig parser does not expose the field yet,
 * so when the helper result lacks it this reads the column directly. Once app-config.ts maps
 * the field, the first branch is used.
 */
export async function isPlannerReleasedToAll(): Promise<boolean> {
  const config = (await getAppConfig()) as { plannerReleasedToAll?: boolean };
  if (typeof config.plannerReleasedToAll === "boolean") return config.plannerReleasedToAll;
  const row = await prisma.appConfig.findUnique({
    where: { id: "global" },
    select: { plannerReleasedToAll: true },
  });
  return row?.plannerReleasedToAll === true;
}

/** True when digests and arrival alerts may be sent to this user. */
export async function canNotifyPlannerUser(userId: string): Promise<boolean> {
  if (await isPlannerReleasedToAll()) return true;
  return isPilotUser(userId);
}
