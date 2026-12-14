/**
 * Locations (cities with a points value) and offices. Admin writes are audit-logged.
 * Offices with any history are never hard-deleted; they are deactivated instead.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { logAuditEvent } from "../audit-log";
import {
  validateAdminNote,
  validateLocationName,
  validateOfficeName,
  validatePointsPerDay,
  type OfficeLocationGroup,
} from "./office-validation";
import { effectivePointsPerDay, isSyncedOffice, officeEditBlockedReason } from "./office-points";

export type ServiceResult<T> =
  | ({ ok: true } & T)
  | { ok: false; error: string; status: number };

function fail(error: string, status = 400): { ok: false; error: string; status: number } {
  return { ok: false, error, status };
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export type LocationRow = {
  id: string;
  name: string;
  pointsPerDay: number;
  active: boolean;
};

export type OfficeRow = {
  id: string;
  name: string;
  locationId: string;
  active: boolean;
};

/** Admin view of an office, including the Office Presence sync fields. */
export type AdminOfficeRow = OfficeRow & {
  /** True for an office managed by the Office Presence sync (name, points and active are read-only). */
  synced: boolean;
  /** The office's own points, or null when it uses its location's points. */
  ownPointsPerDay: number | null;
  /** Points an office earns per day: own value, else the location's. */
  pointsPerDay: number;
  radiusMeters: number | null;
  addressLabel: string | null;
};

export type AdminLocation = LocationRow & { offices: AdminOfficeRow[] };

export async function listActiveLocations(): Promise<LocationRow[]> {
  return prisma.location.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, pointsPerDay: true, active: true },
  });
}

export async function listActiveOffices(locationId?: string): Promise<OfficeRow[]> {
  return prisma.office.findMany({
    where: {
      active: true,
      location: { active: true },
      ...(locationId ? { locationId } : {}),
    },
    orderBy: [{ name: "asc" }],
    select: { id: true, name: true, locationId: true, active: true },
  });
}

/** Active locations with their active offices, for selectors. Locations without offices are kept. */
export async function listActiveLocationGroups(): Promise<OfficeLocationGroup[]> {
  const locations = await prisma.location.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      pointsPerDay: true,
      offices: {
        where: { active: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, pointsPerDay: true },
      },
    },
  });
  return locations.map((location) => ({
    ...location,
    offices: location.offices.map((office) => ({
      id: office.id,
      name: office.name,
      pointsPerDay: effectivePointsPerDay({ pointsPerDay: office.pointsPerDay, location }),
    })),
  }));
}

export async function hasActiveOffices(): Promise<boolean> {
  const count = await prisma.office.count({
    where: { active: true, location: { active: true } },
  });
  return count > 0;
}

/** Admin view: every location and office, including inactive ones. */
export async function listAllLocationsForAdmin(): Promise<AdminLocation[]> {
  const locations = await prisma.location.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      pointsPerDay: true,
      active: true,
      offices: {
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          locationId: true,
          active: true,
          externalSource: true,
          externalId: true,
          pointsPerDay: true,
          radiusMeters: true,
          addressLabel: true,
        },
      },
    },
  });
  return locations.map((location) => ({
    id: location.id,
    name: location.name,
    pointsPerDay: location.pointsPerDay,
    active: location.active,
    offices: location.offices.map((office) => ({
      id: office.id,
      name: office.name,
      locationId: office.locationId,
      active: office.active,
      synced: isSyncedOffice(office),
      ownPointsPerDay: office.pointsPerDay,
      pointsPerDay: effectivePointsPerDay({ pointsPerDay: office.pointsPerDay, location }),
      radiusMeters: office.radiusMeters,
      addressLabel: office.addressLabel,
    })),
  }));
}

export async function getActiveOffice(officeId: string) {
  return prisma.office.findFirst({
    where: { id: officeId, active: true, location: { active: true } },
    select: {
      id: true,
      name: true,
      locationId: true,
      pointsPerDay: true,
      location: { select: { id: true, name: true, pointsPerDay: true } },
    },
  });
}

export async function createLocation(params: {
  adminId: string;
  name: unknown;
  pointsPerDay: unknown;
}): Promise<ServiceResult<{ location: LocationRow }>> {
  const name = validateLocationName(params.name);
  if (!name.ok) return fail(name.error);
  const points = validatePointsPerDay(params.pointsPerDay ?? 1);
  if (!points.ok) return fail(points.error);

  try {
    const location = await prisma.location.create({
      data: { name: name.value, pointsPerDay: points.value },
      select: { id: true, name: true, pointsPerDay: true, active: true },
    });
    await logAuditEvent({
      actorId: params.adminId,
      action: "location_create",
      details: { locationId: location.id, name: location.name, pointsPerDay: location.pointsPerDay },
    });
    return { ok: true, location };
  } catch (err) {
    if (isUniqueViolation(err)) return fail("A location with that name already exists", 409);
    throw err;
  }
}

export async function updateLocation(params: {
  adminId: string;
  locationId: string;
  name?: unknown;
  pointsPerDay?: unknown;
  active?: unknown;
}): Promise<ServiceResult<{ location: LocationRow }>> {
  const existing = await prisma.location.findUnique({ where: { id: params.locationId } });
  if (!existing) return fail("Location not found", 404);

  const data: Prisma.LocationUpdateInput = {};
  const changes: Record<string, unknown> = {};

  if (params.name !== undefined) {
    const name = validateLocationName(params.name);
    if (!name.ok) return fail(name.error);
    if (name.value !== existing.name) {
      data.name = name.value;
      changes.name = { from: existing.name, to: name.value };
    }
  }
  if (params.pointsPerDay !== undefined) {
    const points = validatePointsPerDay(params.pointsPerDay);
    if (!points.ok) return fail(points.error);
    if (points.value !== existing.pointsPerDay) {
      data.pointsPerDay = points.value;
      changes.pointsPerDay = { from: existing.pointsPerDay, to: points.value };
    }
  }
  if (params.active !== undefined) {
    if (typeof params.active !== "boolean") return fail("active must be true or false");
    if (params.active !== existing.active) {
      data.active = params.active;
      changes.active = { from: existing.active, to: params.active };
    }
  }

  if (Object.keys(data).length === 0) {
    return {
      ok: true,
      location: {
        id: existing.id,
        name: existing.name,
        pointsPerDay: existing.pointsPerDay,
        active: existing.active,
      },
    };
  }

  try {
    const location = await prisma.location.update({
      where: { id: existing.id },
      data,
      select: { id: true, name: true, pointsPerDay: true, active: true },
    });
    await logAuditEvent({
      actorId: params.adminId,
      action: "location_update",
      details: { locationId: location.id, name: location.name, changes },
    });
    return { ok: true, location };
  } catch (err) {
    if (isUniqueViolation(err)) return fail("A location with that name already exists", 409);
    throw err;
  }
}

/** Deactivate a location. It never deletes, so base office history keeps its points. */
export async function deactivateLocation(params: {
  adminId: string;
  locationId: string;
}): Promise<ServiceResult<{ location: LocationRow }>> {
  const existing = await prisma.location.findUnique({ where: { id: params.locationId } });
  if (!existing) return fail("Location not found", 404);

  const location = await prisma.location.update({
    where: { id: existing.id },
    data: { active: false },
    select: { id: true, name: true, pointsPerDay: true, active: true },
  });
  await logAuditEvent({
    actorId: params.adminId,
    action: "location_deactivate",
    details: { locationId: location.id, name: location.name },
  });
  return { ok: true, location };
}

export async function createOffice(params: {
  adminId: string;
  locationId: string;
  name: unknown;
}): Promise<ServiceResult<{ office: OfficeRow }>> {
  const name = validateOfficeName(params.name);
  if (!name.ok) return fail(name.error);

  const location = await prisma.location.findUnique({ where: { id: params.locationId } });
  if (!location) return fail("Location not found", 404);

  const duplicate = await prisma.office.findFirst({
    where: { locationId: location.id, name: { equals: name.value, mode: "insensitive" } },
    select: { id: true },
  });
  if (duplicate) return fail("That location already has an office with this name", 409);

  const office = await prisma.office.create({
    data: { name: name.value, locationId: location.id },
    select: { id: true, name: true, locationId: true, active: true },
  });
  await logAuditEvent({
    actorId: params.adminId,
    action: "office_create",
    details: { officeId: office.id, name: office.name, locationId: location.id },
  });
  return { ok: true, office };
}

export async function updateOffice(params: {
  adminId: string;
  officeId: string;
  name?: unknown;
  locationId?: unknown;
  active?: unknown;
  pointsPerDay?: unknown;
}): Promise<ServiceResult<{ office: OfficeRow }>> {
  const existing = await prisma.office.findUnique({ where: { id: params.officeId } });
  if (!existing) return fail("Office not found", 404);

  // Synced offices: name, points and active belong to Office Presence. The city can be changed.
  const blocked = officeEditBlockedReason(existing, params);
  if (blocked) return fail(blocked, 400);

  const data: Prisma.OfficeUncheckedUpdateInput = {};
  const changes: Record<string, unknown> = {};

  if (params.name !== undefined) {
    const name = validateOfficeName(params.name);
    if (!name.ok) return fail(name.error);
    if (name.value !== existing.name) {
      data.name = name.value;
      changes.name = { from: existing.name, to: name.value };
    }
  }
  if (params.locationId !== undefined) {
    if (typeof params.locationId !== "string" || params.locationId === "") {
      return fail("Choose a location");
    }
    if (params.locationId !== existing.locationId) {
      const location = await prisma.location.findUnique({ where: { id: params.locationId } });
      if (!location) return fail("Location not found", 404);
      data.locationId = location.id;
      changes.locationId = { from: existing.locationId, to: location.id };
    }
  }
  if (params.active !== undefined) {
    if (typeof params.active !== "boolean") return fail("active must be true or false");
    if (params.active !== existing.active) {
      data.active = params.active;
      changes.active = { from: existing.active, to: params.active };
    }
  }

  if (Object.keys(data).length === 0) {
    return {
      ok: true,
      office: {
        id: existing.id,
        name: existing.name,
        locationId: existing.locationId,
        active: existing.active,
      },
    };
  }

  const office = await prisma.office.update({
    where: { id: existing.id },
    data,
    select: { id: true, name: true, locationId: true, active: true },
  });
  await logAuditEvent({
    actorId: params.adminId,
    action: "office_update",
    details: { officeId: office.id, name: office.name, changes },
  });
  return { ok: true, office };
}

/** True when anything references the office, so it must not be hard-deleted. */
export async function officeHasHistory(officeId: string): Promise<boolean> {
  const [base, tags, plans, rules] = await Promise.all([
    prisma.userBaseOffice.count({ where: { officeId } }),
    prisma.dayOfficeTag.count({ where: { officeId } }),
    prisma.officePlan.count({ where: { officeId } }),
    prisma.recurringPlanRule.count({ where: { officeId } }),
  ]);
  return base + tags + plans + rules > 0;
}

/**
 * Deactivate an office. When nothing references it and `hardDeleteIfUnused` is true it is
 * removed. An office with history is always deactivated, never deleted.
 */
export async function deactivateOffice(params: {
  adminId: string;
  officeId: string;
  hardDeleteIfUnused?: boolean;
}): Promise<ServiceResult<{ deleted: boolean; office: OfficeRow | null }>> {
  const existing = await prisma.office.findUnique({ where: { id: params.officeId } });
  if (!existing) return fail("Office not found", 404);

  // A synced office would be re-created or reactivated by the next sync, so it is managed in
  // Office Presence instead.
  if (isSyncedOffice(existing)) {
    return fail("A synced office is activated or deactivated in Office Presence", 400);
  }

  if (params.hardDeleteIfUnused && !(await officeHasHistory(existing.id))) {
    await prisma.office.delete({ where: { id: existing.id } });
    await logAuditEvent({
      actorId: params.adminId,
      action: "office_deactivate",
      details: { officeId: existing.id, name: existing.name, deleted: true },
    });
    return { ok: true, deleted: true, office: null };
  }

  const office = await prisma.office.update({
    where: { id: existing.id },
    data: { active: false },
    select: { id: true, name: true, locationId: true, active: true },
  });
  await logAuditEvent({
    actorId: params.adminId,
    action: "office_deactivate",
    details: { officeId: office.id, name: office.name, deleted: false },
  });
  return { ok: true, deleted: false, office };
}

export type OfficeRequestRow = {
  id: string;
  userId: string;
  name: string;
  locationName: string;
  status: string;
  adminNote: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
};

const MAX_OPEN_REQUESTS_PER_USER = 5;

export async function requestNewOffice(params: {
  userId: string;
  name: unknown;
  locationName: unknown;
}): Promise<ServiceResult<{ request: OfficeRequestRow }>> {
  const name = validateOfficeName(params.name);
  if (!name.ok) return fail(name.error);
  const locationName = validateLocationName(params.locationName);
  if (!locationName.ok) return fail("Enter the city for this office");

  const openCount = await prisma.officeRequest.count({
    where: { userId: params.userId, status: "open" },
  });
  if (openCount >= MAX_OPEN_REQUESTS_PER_USER) {
    return fail("You already have several open office requests. Wait for an admin to review them.", 429);
  }

  const request = await prisma.officeRequest.create({
    data: { userId: params.userId, name: name.value, locationName: locationName.value, status: "open" },
    select: {
      id: true,
      userId: true,
      name: true,
      locationName: true,
      status: true,
      adminNote: true,
      createdAt: true,
      reviewedAt: true,
    },
  });
  await logAuditEvent({
    actorId: params.userId,
    action: "office_request_submit",
    targetUserId: params.userId,
    details: { requestId: request.id, name: request.name, locationName: request.locationName },
  });
  return { ok: true, request };
}

export async function listOfficeRequests(
  status: "open" | "approved" | "rejected" | "all" = "open",
) {
  return prisma.officeRequest.findMany({
    where: status === "all" ? undefined : { status },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      user: { select: { id: true, email: true, name: true } },
      reviewedBy: { select: { id: true, email: true, name: true } },
    },
  });
}

export async function listUserOfficeRequests(userId: string) {
  return prisma.officeRequest.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      name: true,
      locationName: true,
      status: true,
      adminNote: true,
      createdAt: true,
    },
  });
}

/**
 * Approve a request. The office is created under `locationId`, or under a new location when
 * `newLocation` is given. `officeName` overrides the requested name.
 */
export async function approveOfficeRequest(params: {
  adminId: string;
  requestId: string;
  locationId?: string;
  newLocation?: { name: unknown; pointsPerDay: unknown };
  officeName?: unknown;
  adminNote?: unknown;
}): Promise<ServiceResult<{ office: OfficeRow; requestId: string }>> {
  const request = await prisma.officeRequest.findUnique({ where: { id: params.requestId } });
  if (!request) return fail("Request not found", 404);
  if (request.status !== "open") return fail("Request is already reviewed");

  const note = validateAdminNote(params.adminNote);
  if (!note.ok) return fail(note.error);

  const officeName = validateOfficeName(params.officeName ?? request.name);
  if (!officeName.ok) return fail(officeName.error);

  let locationId = params.locationId;
  if (!locationId && params.newLocation) {
    const created = await createLocation({
      adminId: params.adminId,
      name: params.newLocation.name,
      pointsPerDay: params.newLocation.pointsPerDay,
    });
    if (!created.ok) return created;
    locationId = created.location.id;
  }
  if (!locationId) return fail("Choose a location for the new office");

  const created = await createOffice({
    adminId: params.adminId,
    locationId,
    name: officeName.value,
  });
  if (!created.ok) return created;

  await prisma.officeRequest.update({
    where: { id: request.id },
    data: {
      status: "approved",
      adminNote: note.value,
      reviewedAt: new Date(),
      reviewedById: params.adminId,
    },
  });
  await logAuditEvent({
    actorId: params.adminId,
    action: "office_request_approve",
    targetUserId: request.userId,
    details: { requestId: request.id, officeId: created.office.id, locationId },
  });
  return { ok: true, office: created.office, requestId: request.id };
}

export async function rejectOfficeRequest(params: {
  adminId: string;
  requestId: string;
  adminNote?: unknown;
}): Promise<ServiceResult<{ requestId: string }>> {
  const request = await prisma.officeRequest.findUnique({ where: { id: params.requestId } });
  if (!request) return fail("Request not found", 404);
  if (request.status !== "open") return fail("Request is already reviewed");

  const note = validateAdminNote(params.adminNote);
  if (!note.ok) return fail(note.error);

  await prisma.officeRequest.update({
    where: { id: request.id },
    data: {
      status: "rejected",
      adminNote: note.value,
      reviewedAt: new Date(),
      reviewedById: params.adminId,
    },
  });
  await logAuditEvent({
    actorId: params.adminId,
    action: "office_request_reject",
    targetUserId: request.userId,
    details: { requestId: request.id, name: request.name, locationName: request.locationName },
  });
  return { ok: true, requestId: request.id };
}
