"use client";

import { SLOT_OPTIONS } from "@/components/planner/planner-shared";

type Props = {
  idBase: string;
  slot: string;
  startTime: string;
  endTime: string;
  disabled?: boolean;
  onChange: (patch: { slot?: string; startTime?: string; endTime?: string }) => void;
};

/** Slot presets (Morning to Night, Custom, Any time) with start and end inputs for Custom. */
export function SlotPicker({ idBase, slot, startTime, endTime, disabled = false, onChange }: Props) {
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Time of day" className="flex flex-wrap gap-1.5">
        {SLOT_OPTIONS.map((option) => {
          const active = slot === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              title={option.hint}
              disabled={disabled}
              onClick={() => onChange({ slot: option.value })}
              className={`rounded-full border px-3 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pwc-orange)] ${
                active
                  ? "border-[var(--pwc-orange)] bg-[var(--pwc-orange-muted)] text-accent"
                  : "border-[var(--border)] text-muted hover:border-[var(--pwc-orange)]"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {slot === "custom" && (
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs text-muted" htmlFor={`${idBase}-start`}>
            Start time
            <input
              id={`${idBase}-start`}
              type="time"
              value={startTime}
              onChange={(e) => onChange({ startTime: e.target.value })}
              disabled={disabled}
              className="picker-input mt-1 w-full rounded-lg border px-2 py-1.5 text-sm"
            />
          </label>
          <label className="block text-xs text-muted" htmlFor={`${idBase}-end`}>
            End time
            <input
              id={`${idBase}-end`}
              type="time"
              value={endTime}
              onChange={(e) => onChange({ endTime: e.target.value })}
              disabled={disabled}
              className="picker-input mt-1 w-full rounded-lg border px-2 py-1.5 text-sm"
            />
          </label>
        </div>
      )}
    </div>
  );
}
