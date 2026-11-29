"use client";
import { useEffect, useState } from "react";
import { ChevronDown, MessageSquareText } from "lucide-react";
import { FB_TONES, moneyLabel, outcomeLabel, outcomeTone, qualityColor, statusLabel, statusTone, type FbTone, type TeamFeedback } from "@/lib/client-app-feedback-shared";

/* Client profile · what the artist told us in her app after her appointments
   (owner, 11/29/2026: "so we can have a feedback on their account"). Short on
   top — four numbers — and the answers behind a click. Hidden until she has
   filled in at least one. Information only: it changes nothing in billing. */
const soft = (tone: FbTone): React.CSSProperties => ({ backgroundColor: FB_TONES[tone].softBg, color: FB_TONES[tone].softInk });

export function AppointmentFeedback({ owner }: { owner: string }) {
  const [fb, setFb] = useState<TeamFeedback | null>(null);
  useEffect(() => {
    setFb(null);
    if (!owner) return;
    let live = true;
    fetch(`/api/clients/appointment-feedback?owner=${encodeURIComponent(owner)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live && j?.feedback) setFb(j.feedback as TeamFeedback); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [owner]);
  return fb && fb.count > 0 ? <AppointmentFeedbackView fb={fb} /> : null;
}

export function AppointmentFeedbackView({ fb }: { fb: TeamFeedback }) {
  const [open, setOpen] = useState(false);
  const Stat = ({ label, value }: { label: string; value: string }) => (
    <div className="rounded-lg bg-[#f1f5f9] px-2 py-2 text-center">
      <p className="text-sm font-semibold text-[#0e8f88]">{value}</p>
      <p className="text-xs text-[#8595a8]">{label}</p>
    </div>
  );
  return (
    <div className="rounded-xl border border-[#e4ebf2] bg-white p-4">
      <h3 className="mb-3 flex flex-wrap items-center gap-2 text-sm font-semibold text-[#34568a]">
        <MessageSquareText size={14} /> Appointment feedback
        <span className="text-xs font-normal text-[#8595a8]">from the artist · last 90 days</span>
      </h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Lead quality" value={fb.avgQuality != null ? `${fb.avgQuality} / 10` : "—"} />
        <Stat label="Showed" value={`${fb.showed} of ${fb.count}`} />
        <Stat label="Closed" value={String(fb.closed)} />
        <Stat label="Clients spent" value={moneyLabel(fb.revenue) || "$0"} />
      </div>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="mt-3 flex items-center gap-1 text-xs font-semibold text-[#0e8f88] hover:underline">
        {open ? "Hide" : "Show"} the {fb.count} answer{fb.count === 1 ? "" : "s"} <ChevronDown size={13} className={open ? "rotate-180" : ""} />
      </button>
      {open && (
        <ul className="mt-2 divide-y divide-[#eef3f8]">
          {fb.rows.map((r) => (
            <li key={r.id} className="py-2">
              <p className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="font-semibold text-[#1c2b3a]">{r.name}</span>
                {r.at && <span className="text-xs text-[#8595a8]">{new Date(r.at).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" })}</span>}
                <span className="rounded px-1.5 py-0.5 text-xs font-semibold" style={soft(statusTone(r.status))}>{statusLabel(r.status)}</span>
                {r.outcome && <span className="rounded px-1.5 py-0.5 text-xs font-semibold" style={soft(outcomeTone(r.outcome))}>{outcomeLabel(r.outcome)}{r.outcome === "closed" && r.amount != null ? ` · ${moneyLabel(r.amount)}` : ""}</span>}
                <span className="ml-auto rounded-full px-2 py-0.5 text-xs font-bold" style={{ backgroundColor: qualityColor(r.quality).color, color: qualityColor(r.quality).ink }}>{r.quality}/10</span>
              </p>
              {r.notes && <p className="mt-1 whitespace-pre-line text-xs text-[#52627a]">{r.notes}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
