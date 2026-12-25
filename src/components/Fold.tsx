"use client";

// One setting that folds: its name, one short line and its switch always
// show; the details open on tap. What's inside is only built the first time
// it's opened (no loading for things nobody looks at), then stays, so a
// half-typed value isn't lost by folding it.
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

export default function Fold({ title, summary, action, defaultOpen = false, children, testId, linkId, plain = false }: {
  title: string;
  /** One short line: what it does, or what it's set to now. */
  summary?: React.ReactNode;
  /** Always visible on the right (an on/off switch). */
  action?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  testId?: string;
  /** A link with ?open=<linkId> opens this one and scrolls to it. */
  linkId?: string;
  /** Inside a card that already has a border: a line on top instead of a box. */
  plain?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [built, setBuilt] = useState(defaultOpen);
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!linkId || new URLSearchParams(window.location.search).get("open") !== linkId) return;
    setBuilt(true);
    setOpen(true);
    ref.current?.scrollIntoView({ block: "start" });
  }, [linkId]);
  return (
    <div ref={ref} className={plain ? "border-t" : "card px-3"} style={plain ? { borderColor: "var(--glass-line)" } : undefined} data-testid={testId}>
      <div className="flex items-center gap-3">
        <button type="button" aria-expanded={open} aria-controls={built ? id : undefined} onClick={() => { setBuilt(true); setOpen(!open); }}
          className="flex-1 min-w-0 min-h-[52px] py-2 flex items-center gap-2 text-left">
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-medium">{title}</span>
            {summary && <span className="block text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>{summary}</span>}
          </span>
          <ChevronDown className={`w-4 h-4 flex-none transition-transform ${open ? "rotate-180" : ""}`} style={{ color: "var(--text-tertiary)" }} aria-hidden />
        </button>
        {action}
      </div>
      {built && <div id={id} hidden={!open} className="pb-3">{children}</div>}
    </div>
  );
}
