"use client";

// Settings → Automation → "When automations run". Every seller starts on the
// recommended times (src/lib/automation-schedule.ts) and can change each one.
import { useEffect, useRef } from "react";
import { AUTOMATION_PARTS, hourKey, hourLabel, type AutomationPart, type AutomationSchedule } from "@/lib/automation-schedule";

const PART_TEXT: Record<AutomationPart, { title: string; why: string }> = {
  morning: { title: "Price drops", why: "Early morning, so new prices are in place before shoppers wake up and before offers go out." },
  offers: { title: "Offers to watchers", why: "Evening is when most people shop on their phones." },
  bundles: { title: "Bundle offers to recent buyers", why: "An hour after watcher offers, so buyers don't get both at once." },
};

const US_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];

export function browserTimeZone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

export default function AutomationScheduleCard({ schedule, recommended, onChange }: {
  schedule: (AutomationSchedule & { timeZoneSet: boolean }) | null | undefined;
  recommended: Record<AutomationPart, number>;
  onChange: (patch: Partial<AutomationSchedule>) => void;
}) {
  // First visit: save this device's time zone so "5 AM" means the seller's 5 AM.
  const filled = useRef(false);
  useEffect(() => {
    if (!schedule || schedule.timeZoneSet || filled.current) return;
    const tz = browserTimeZone();
    if (tz) { filled.current = true; onChange({ timeZone: tz }); }
  }, [schedule, onChange]);

  if (schedule === null) return null; // database update pending
  if (!schedule) return null;
  const allRecommended = AUTOMATION_PARTS.every((p) => schedule[hourKey(p)] === recommended[p]);
  const zones = Array.from(new Set([schedule.timeZone, browserTimeZone() ?? schedule.timeZone, ...US_ZONES]));

  return (
    <div className="card p-3" data-testid="automation-schedule">
      <p className="text-sm font-medium">When automations run</p>
      <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
        Each runs once a day, within the hour you pick. The recommended times give the best chance of a sale.
      </p>
      <div className="mt-2 flex flex-col gap-2">
        {AUTOMATION_PARTS.map((p) => {
          const h = schedule[hourKey(p)];
          const rec = recommended[p];
          return (
            <div key={p} className="text-xs">
              <div className="flex items-center gap-2">
                <span className="flex-1 font-medium">{PART_TEXT[p].title}</span>
                <select aria-label={`${PART_TEXT[p].title} time`} className="input py-1" value={h} onChange={(e) => onChange({ [hourKey(p)]: Number(e.target.value) } as Partial<AutomationSchedule>)}>
                  {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{hourLabel(i)}{i === rec ? " (Recommended)" : ""}</option>)}
                </select>
              </div>
              <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
                {h === rec ? <><span className="font-medium" style={{ color: "var(--success)" }}>Recommended.</span> {PART_TEXT[p].why}</> : <>Recommended: {hourLabel(rec)}. {PART_TEXT[p].why}</>}
              </p>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11px] flex-wrap" style={{ color: "var(--text-tertiary)" }}>
        <label className="flex items-center gap-1">Time zone
          <select aria-label="Time zone" className="input py-0.5 text-[11px]" value={schedule.timeZone} onChange={(e) => onChange({ timeZone: e.target.value })}>
            {zones.map((z) => <option key={z} value={z}>{z.replace(/^.*\//, "").replace(/_/g, " ")}</option>)}
          </select>
        </label>
        {!allRecommended && (
          <button type="button" className="underline" onClick={() => onChange({ morningHour: recommended.morning, offersHour: recommended.offers, bundlesHour: recommended.bundles })}>
            Use recommended times
          </button>
        )}
      </div>
    </div>
  );
}
