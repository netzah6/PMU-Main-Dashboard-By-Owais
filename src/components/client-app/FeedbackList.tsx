"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Loader2, Pencil } from "lucide-react";
import {
  FB_NOTES_MAX, FB_OUTCOMES, FB_STATUSES, FB_TONES, moneyLabel, outcomeLabel, outcomeTone, qualityColor, statusLabel, statusTone,
  type FbAnswer, type FbAppt, type FbOutcome, type FbStatus, type FbTone,
} from "@/lib/client-app-feedback-shared";

/* "How did it go?" (owner, 11/29/2026): one short form per appointment —
   status, lead quality 1–10, outcome, what the client spent, notes for the
   team. One appointment is open at a time and the Save button shows it is
   working. The outcome is asked only when the client showed, the amount only
   when she closed.

   Owner, same day: "can we make it with less scrolling?" — so the whole form
   fits on one phone screen: the four statuses share one row, short labels,
   the amount sits on its label's line, and the notes box is one line that
   grows as she types. */

const CHIP = "rounded-xl border text-[13px] font-bold leading-tight active:opacity-80";
const OFF = "border-[#d7e0ea] bg-white text-[#1c2b3a]";
/* The picked choice takes its meaning's color (owner, 11/29/2026): green =
   good, yellow = moved, soft coral = it did not happen / no sale. */
const picked = (tone: FbTone): React.CSSProperties => ({ backgroundColor: FB_TONES[tone].solid, borderColor: FB_TONES[tone].solid, color: FB_TONES[tone].ink });
const LABEL = "text-[11px] font-bold uppercase tracking-wide text-[#52627a]";

function Form({ token, a, onSaved }: { token: string; a: FbAppt; onSaved: () => void }) {
  const init = a.answer;
  const [status, setStatus] = useState<FbStatus | null>(init?.status ?? a.hint);
  const [quality, setQuality] = useState<number | null>(init?.quality ?? null);
  const [outcome, setOutcome] = useState<FbOutcome | null>(init?.outcome ?? null);
  const [amount, setAmount] = useState(init?.amount != null ? String(init.amount) : "");
  const [notes, setNotes] = useState(init?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The notes box starts as one line and grows with what she types.
  const noteBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = noteBox.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 160)}px`;
  }, [notes]);

  const showed = status === "showed";
  const missing = !status ? "Pick the status" : quality == null ? "Pick the lead quality"
    : showed && !outcome ? "Pick the outcome"
    : showed && outcome === "closed" && !amount.trim() ? "Add the amount"
    : showed && outcome === "other" && !notes.trim() ? "Add a note" : null;

  const save = async () => {
    if (missing || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/client-app/feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, id: a.id, status, quality, outcome: showed ? outcome : null, amount: showed && outcome === "closed" ? amount : null, notes }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || "Couldn't save — please try again");
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save — please try again");
    } finally { setBusy(false); }
  };

  const otherNote = showed && outcome === "other";
  return (
    <div className="space-y-2.5 pb-3" data-panel>
      <div>
        <p className={LABEL}>Status</p>
        {/* All four on ONE row, on every phone: each column is as wide as its word needs. */}
        <div className="mt-1 grid gap-1" style={{ gridTemplateColumns: "6.5fr 10fr 7fr 8.5fr" }}>
          {FB_STATUSES.map((s) => (
            <button key={s.key} type="button" aria-pressed={status === s.key} onClick={() => setStatus(s.key)}
              style={status === s.key ? picked(statusTone(s.key)) : undefined}
              className={`${CHIP} min-w-0 whitespace-nowrap px-0 py-2.5 !text-xs ${status === s.key ? "" : OFF}`}>{s.label}</button>
          ))}
        </div>
      </div>

      <div>
        <p className={`${LABEL} flex items-baseline`}>Lead quality <span className="ml-auto font-semibold normal-case tracking-normal text-[#8595a8]">1 poor · 10 perfect</span></p>
        <div className="mt-1 grid grid-cols-10 gap-1">
          {/* Red at 1, yellow in the middle, green at 10: a light tint until picked, then the full color. */}
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
            const c = qualityColor(n), on = quality === n;
            return (
              <button key={n} type="button" aria-pressed={on} aria-label={`Lead quality ${n} of 10`} onClick={() => setQuality(n)}
                style={on
                  ? { backgroundColor: c.color, borderColor: c.color, color: c.ink, boxShadow: `0 0 0 2px #fff, 0 0 0 4px ${c.color}` }
                  : { backgroundColor: `${c.color}55`, borderColor: `${c.color}`, color: "#1c2b3a" }}
                className="rounded-lg border py-2 text-sm font-bold active:opacity-80">{n}</button>
            );
          })}
        </div>
      </div>

      {showed && (
        <div>
          <p className={LABEL}>Outcome</p>
          <div className="mt-1 grid grid-cols-2 gap-1.5">
            {FB_OUTCOMES.map((o) => (
              <button key={o.key} type="button" aria-pressed={outcome === o.key} onClick={() => setOutcome(o.key)}
                style={outcome === o.key ? picked(outcomeTone(o.key)) : undefined}
                className={`${CHIP} px-2 py-2 ${outcome === o.key ? "" : OFF}`}>{o.label}</button>
            ))}
          </div>
        </div>
      )}

      {showed && outcome === "closed" && (
        <div className="flex items-center gap-2">
          <label htmlFor={`amt-${a.id}`} className={`${LABEL} flex-1`}>How much did the client spend?</label>
          <div className="flex w-32 shrink-0 items-center rounded-xl border border-[#d7e0ea] bg-white px-2.5">
            <span className="text-base font-bold text-[#7b8a9c]">$</span>
            <input id={`amt-${a.id}`} inputMode="decimal" autoComplete="off" placeholder="450" value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, "").slice(0, 9))}
              className="w-full bg-transparent px-1.5 py-2 text-base font-bold text-[#1c2b3a] outline-none placeholder:font-semibold placeholder:text-[#b6c1ce]" />
          </div>
        </div>
      )}

      <textarea ref={noteBox} rows={1} maxLength={FB_NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)}
        aria-label="Notes for the team" placeholder={otherNote ? "Notes for the team — what happened?" : "Notes for the team (optional)"}
        className="block max-h-40 w-full resize-none rounded-xl border border-[#d7e0ea] bg-white px-3 py-2 text-base text-[#1c2b3a] outline-none placeholder:text-[#b6c1ce]" />

      <button type="button" onClick={() => void save()} disabled={!!missing || busy}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#15B7AE] px-3 py-2.5 text-sm font-bold text-white active:opacity-80 disabled:opacity-60">
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
        {busy ? "Saving…" : missing ?? "Save"}
      </button>
      {err && <p className="rounded-xl bg-[#fde8ee] px-3 py-2 text-center text-xs font-semibold text-[#be123c]">{err}</p>}
    </div>
  );
}

/** "Showed · Closed · $450" + "Quality 8". */
const summary = (x: FbAnswer) => [statusLabel(x.status), outcomeLabel(x.outcome), x.outcome === "closed" ? moneyLabel(x.amount) : ""].filter(Boolean).join(" · ");

export function FeedbackList({ token, todo, done }: { token: string; todo: FbAppt[]; done: FbAppt[] }) {
  const router = useRouter();
  /* Saved just now: taken off the list at once — reading her calendar again
     takes a few seconds, and the row must not sit there looking unsaved. */
  const [gone, setGone] = useState<string[]>([]);
  const left = todo.filter((a) => !gone.includes(a.id));
  const [open, setOpen] = useState<string | null>(todo[0]?.id ?? null);
  const [saved, setSaved] = useState<string | null>(null);
  const onSaved = (a: FbAppt) => {
    setSaved(a.name);
    const rest = left.filter((x) => x.id !== a.id);
    // From the to-do list: straight on to the next one. An edit just closes.
    setOpen(a.answer ? null : rest[0]?.id ?? null);
    if (!a.answer) setGone((g) => [...g, a.id]);
    router.refresh();
  };

  return (
    <>
      {saved && (
        <p className="flex items-center gap-1.5 rounded-xl bg-[#e6f7ee] px-3 py-2.5 text-sm font-semibold text-[#15803d]"><Check size={15} /> Saved for {saved}. Thank you!</p>
      )}

      <section className="rounded-2xl border border-[#bfe9e5] bg-white px-4 py-3">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#0e8f88]">
          To fill in <span className="rounded-full bg-[#15B7AE] px-2 py-0.5 text-xs font-extrabold text-white">{left.length}</span>
        </p>
        {left.length === 0
          ? <p className="mt-1 text-sm text-[#7b8a9c]">All done. Thank you! 🎉</p>
          : (
            <ul>
              {left.map((a) => (
                <li key={a.id} className="border-b border-[#eef3f8] last:border-0">
                  <button type="button" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id} className="flex w-full items-center gap-2 py-2 text-left active:opacity-70">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[#1c2b3a]">{a.name}</span>
                      <span className="block text-xs text-[#7b8a9c]">{a.when}</span>
                    </span>
                    <span className={`flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${open === a.id ? "border-[#d7e0ea] bg-white text-[#52627a]" : "border-[#15B7AE] bg-[#15B7AE] text-white"}`}>
                      {open === a.id ? "Close" : "Fill in"} <ChevronDown size={13} className={open === a.id ? "rotate-180" : ""} />
                    </span>
                  </button>
                  {open === a.id && <Form token={token} a={a} onSaved={() => onSaved(a)} />}
                </li>
              ))}
            </ul>
          )}
      </section>

      {done.length > 0 && (
        <section className="rounded-2xl border border-[#e4ebf2] bg-white px-4 py-3">
          <p className="text-sm font-bold text-[#1c2b3a]">Filled in</p>
          <ul className="mt-1">
            {done.map((a) => a.answer && (
              <li key={a.id} className="border-b border-[#eef3f8] last:border-0">
                <button type="button" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id} aria-label={`Change what you filled in for ${a.name}`} className="flex w-full items-center gap-2 py-2 text-left active:opacity-70">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[#1c2b3a]">{a.name}</span>
                    {/* Her answer first: when the line is cut short, it is the date that goes. */}
                    <span className="block truncate text-xs text-[#7b8a9c]"><b className="font-semibold text-[#52627a]">{summary(a.answer)}</b>{a.when ? ` · ${a.when}` : ""}</span>
                  </span>
                  <span className="shrink-0 rounded-full px-2 py-1 text-xs font-bold" style={{ backgroundColor: qualityColor(a.answer.quality).color, color: qualityColor(a.answer.quality).ink }}>{a.answer.quality}/10</span>
                  <Pencil size={14} className="shrink-0 text-[#9aa8b8]" />
                </button>
                {open === a.id && <Form token={token} a={a} onSaved={() => onSaved(a)} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
