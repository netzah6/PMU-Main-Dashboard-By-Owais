"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Loader2, Pencil } from "lucide-react";
import {
  FB_NOTES_MAX, FB_OUTCOMES, FB_STATUSES, moneyLabel, outcomeLabel, statusLabel,
  type FbAnswer, type FbAppt, type FbOutcome, type FbStatus,
} from "@/lib/client-app-feedback-shared";

/* "How did it go?" (owner, 11/29/2026): one short form per appointment —
   status, lead quality 1–10, outcome, what the client spent, notes for the
   team. One appointment is open at a time; every tap target is thumb-sized;
   the Save button shows it is working. The outcome is asked only when the
   client showed, the amount only when she closed. */

const CHIP = "rounded-xl border px-3 py-2.5 text-sm font-bold active:opacity-80";
const ON = "border-[#15B7AE] bg-[#15B7AE] text-white";
const OFF = "border-[#d7e0ea] bg-white text-[#1c2b3a]";
const LABEL = "mt-3 text-xs font-bold uppercase tracking-wide text-[#52627a]";

function Form({ token, a, onSaved }: { token: string; a: FbAppt; onSaved: () => void }) {
  const init = a.answer;
  const [status, setStatus] = useState<FbStatus | null>(init?.status ?? a.hint);
  const [quality, setQuality] = useState<number | null>(init?.quality ?? null);
  const [outcome, setOutcome] = useState<FbOutcome | null>(init?.outcome ?? null);
  const [amount, setAmount] = useState(init?.amount != null ? String(init.amount) : "");
  const [notes, setNotes] = useState(init?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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

  return (
    <div className="mb-3 rounded-xl border border-[#e4ebf2] bg-[#f8fafc] p-3" data-panel>
      <p className="text-xs font-bold uppercase tracking-wide text-[#52627a]">Status of the appointment</p>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        {FB_STATUSES.map((s) => (
          <button key={s.key} type="button" aria-pressed={status === s.key} onClick={() => setStatus(s.key)} className={`${CHIP} ${status === s.key ? ON : OFF}`}>{s.label}</button>
        ))}
      </div>

      <p className={LABEL}>Lead quality</p>
      <div className="mt-1.5 grid grid-cols-10 gap-1">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button key={n} type="button" aria-pressed={quality === n} aria-label={`Lead quality ${n} of 10`} onClick={() => setQuality(n)}
            className={`rounded-lg border py-2.5 text-sm font-bold active:opacity-80 ${quality === n ? ON : OFF}`}>{n}</button>
        ))}
      </div>
      <p className="mt-1 flex justify-between text-[11px] font-semibold text-[#8595a8]"><span>1 = poor</span><span>10 = perfect</span></p>

      {showed && (
        <>
          <p className={LABEL}>What was the outcome?</p>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            {FB_OUTCOMES.map((o) => (
              <button key={o.key} type="button" aria-pressed={outcome === o.key} onClick={() => setOutcome(o.key)} className={`${CHIP} ${outcome === o.key ? ON : OFF}`}>{o.label}</button>
            ))}
          </div>
        </>
      )}

      {showed && outcome === "closed" && (
        <>
          <label htmlFor={`amt-${a.id}`} className={`${LABEL} block`}>How much did the client spend?</label>
          <div className="mt-1.5 flex items-center rounded-xl border border-[#d7e0ea] bg-white px-3">
            <span className="text-base font-bold text-[#7b8a9c]">$</span>
            <input id={`amt-${a.id}`} inputMode="decimal" autoComplete="off" placeholder="450" value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, "").slice(0, 9))}
              className="w-full bg-transparent px-2 py-2.5 text-base font-bold text-[#1c2b3a] outline-none placeholder:font-semibold placeholder:text-[#b6c1ce]" />
          </div>
        </>
      )}

      <label htmlFor={`note-${a.id}`} className={`${LABEL} block`}>Notes for the team{showed && outcome === "other" ? "" : " (optional)"}</label>
      <textarea id={`note-${a.id}`} rows={3} maxLength={FB_NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)}
        placeholder={showed && outcome === "other" ? "Tell us what happened" : "Anything we should know about this client"}
        className="mt-1.5 w-full rounded-xl border border-[#d7e0ea] bg-white px-3 py-2.5 text-base text-[#1c2b3a] outline-none placeholder:text-[#b6c1ce]" />

      <button type="button" onClick={() => void save()} disabled={!!missing || busy}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#15B7AE] px-3 py-3 text-sm font-bold text-white active:opacity-80 disabled:opacity-60">
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
        {busy ? "Saving…" : missing ?? "Save"}
      </button>
      {err && <p className="mt-2 rounded-xl bg-[#fde8ee] px-3 py-2 text-center text-xs font-semibold text-[#be123c]">{err}</p>}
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
        <p className="text-xs font-semibold uppercase tracking-wide text-[#0e8f88]">To fill in</p>
        <p className="text-3xl font-extrabold text-[#1c2b3a]">{left.length}</p>
        {left.length === 0
          ? <p className="text-sm text-[#7b8a9c]">All done. Thank you! 🎉</p>
          : (
            <ul className="mt-1">
              {left.map((a) => (
                <li key={a.id} className="border-b border-[#eef3f8] last:border-0">
                  <button type="button" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id} className="flex w-full items-center gap-2 py-2.5 text-left active:opacity-70">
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
                <button type="button" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id} aria-label={`Change what you filled in for ${a.name}`} className="flex w-full items-center gap-2 py-2.5 text-left active:opacity-70">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[#1c2b3a]">{a.name}</span>
                    <span className="block truncate text-xs font-semibold text-[#52627a]">{summary(a.answer)}</span>
                    {a.when && <span className="block truncate text-xs text-[#7b8a9c]">{a.when}</span>}
                  </span>
                  <span className="shrink-0 rounded-full bg-[#e6f7f5] px-2 py-1 text-xs font-bold text-[#0e8f88]">{a.answer.quality}/10</span>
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
