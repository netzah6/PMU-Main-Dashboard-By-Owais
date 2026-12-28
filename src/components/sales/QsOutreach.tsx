"use client";
import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import type { Card, ListKey, Person, Pool, QsOutreach as Data } from "@/lib/qs-outreach";

/* Sales tab (owner order #282, 12/27/2026): every outreach automation that
   leads to a Quick Start call — the texts in order, who gets it and when, and
   live GHL numbers. View only. Closed by default; numbers load on open. */

const STATE: Record<Card["state"], [string, string]> = {
  running: ["#16a34a", "running"],
  waiting: ["#d97706", "starts later"],
  paused: ["#dc2626", "paused"],
  finished: ["#9aa8b8", "finished"],
  stopped: ["#9aa8b8", "stopped"],
  off: ["#9aa8b8", "off"],
};
const n = (x: number | null | undefined) => (x === null || x === undefined ? "—" : x.toLocaleString("en-US"));

const GHL_CONTACT = "https://app.gohighlevel.com/v2/location/SfpNMJ5YU9lBkxss47lK/contacts/detail/";
const OK: Record<string, [string, string, string]> = {
  delivered: ["#e7f6ec", "#15803d", "✓ delivered"],
  failed: ["#fde8ee", "#be123c", "✕ failed"],
  sent: ["#f1f5f9", "#64748b", "sent · no delivery report"],
};
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

function Stat({ label, value, note, open, onClick }: { label: string; value: number | null; note?: string; open?: boolean; onClick?: () => void }) {
  const inner = (
    <>
      <div className="text-[15px] font-bold text-[#1f3559]">{n(value)}</div>
      <div className="text-[10px] leading-tight text-[#697a91]">{label}{onClick && <span className="text-[#34568a]"> {open ? "▾" : "▸"} names</span>}</div>
    </>
  );
  if (!onClick) return <div className="min-w-[78px] rounded-md bg-[#f6f9fc] px-2 py-1" title={note}>{inner}</div>;
  return (
    <button onClick={onClick} title={note} className={`min-w-[78px] rounded-md px-2 py-1 text-left ring-1 transition ${open ? "bg-[#e8f0fb] ring-[#9db8de]" : "bg-[#f6f9fc] ring-transparent hover:ring-[#c9d8ec]"}`}>{inner}</button>
  );
}

/** The names behind one number, with the last message each one got (owner order #292). */
export function People({ title, people }: { title: string; people: Person[] }) {
  const rank = (p: Person) => (p.last?.ok === "failed" ? 0 : p.last ? 1 : 2);
  const list = [...people].sort((a, b) => rank(a) - rank(b) || (b.last?.at ?? "").localeCompare(a.last?.at ?? ""));
  const c = { delivered: 0, failed: 0, sent: 0, none: 0 };
  for (const p of people) { if (!p.last) c.none++; else c[p.last.ok]++; }
  return (
    <div className="rounded-md border border-[#dbe5f1] bg-white">
      <div className="border-b border-[#eef2f7] px-2 py-1 text-[10px] text-[#697a91]">
        <span className="font-bold uppercase tracking-wide text-[#34568a]">{title} · {people.length}</span>
        {" "}· last message she got: {c.delivered} delivered · <span className={c.failed ? "font-semibold text-[#be123c]" : ""}>{c.failed} failed</span> · {c.sent} no delivery report{c.none ? ` · ${c.none} no message yet` : ""}
      </div>
      {list.length === 0 ? <div className="px-2 py-1.5 text-[#8a99ab]">Nobody right now.</div> : (
        <div className="max-h-[320px] divide-y divide-[#f1f4f8] overflow-y-auto">
          {list.map((p) => {
            const st = p.last ? OK[p.last.ok] : null;
            return (
              <div key={p.id + (p.note ?? "")} className="flex gap-2 px-2 py-1">
                <div className="w-[150px] shrink-0">
                  <a href={GHL_CONTACT + p.id} target="_blank" rel="noreferrer" className="font-semibold text-[#1f3559] hover:underline">{p.name}</a>
                  <div className="flex flex-wrap gap-1 text-[9px]">
                    {p.note && <span className="text-[#8a99ab]">{p.note}</span>}
                    {p.replied && <span className="rounded bg-[#e0f2fe] px-1 text-[#0369a1]">replied</span>}
                    {p.booked && <span className="rounded bg-[#ede9fe] px-1 text-[#6d28d9]">QS booked</span>}
                  </div>
                </div>
                {p.last && st ? (
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="rounded px-1 font-semibold" style={{ background: st[0], color: st[1] }} title={`GHL status: ${p.last.status}`}>{st[2]}</span>
                      <span className="text-[#697a91]">{p.last.ch === "email" ? "✉ email" : p.last.ch === "text" ? "💬 text" : "message"} · {when(p.last.at)}</span>
                    </div>
                    <div className="truncate text-[#46607f]" title={p.last.text}>{p.last.text || "(no text)"}</div>
                  </div>
                ) : <div className="flex-1 text-[#8a99ab]">No message from us in her chat yet.</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** One clear total per series (owner #293): who can get it in all, who is left out and why. */
function PoolView({ p }: { p: Pool }) {
  const out = p.leftOut.reduce((a, x) => a + x.count, 0);
  return (
    <div className="rounded-md border border-[#dbe5f1] bg-[#f8fbff] px-2 py-1.5">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
        <span><span className="text-[15px] font-bold text-[#15803d]">{n(p.canGet)}</span> <span className="font-semibold text-[#1f3559]">can get it in all</span> <span className="text-[10px] text-[#8a99ab]">· {p.canGetNote}</span></span>
        {out > 0 && <span><span className="text-[15px] font-bold text-[#a3616b]">{n(out)}</span> <span className="font-semibold text-[#1f3559]">left out</span></span>}
      </div>
      {out > 0 && (
        <div className="mt-0.5 space-y-0.5">
          {p.leftOut.map((x, i) => (
            <div key={i} className="flex gap-2"><span className="w-9 shrink-0 text-right font-semibold text-[#1f3559]">{n(x.count)}</span><span className="flex-1">{x.why}</span></div>
          ))}
        </div>
      )}
      {(p.from || p.asOf) && <div className="mt-0.5 text-[10px] text-[#8a99ab]">{p.from}{p.from && p.asOf ? " · " : ""}{p.asOf}</div>}
    </div>
  );
}

const LABEL: Record<ListKey, string> = { inNow: "In it now", waiting: "Waiting to go in", started: "Started", finished: "Finished", replied: "Replied", booked: "Booked a QS call" };

function CardView({ c }: { c: Card }) {
  const [col, word] = STATE[c.state];
  const [open, setOpen] = useState<ListKey | null>(null);
  const [more, setMore] = useState<Person[] | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreErr, setMoreErr] = useState<string | null>(null);
  const loadMore = async () => {
    setMoreBusy(true); setMoreErr(null);
    try { const r = await fetch("/api/sales/qs-outreach?list=ready"); const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); setMore(j.people); }
    catch (e) { setMoreErr(e instanceof Error ? e.message : "failed"); } finally { setMoreBusy(false); }
  };
  const can = (k: ListKey) => !!c.lists[k] && ((c[k] ?? 0) > 0 || (k === "waiting" && !!c.waitingMore));
  const click = (k: ListKey) => (can(k) ? () => setOpen(open === k ? null : k) : undefined);
  return (
    <details className="border-b border-[#eef2f7] last:border-0">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1.5 text-[12px] text-[#1f3559]">
        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: col }} />
        <span className="font-medium">{c.name}</span>
        <span className="ml-auto shrink-0 text-[10px] text-[#8a99ab]">
          {word}{c.pool ? <> · can get it <b className="text-[#1f3559]">{n(c.pool.canGet)}</b>{c.pool.leftOut.length ? <> · left out {n(c.pool.leftOut.reduce((a, x) => a + x.count, 0))}</> : null}</> : null} · replied {n(c.replied)} · booked {n(c.booked)}
        </span>
      </summary>
      <div className="mb-2 ml-3.5 space-y-2 text-[11px] text-[#46607f]">
        <div className={c.state === "paused" ? "font-semibold text-[#b91c1c]" : ""}>{c.stateNote}</div>
        {c.pool && <PoolView p={c.pool} />}
        {c.versionOk === false && <div className="rounded border border-[#f2d48a] bg-[#fff8e6] px-2 py-1 text-[#8a6100]">⚠ This automation was edited in GHL after these texts were copied (12/27). The texts below may be out of date.</div>}
        {c.state !== "paused" && c.ghlStatus.some((s) => s !== "published") && <div className="text-[#a3616b]">GHL status: {c.ghlStatus.join(", ")}</div>}

        <div className="flex flex-wrap gap-1.5">
          <Stat label="in it now" value={c.inNow} note={c.inNowNote} open={open === "inNow"} onClick={click("inNow")} />
          <Stat label="waiting to go in" value={c.waiting} note={c.waitingNote} open={open === "waiting"} onClick={click("waiting")} />
          <Stat label="started" value={c.started} open={open === "started"} onClick={click("started")} />
          <Stat label="finished" value={c.finished} open={open === "finished"} onClick={click("finished")} />
          <Stat label="replied" value={c.replied} note="wrote back after our first text (read in her chat)" open={open === "replied"} onClick={click("replied")} />
          <Stat label="booked a QS call" value={c.booked} note="has the 'quick start booked' label" open={open === "booked"} onClick={click("booked")} />
        </div>
        {open && c.lists[open] && (
          <div className="space-y-1">
            <People title={LABEL[open]} people={open === "waiting" && more ? [...c.lists[open]!, ...more] : c.lists[open]!} />
            {open === "waiting" && !!c.waitingMore && !more && (
              <button onClick={loadMore} disabled={moreBusy} className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#34568a] disabled:opacity-60">
                {moreBusy ? <><Loader2 size={10} className="animate-spin" /> Reading {c.waitingMore} chats live from GHL…</> : <>＋ Show the {c.waitingMore} on the ready list (from Tue 01/05)</>}
              </button>
            )}
            {moreErr && <div className="text-[10px] text-[#be123c]">{moreErr}</div>}
          </div>
        )}
        {(c.inNowNote || c.waitingNote || c.notFound > 0) && (
          <div className="text-[10px] text-[#8a99ab]">
            {c.inNowNote && <>In it now = {c.inNowNote}. </>}
            {c.waitingNote && <>Waiting: {c.waitingNote}. </>}
            {c.notFound > 0 && <>{c.notFound} chat{c.notFound === 1 ? "" : "s"} where our first text was not found (not counted as replied).</>}
          </div>
        )}

        <div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-[#8a99ab]">Who gets it</div>
          {c.groups.map((g, i) => (
            <div key={i} className="flex gap-2">
              <span className="flex-1">{g.who}{g.note && <span className="text-[#8a99ab]"> · {g.note}</span>}</span>
              <span className="shrink-0 text-[#34568a]">{g.when}</span>
              {g.count !== undefined && <span className="w-10 shrink-0 text-right font-semibold text-[#1f3559]">{n(g.count)}</span>}
            </div>
          ))}
        </div>

        <div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-[#8a99ab]">The messages, in order{c.state === "paused" && <span className="normal-case text-[#b91c1c]"> · not approved: the owner will give new words</span>}</div>
          <ol className="space-y-1">
            {c.messages.map((m, i) => (
              <li key={i} className="rounded-md border border-[#eef2f7] px-2 py-1">
                <div className="text-[10px] font-semibold text-[#34568a]">{i + 1}. {m.day} · {m.ch === "email" ? "✉ email" : "💬 text"}{m.subject ? ` · "${m.subject}"` : ""}</div>
                <div className="text-[#1f3559]">{m.text}</div>
              </li>
            ))}
          </ol>
          {c.branchNote && <div className="mt-1 text-[10px] text-[#8a99ab]">{c.branchNote}</div>}
        </div>
      </div>
    </details>
  );
}

export function QsOutreach({ initial = null }: { initial?: Data | null } = {}) {
  const [d, setD] = useState<Data | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = async () => {
    setBusy(true); setErr(null);
    try { const r = await fetch("/api/sales/qs-outreach"); const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); setD(j); }
    catch (e) { setErr(e instanceof Error ? e.message : "failed"); } finally { setBusy(false); }
  };
  return (
    <details className="group rounded-lg border border-[#e4ebf2] bg-white px-3 py-1.5" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !d && !busy) load(); }}>
      <summary className="cursor-pointer list-none text-[12px] font-semibold text-[#34568a]">
        <span className="inline-block transition-transform group-open:rotate-90">▸</span> 📨 Quick Start outreach · {d ? `${d.cards.filter((c) => c.state !== "stopped").length} series now or coming` : "texts + live numbers"}
        {d && <span className="font-normal text-[#8a99ab]"> · read live from GHL {new Date(d.checkedAt).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" })}</span>}
      </summary>
      <div className="mt-1">
        {busy && <div className="flex items-center gap-2 py-2 text-[12px] text-[#697a91]"><Loader2 size={13} className="animate-spin" /> Reading every chat live from GHL… about a minute.</div>}
        {err && <div className="my-1 rounded border border-[#f5c2cf] bg-[#fde8ee] px-2 py-1 text-[12px] text-[#be123c]">{err}</div>}
        {d && (
          <>
            {d.errors.map((e, i) => <div key={i} className="text-[11px] text-[#a3616b]">{e}</div>)}
            {d.cards.filter((c) => c.state !== "stopped").map((c) => <CardView key={c.key} c={c} />)}
            {d.cards.some((c) => c.state === "stopped") && (
              <details className="group/old mt-1 rounded-md bg-[#f8fafc] px-2 py-1">
                <summary className="cursor-pointer list-none text-[11px] text-[#697a91]">
                  <span className="inline-block transition-transform group-open/old:rotate-90">▸</span> Old groups, stopped ({d.cards.filter((c) => c.state === "stopped").length}) · no more texts go out from these
                </summary>
                {d.cards.filter((c) => c.state === "stopped").map((c) => <CardView key={c.key} c={c} />)}
              </details>
            )}
            <div className="mt-1 text-[10px] text-[#8a99ab]">
              Not shown: the old-leads series (parked by the owner). Built but nobody enters it: {d.off.map((o) => `${o.name} (${o.note})`).join("; ")}.
              <button onClick={load} disabled={busy} className="ml-2 inline-flex items-center gap-1 font-semibold text-[#34568a] disabled:opacity-50"><RefreshCw size={10} /> Read again</button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}
