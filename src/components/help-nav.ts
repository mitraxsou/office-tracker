import type { SectionNavItem } from "@/components/SectionNavLayout";

const BASE_HELP_NAV: SectionNavItem[] = [
  { id: "whats-new", label: "What's new" },
  { id: "overview", label: "What it does" },
  { id: "legal", label: "Terms and privacy" },
  { id: "account", label: "Get an account" },
  { id: "setup-flow", label: "Setup flow" },
  { id: "install-agent", label: "Install the agent" },
  { id: "daily-use", label: "Today and Reports" },
  { id: "settings", label: "Settings" },
  { id: "contact-admin", label: "Contact admin" },
  { id: "troubleshooting", label: "Troubleshooting" },
  { id: "presence", label: "How presence works" },
  { id: "admin", label: "Admin notes" },
];

const PLANNER_HELP_NAV_ITEM: SectionNavItem = { id: "planner", label: "Office planner" };

/** The planner entry is shown only while the planner feature is on. */
export function getHelpNavItems(isAdmin: boolean, plannerEnabled = false): SectionNavItem[] {
  const items = plannerEnabled
    ? BASE_HELP_NAV.flatMap((item) =>
        item.id === "daily-use" ? [item, PLANNER_HELP_NAV_ITEM] : [item],
      )
    : BASE_HELP_NAV;
  if (isAdmin) return items;
  return items.filter((item) => item.id !== "admin");
}

export function resolveHelpHash(rawHash: string): { activeId: string; scrollToId?: string } | null {
  const h = rawHash.replace("#", "");
  if (h === "update-agent" || h === "install-first-time") {
    return { activeId: "install-agent", scrollToId: h };
  }
  return null;
}
