"use client";
import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { summarize, waitWords, type Run, type RunPerson, type SentText, type Summary } from "@/lib/sales-outreach-track";

/* "Send texts" tracking (owner 432, 12/31/2026): per send — who got it, which text and
   when, delivered or failed, who replied, and the reply rate per text and overall. */

export type RunRow = { id: string; test?: boolean; startedAt: string; status: Run["status"]; texts: number; sum: Summary };
const LOC = "SfpNMJ5YU9lBkxss47lK";
const when = (s?: string) => (s ? new Date(s).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) : "");
const pct = (r: number | null) => (r === null ? "–" : `${r}%`);
const STATUS = { sending: "sending", stopped: "stopped", done: "done" } as const;
const WHY: Partial<Record<NonNullable<RunPerson["done"]>, string>> = { booked: "Booked a call", client: "Is a client, stopped", failed: "Failed, no more texts" };
type Filter = "all" | "replied" | "failed" | "stop";
const failed = (p: RunPerson) => p.done === "failed" || p.log.some((s) => s.status === "failed");

function Mark({ s }: { s?: SentText }) {
  if (!s) return <span className="text-[#b6c2d1]">–</span>;
  const c = s.status === "delivered" ? "text-[#15803d]" : s.status === "failed" ? "text-[#be123c]" : "text-[#697a91]";
  return <span className={`whitespace-nowrap ${c}`} title={s.err}>{s.status === "delivered" ? "✓ Delivered" : s.status === "failed" ? "✕ Failed" : "Sent"} <span className="text-[#697a91]">{when(s.at)}</span></span>;
}

export function RunDetail({ run }: { run: Run }) {
  const [f, setF] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const s = summarize(run);
  const list = run.people.filter((p) => (f === "all" || (f === "replied" ? p.reply : f === "stop" ? p.optedOut : failed(p))) && p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const shown = all ? list : list.slice(0, 50);
  const tiles: [string, string, string?][] = [["Got a text", `${s.got} of ${s.people}`], ["Replied", String(s.replied), "text-[#15803d]"], ["Reply rate", pct(s.rate), "text-[#15803d]"], ["Failed", String(s.failed), s.failed ? "text-[#be123c]" : ""], ["Asked to stop", String(s.optedOut)]];
  const chips: [Filter, string, number][] = [["all", "Everyone", s.people], ["replied", "Replied", s.replied], ["failed", "Failed", run.people.filter(failed).length], ["stop", "Asked to stop", s.optedOut]];
  return (
    <div className="mt-1.5 space-y-2">
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {tiles.map(([k, v, c]) => <div key={k} className="rounded border border-[#e4ebf2] px-2 py-1"><div className="text-[10px] text-[#697a91]">{k}</div><div className={`text-[15px] font-bold ${c ?? ""}`}>{v}</div></div>)}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[11px]">
          <thead className="text-[10px] text-[#697a91]"><tr><th className="py-0.5 pr-2 font-medium">Text</th><th className="px-2 font-medium">Sent</th><th className="px-2 font-medium">Delivered</th><th className="px-2 font-medium">Failed</th><th className="px-2 font-medium">Replied</th><th className="px-2 font-medium">Reply rate</th></tr></thead>
          <tbody>{s.texts.map((t, i) => (
            <tr key={i} className="border-t border-[#eef2f7]">
              <td className="min-w-[180px] py-1 pr-2"><b className="text-[#34568a]">Text {i + 1}</b>{i > 0 && <span className="text-[#697a91]"> · {waitWords(run.steps[i])} later</span>}<div className="line-clamp-2 text-[#697a91]" title={run.steps[i].text}>{run.steps[i].text}</div></td>
              <td className="px-2">{t.sent}</td><td className="px-2">{t.delivered}</td><td className={`px-2 ${t.failed ? "text-[#be123c]" : ""}`}>{t.failed}</td><td className="px-2">{t.replied}</td><td className="px-2 font-bold text-[#15803d]">{pct(t.rate)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {chips.map(([k, label, n]) => <button key={k} onClick={() => setF(k)} className={`rounded-full border px-2 py-0.5 text-[11px] ${f === k ? "border-[#34568a] bg-[#34568a] text-white" : "border-[#d5dfeb] text-[#46607f]"}`}>{label} {n}</button>)}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="find a name" className="w-28 rounded border border-[#d5dfeb] px-1.5 py-0.5 text-[11px]" />
      </div>
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-left text-[11px]">
          <thead className="text-[10px] text-[#697a91]"><tr><th className="py-0.5 pr-2 font-medium">Artist</th>{run.steps.map((_, i) => <th key={i} className="px-2 font-medium">Text {i + 1}</th>)}<th className="px-2 font-medium">Reply</th></tr></thead>
          <tbody>{shown.map((p) => (
            <tr key={p.id} className="border-t border-[#eef2f7] align-top">
              <td className="whitespace-nowrap py-1 pr-2 font-semibold"><a href={`https://app.gohighlevel.com/v2/location/${LOC}/contacts/detail/${p.id}`} target="_blank" rel="noreferrer" className="hover:underline">{p.name}</a></td>
              {run.steps.map((_, i) => <td key={i} className="px-2 py-1"><Mark s={p.log.find((x) => x.step === i)} /></td>)}
              <td className="min-w-[160px] px-2 py-1">
                {p.reply && <div><span className="font-semibold text-[#15803d]">“{p.reply.text}”</span> <span className="whitespace-nowrap text-[#697a91]">{when(p.reply.at)}, after text {p.reply.step + 1}</span></div>}
                {p.optedOut ? <div className="text-[#be123c]">Asked to stop</div> : p.done && WHY[p.done] ? <div className="text-[#697a91]">{WHY[p.done]}</div> : p.done === "stop" ? <div className="text-[#697a91]">On the stop list</div> : p.done === "replied" && !p.reply ? <div className="text-[#697a91]">Answered another way (call)</div> : null}
              </td>
            </tr>
          ))}</tbody>
        </table>
        {!list.length && <div className="py-1 text-[11px] text-[#697a91]">Nobody here.</div>}
      </div>
      {list.length > shown.length && <button onClick={() => setAll(true)} className="text-[11px] font-semibold text-[#34568a] underline">Show all {list.length}</button>}
      <div className="text-[10px] text-[#697a91]">Reply rate = artists who replied by text ÷ artists who got the text. A reply counts for the last text before it. “Stop” is not counted as a reply. Times are Pacific. Last read {when(run.trackedAt)}; replies are read for 14 days.</div>
    </div>
  );
}

export function OutreachTracking({ rows, onChange, initialOpen = null }: { rows: RunRow[]; onChange: () => void; initialOpen?: Run | null }) {
  const [open, setOpen] = useState<Run | null>(initialOpen);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const post = async (action: string, runId: string) => {
    setBusy(action + runId); setErr(null);
    try {
      const r = await fetch("/api/sales/outreach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, runId }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j;
    } catch (e) { setErr(e instanceof Error ? e.message : "failed"); return null; } finally { setBusy(null); }
  };
  const toggle = async (id: string) => {
    if (open?.id === id) { setOpen(null); return; }
    setBusy("open" + id); setErr(null);
    try { const r = await fetch(`/api/sales/outreach?run=${id}`); const j = await r.json(); if (!r.ok) throw new Error(j.error); setOpen(j.run); }
    catch (e) { setErr(e instanceof Error ? e.message : "failed"); } finally { setBusy(null); }
  };
  if (!rows.length) return null;
  return (
    <section className="rounded-md bg-white p-2">
      <div className="mb-1 font-semibold">4 · Who got it and who replied</div>
      {err && <div className="mb-1 rounded bg-[#fde8ee] px-2 py-1 text-[#be123c]">{err}</div>}
      {rows.map((r) => (
        <div key={r.id} className="border-t border-[#eef2f7] py-1 first:border-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <button onClick={() => toggle(r.id)} className="inline-flex items-center gap-1 font-semibold">{busy === "open" + r.id ? <Loader2 size={12} className="animate-spin" /> : open?.id === r.id ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{when(r.startedAt)}</button>
            {r.test && <span className="rounded bg-[#fff7e6] px-1 font-semibold text-[#92400e]">TEST</span>}
            <span>{r.sum.people} {r.sum.people === 1 ? "artist" : "artists"} · {r.texts} {r.texts === 1 ? "text" : "texts"}</span>
            <span className="font-semibold text-[#15803d]">{r.sum.replied} replied ({pct(r.sum.rate)})</span>
            {r.sum.failed > 0 && <span className="text-[#be123c]">{r.sum.failed} failed</span>}
            <span className={r.status === "sending" ? "font-semibold text-[#15803d]" : "text-[#697a91]"}>{STATUS[r.status]}{r.sum.waiting ? ` · ${r.sum.waiting} still in it` : ""}</span>
            <span className="ml-auto flex gap-1">
              {open?.id === r.id && <button disabled={!!busy} onClick={async () => { const j = await post("track", r.id); if (j) { setOpen(j.run); if (j.note) setErr(j.note); onChange(); } }} className="inline-flex items-center gap-1 rounded bg-[#e8eef7] px-2 py-0.5 font-semibold text-[#34568a] disabled:opacity-50">{busy === "track" + r.id ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} Read again</button>}
              {r.status === "sending" && <button disabled={!!busy} onClick={async () => { if (window.confirm("Stop these texts? Nobody gets another one.") && (await post("stop", r.id))) onChange(); }} className="rounded border border-[#be123c] px-2 py-0.5 font-semibold text-[#be123c] disabled:opacity-50">■ Stop</button>}
            </span>
          </div>
          {open?.id === r.id && <RunDetail run={open} />}
        </div>
      ))}
    </section>
  );
}
