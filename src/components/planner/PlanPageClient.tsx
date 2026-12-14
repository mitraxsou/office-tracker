"use client";

import { useState } from "react";
import { ColleaguesTab } from "@/components/planner/ColleaguesTab";
import { DigestTab } from "@/components/planner/DigestTab";
import { MyPlanTab, type MyPlanOffice } from "@/components/planner/MyPlanTab";
import type { OfficeLocationGroup } from "@/lib/planner/office-validation";

export type PlanTabId = "plan" | "colleagues" | "digest";

const TABS: Array<{ id: PlanTabId; label: string }> = [
  { id: "plan", label: "My plan" },
  { id: "colleagues", label: "Colleagues" },
  { id: "digest", label: "Digest" },
];

type Props = {
  initialTab: PlanTabId;
  groups: OfficeLocationGroup[];
  timezone: string;
  todayKey: string;
  pointsMonthKeys: string[];
  baseOffice: MyPlanOffice | null;
  todayOffice: MyPlanOffice | null;
  suggestedWeekdays: number[];
};

export function PlanPageClient({
  initialTab,
  groups,
  timezone,
  todayKey,
  pointsMonthKeys,
  baseOffice,
  todayOffice,
  suggestedWeekdays,
}: Props) {
  const [tab, setTab] = useState<PlanTabId>(initialTab);

  function selectTab(next: PlanTabId) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "plan") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url.toString());
  }

  function onKeyDown(event: React.KeyboardEvent, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const next = TABS[(index + delta + TABS.length) % TABS.length]!;
    selectTab(next.id);
    document.getElementById(`plan-tab-${next.id}`)?.focus();
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Planner sections" className="flex gap-1 border-b border-[var(--border)]">
        {TABS.map((item, index) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              id={`plan-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`plan-panel-${item.id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => selectTab(item.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pwc-orange)] ${
                active
                  ? "border-[var(--pwc-orange)] font-medium text-accent"
                  : "border-transparent text-muted hover:text-[var(--pwc-orange)]"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`plan-panel-${tab}`}
        aria-labelledby={`plan-tab-${tab}`}
      >
        {tab === "plan" && (
          <MyPlanTab
            groups={groups}
            timezone={timezone}
            todayKey={todayKey}
            pointsMonthKeys={pointsMonthKeys}
            baseOffice={baseOffice}
            todayOffice={todayOffice}
            suggestedWeekdays={suggestedWeekdays}
          />
        )}
        {tab === "colleagues" && <ColleaguesTab groups={groups} todayKey={todayKey} />}
        {tab === "digest" && <DigestTab />}
      </div>
    </div>
  );
}
