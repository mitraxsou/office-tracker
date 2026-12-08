import type { Prisma } from "@prisma/client";
import { buildOfficeRequestInboxItem } from "./planner/admin-ui-helpers";

export const ADMIN_INBOX_KINDS = [
  "visit_correction",
  "manual_visit",
  "timezone_change",
  "profile_change",
  "compliance_exemption",
  "device_removal",
  "agent_token_regenerate",
  "admin_contact",
  "prior_compliance",
  "account_access",
  "office_request",
] as const;

export type AdminInboxKind = (typeof ADMIN_INBOX_KINDS)[number];

export type AdminInboxItem = {
  id: string;
  kind: AdminInboxKind;
  label: string;
  summary: string;
  userId: string;
  userName: string | null;
  userEmail: string;
  createdAt: string;
  href: string;
};

/** office_request is optional so callers that predate the planner keep type-checking. */
export type AdminInboxCounts = Record<Exclude<AdminInboxKind, "office_request">, number> & {
  office_request?: number;
};

export function totalAdminInboxCount(counts: AdminInboxCounts): number {
  return ADMIN_INBOX_KINDS.reduce((total, kind) => total + (counts[kind] ?? 0), 0);
}

export async function getAdminInbox(): Promise<{
  counts: AdminInboxCounts;
  total: number;
  items: AdminInboxItem[];
}> {
  const { prisma } = await import("./db");
  const userSelect = { id: true, email: true, name: true } satisfies Prisma.UserSelect;
  const [
    corrections,
    manualVisits,
    timezones,
    profiles,
    exemptions,
    removals,
    tokenRegens,
    adminContacts,
    priorCompliance,
    accountAccess,
    officeRequests,
  ] = await Promise.all([
    prisma.visitCorrectionRequest.findMany({
      where: { status: "open" },
      select: { id: true, createdAt: true, message: true, user: { select: userSelect } },
    }),
    prisma.manualVisitRequest.findMany({
      where: { status: "open" },
      select: {
        id: true,
        createdAt: true,
        startAt: true,
        endAt: true,
        user: { select: userSelect },
      },
    }),
    prisma.timezoneChangeRequest.findMany({
      where: { status: "open" },
      select: {
        id: true,
        createdAt: true,
        requestedTimezone: true,
        user: { select: userSelect },
      },
    }),
    prisma.profileChangeRequest.findMany({
      where: { status: "open" },
      select: {
        id: true,
        createdAt: true,
        requestedName: true,
        requestedEmail: true,
        user: { select: userSelect },
      },
    }),
    prisma.complianceExemptionRequest.findMany({
      where: { status: "open" },
      select: { id: true, createdAt: true, type: true, user: { select: userSelect } },
    }),
    prisma.deviceRemovalRequest.findMany({
      where: { status: "open" },
      select: {
        id: true,
        createdAt: true,
        device: { select: { serialNumber: true } },
        user: { select: userSelect },
      },
    }),
    prisma.agentTokenRegenerateRequest.findMany({
      where: { status: "open" },
      select: {
        id: true,
        createdAt: true,
        kind: true,
        tokenPrefix: true,
        tokenLabel: true,
        boundSerial: true,
        user: { select: userSelect },
      },
    }),
    prisma.adminContactSubmission.findMany({
      where: { status: "open" },
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        category: true,
        message: true,
        user: { select: userSelect },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { body: true },
        },
      },
    }),
    prisma.priorComplianceDeclaration.findMany({
      where: { status: "open" },
      select: {
        id: true,
        createdAt: true,
        monthKey: true,
        typicalCheckInTime: true,
        user: { select: userSelect },
      },
    }),
    prisma.accountAccessRequest.findMany({
      where: { status: "open" },
      select: {
        id: true,
        createdAt: true,
        email: true,
        name: true,
        message: true,
      },
    }),
    // The planner tables are additive. A database without them must not break the admin inbox.
    prisma.officeRequest
      .findMany({
        where: { status: "open" },
        select: {
          id: true,
          createdAt: true,
          name: true,
          locationName: true,
          user: { select: userSelect },
        },
      })
      .catch((err: unknown) => {
        console.warn("[admin-inbox] Office requests unavailable:", err);
        return [];
      }),
  ]);

  const href = "/admin/visit-reports";
  const item = (
    kind: AdminInboxKind,
    label: string,
    summary: string,
    row: { id: string; createdAt: Date; user: { id: string; email: string; name: string | null } },
    itemHref = `${href}#${kind}`,
  ): AdminInboxItem => ({
    id: row.id,
    kind,
    label,
    summary,
    userId: row.user.id,
    userName: row.user.name,
    userEmail: row.user.email,
    createdAt: row.createdAt.toISOString(),
    href: itemHref,
  });

  const items = [
    ...corrections.map((row) =>
      item("visit_correction", "Visit correction", row.message, row),
    ),
    ...manualVisits.map((row) =>
      item(
        "manual_visit",
        "Manual visit",
        row.endAt
          ? `${row.startAt.toISOString()} to ${row.endAt.toISOString()}`
          : `${row.startAt.toISOString()} (open)`,
        row,
      ),
    ),
    ...timezones.map((row) =>
      item("timezone_change", "Timezone change", row.requestedTimezone, row),
    ),
    ...profiles.map((row) =>
      item(
        "profile_change",
        "Profile change",
        row.requestedEmail ?? row.requestedName ?? "Profile details",
        row,
      ),
    ),
    ...exemptions.map((row) =>
      item("compliance_exemption", "HR exemption", row.type, row),
    ),
    ...removals.map((row) =>
      item("device_removal", "Laptop removal", row.device.serialNumber, row),
    ),
    ...tokenRegens.map((row) =>
      item(
        "agent_token_regenerate",
        "Token regenerate",
        row.kind === "refresh_install_commands"
          ? "Refresh install commands"
          : [row.tokenLabel ?? "Laptop token", row.tokenPrefix, row.boundSerial]
              .filter(Boolean)
              .join(" · "),
        row,
      ),
    ),
    ...adminContacts.map((row) =>
      item(
        "admin_contact",
        "Reach out to admin",
        `${row.category}: ${(row.messages[0]?.body ?? row.message).slice(0, 80)}`,
        { ...row, createdAt: row.updatedAt ?? row.createdAt },
      ),
    ),
    ...priorCompliance.map((row) =>
      item(
        "prior_compliance",
        "Prior compliance",
        `${row.monthKey} · check-in ${row.typicalCheckInTime}`,
        row,
      ),
    ),
    ...accountAccess.map((row) =>
      item(
        "account_access",
        "Account access",
        row.message?.slice(0, 80) || "New account request",
        {
          id: row.id,
          createdAt: row.createdAt,
          user: { id: "", email: row.email, name: row.name },
        },
        "/admin/account-requests",
      ),
    ),
    ...officeRequests.map(buildOfficeRequestInboxItem),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const counts: AdminInboxCounts = {
    visit_correction: corrections.length,
    manual_visit: manualVisits.length,
    timezone_change: timezones.length,
    profile_change: profiles.length,
    compliance_exemption: exemptions.length,
    device_removal: removals.length,
    agent_token_regenerate: tokenRegens.length,
    admin_contact: adminContacts.length,
    prior_compliance: priorCompliance.length,
    account_access: accountAccess.length,
    office_request: officeRequests.length,
  };

  return { counts, total: totalAdminInboxCount(counts), items };
}
