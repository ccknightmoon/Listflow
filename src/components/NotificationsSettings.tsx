"use client";
// Settings → Notifications (Sel chose the advisor's "daily roundup" setup).
// Top: this phone on/off + Send a test. Then: style, roundup time(s), each
// alert (Right away / In my roundup / Off), quiet hours, daily limit.
// Changing any one alert turns the style into Custom by itself.
import { useEffect, useState } from "react";
import { Loader2, Send } from "lucide-react";
import SaleAlertsSettings from "@/components/SaleAlertsSettings";
import Switch from "@/components/Switch";
import { apiFetch } from "@/lib/api";
import { confirmAction } from "@/lib/confirm";
import {
  ALERT_LABELS, ALERT_TYPES, PRESET_LABELS, hourLabel, resolveNotifications, storeNotifications, withPreset, withType,
  type AlertType, type Delivery, type NotificationPrefs, type Preset,
} from "@/lib/notifications";

const DELIVERY_LABEL: Record<Delivery, string> = { now: "Right away", roundup: "In my roundup", off: "Off" };
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export default function NotificationsSettings() {
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    apiFetch<{ settings?: { notifications?: unknown } }>("/api/settings/speed")
      .then((r) => setPrefs(resolveNotifications(r.settings?.notifications)), () => setPrefs(resolveNotifications(null)));
  }, []);

  async function save(next: NotificationPrefs) {
    const before = prefs;
    setPrefs(next);
    setSaving(true);
    setNote(null);
    try {
      await apiFetch("/api/settings/speed", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notifications: storeNotifications(next) }) });
      setNote("Saved ✓");
    } catch (e) {
      setPrefs(before);
      setNote((e as Error).message || "Couldn't save.");
    } finally {
      setSaving(false);
    }
  }

  async function setType(t: AlertType, d: Delivery) {
    if (!prefs) return;
    if (t === "approvals" && d === "off") {
      const ok = await confirmAction({
        title: "Turn off \"Waiting for your OK\" alerts?",
        message: "Automations will wait and change nothing until you open Approvals. Requests you don't see in time expire. The Home card still shows them.",
        confirmLabel: "Turn off",
        destructive: true,
      });
      if (!ok) return;
    }
    await save(withType(prefs, t, d));
  }

  async function sendTest() {
    setTesting(true);
    setNote(null);
    try {
      await apiFetch("/api/push/test", { method: "POST" });
      setNote("Test sent. It should show up in a few seconds.");
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  if (!prefs) return <Loader2 className="w-5 h-5 animate-spin" />;
  const [first, second] = prefs.roundupHours;

  return (
    <div className="space-y-4" data-testid="notifications-settings">
      <div className="space-y-2">
        <SaleAlertsSettings />
        <button type="button" className="btn w-full min-h-[44px]" onClick={sendTest} disabled={testing} data-testid="send-test">
          {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send a test
        </button>
      </div>

      <div>
        <p className="text-sm font-semibold mb-2">Style</p>
        <div className="grid grid-cols-2 gap-2">
          {(["recommended", "needs_me", "once_a_day"] as const).map((p) => {
            const on = prefs.preset === p;
            return (
              <button key={p} type="button" aria-pressed={on} className="btn min-h-[64px] text-left flex-col items-start" disabled={saving}
                style={on ? { borderColor: "var(--accent)", background: "color-mix(in srgb, var(--accent) 12%, transparent)" } : undefined}
                onClick={() => save(withPreset(prefs, p))}>
                <span className="text-sm font-medium">{PRESET_LABELS[p].title}</span>
                <span className="text-[11px]" style={{ color: "var(--text-secondary)" }}>{PRESET_LABELS[p].help}</span>
              </button>
            );
          })}
          <div className="btn min-h-[64px] text-left flex-col items-start" aria-pressed={prefs.preset === "custom"}
            style={prefs.preset === "custom" ? { borderColor: "var(--accent)", background: "color-mix(in srgb, var(--accent) 12%, transparent)" } : { opacity: 0.6 }}>
            <span className="text-sm font-medium">{PRESET_LABELS.custom.title}</span>
            <span className="text-[11px]" style={{ color: "var(--text-secondary)" }}>{prefs.preset === "custom" ? "Your own mix." : "Change any alert below."}</span>
          </div>
        </div>
        {prefs.preset === "custom" && (
          <button type="button" className="text-xs underline mt-2" onClick={() => save(withPreset(prefs, "recommended"))}>Reset to Recommended</button>
        )}
      </div>

      <div>
        <p className="text-sm font-semibold">My daily roundup</p>
        <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>Everything set to &quot;In my roundup&quot; comes as one alert at this time. Morning suits full-time sellers; evening suits part-timers.</p>
        <div className="flex gap-2 items-center flex-wrap">
          <HourSelect label="Roundup time" value={first} onChange={(h) => save({ ...prefs, roundupHours: [...new Set([h, ...(second !== undefined ? [second] : [])])].sort((a, b) => a - b) })} />
          {second !== undefined ? (
            <>
              <HourSelect label="Second roundup time" value={second} onChange={(h) => save({ ...prefs, roundupHours: [...new Set([first, h])].sort((a, b) => a - b) })} />
              <button type="button" className="text-xs underline" onClick={() => save({ ...prefs, roundupHours: [first] })}>Remove</button>
            </>
          ) : (
            <button type="button" className="text-xs underline" onClick={() => save({ ...prefs, roundupHours: [...new Set([first, first < 12 ? 19 : 8])].sort((a, b) => a - b) })}>Add a second time</button>
          )}
        </div>
        <div className="flex gap-2 mt-2">
          <button type="button" className="btn text-xs min-h-[36px]" onClick={() => save({ ...prefs, roundupHours: [8] })}>Morning (8 AM)</button>
          <button type="button" className="btn text-xs min-h-[36px]" onClick={() => save({ ...prefs, roundupHours: [19] })}>Evening (7 PM)</button>
        </div>
        {prefs.types.ship === "roundup" && first >= 15 && (
          <p className="text-[11px] mt-2" style={{ color: "var(--text-tertiary)" }}>Orders paid after your roundup show up in the next one. Ship within 1 day to keep Top Rated.</p>
        )}
      </div>

      <div>
        <p className="text-sm font-semibold mb-1">Alerts</p>
        <ul className="divide-y" style={{ borderColor: "var(--glass-line)" }}>
          {ALERT_TYPES.map((t) => (
            <li key={t} className="py-3" data-testid={`alert-${t}`}>
              <p className="text-sm font-medium">{ALERT_LABELS[t].title}
                {t === "approvals" && prefs.types.approvals === "off" && <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded" style={{ background: "var(--warning-bg, #fef3c7)", color: "var(--warning, #b45309)" }}>Off: automations may expire</span>}
              </p>
              <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
                {ALERT_LABELS[t].help}
                {t === "ship" && prefs.types.ship === "now" ? " Sent at 3 PM." : ""}
                {t === "offers" && prefs.types.offers === "roundup" ? " An offer that would expire before your roundup still comes right away." : ""}
              </p>
              <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label={ALERT_LABELS[t].title}>
                {(["now", "roundup", "off"] as Delivery[]).map((d) => {
                  const on = prefs.types[t] === d;
                  return (
                    <button key={d} type="button" role="radio" aria-checked={on} className="btn text-xs min-h-[40px] px-1" disabled={saving}
                      style={on ? { borderColor: "var(--accent)", background: "color-mix(in srgb, var(--accent) 12%, transparent)", fontWeight: 600 } : undefined}
                      onClick={() => setType(t, d)}>
                      {DELIVERY_LABEL[d]}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex items-start gap-3">
        <div className="flex-1">
          <p className="text-sm font-semibold">Quiet hours</p>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Right-away alerts wait until quiet hours end, then come as one. Your roundup still comes at its time.</p>
          {prefs.quiet.on && (
            <div className="flex items-center gap-2 mt-2 text-xs">
              From <HourSelect label="Quiet from" value={prefs.quiet.from} onChange={(h) => h !== prefs.quiet.to && save({ ...prefs, quiet: { ...prefs.quiet, from: h } })} />
              to <HourSelect label="Quiet until" value={prefs.quiet.to} onChange={(h) => h !== prefs.quiet.from && save({ ...prefs, quiet: { ...prefs.quiet, to: h } })} />
            </div>
          )}
        </div>
        <Switch label="Quiet hours" checked={prefs.quiet.on} onChange={(v) => save({ ...prefs, quiet: { ...prefs.quiet, on: v } })} disabled={saving} />
      </div>

      <div>
        <p className="text-sm font-semibold">Daily limit</p>
        <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>Most right-away alerts in a day. Past it, the rest go into your next roundup. Nothing is lost.</p>
        <select className="input min-h-[44px]" aria-label="Daily limit" value={prefs.dailyLimit ?? "none"} disabled={saving}
          onChange={(e) => save({ ...prefs, dailyLimit: e.target.value === "none" ? null : Number(e.target.value) })}>
          {[3, 5, 8, 12, 20].map((n) => <option key={n} value={n}>{n} a day</option>)}
          <option value="none">No limit</option>
        </select>
      </div>

      {note && <p className="text-xs" role="status" style={{ color: "var(--text-secondary)" }}>{note}</p>}
    </div>
  );
}

function HourSelect({ label, value, onChange }: { label: string; value: number; onChange: (h: number) => void }) {
  return (
    <select className="input min-h-[44px]" aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
    </select>
  );
}

export type { Preset };
