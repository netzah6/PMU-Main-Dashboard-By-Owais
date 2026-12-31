"use client";
import { Fragment, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import type { StageBox as Data, Series } from "@/lib/stage-box";
import { OutreachBuilderLoader } from "@/components/sales/OutreachBuilder";

/* Sales tab (owner order #295, 12/28/2026): one row per sales stage — how many
   people are in it, which messages they get, how many are in those messages now or
   waiting, and how many signed. The words open with a click, marked approved or not.
   View only. Closed by default; numbers load live from GHL on open. */

const n = (x: number | null | undefined) => (x === null || x === undefined ? "—" : x.toLocaleString("en-US"));
const STATUS: Record<string, string> = { On: "#15803d", Paused: "#b91c1c", "Starts 01/05": "#b45309" };

function Words({ s }: { s: Series }) {
  return (
    <div className="rounded-md border border-[#dbe5f1] bg-white px-2 py-1.5">
      <div className="mb-1 flex items-center gap-2 text-[11px]">
        <span className="font-semibold text-[#1f3559]">{s.name}</span>
        {s.approved
          ? <span className="rounded bg-[#e7f6ec] px-1.5 font-semibold text-[#15803d]">✓ Approved by you</span>
          : <span className="rounded bg-[#fde8ee] px-1.5 font-semibold text-[#be123c]">Not approved</span>}
      </div>
      <ol className="space-y-1">
        {s.messages.map((m, i) => (
          <li key={i} className="text-[11px] text-[#1f3559]">
            <span className="font-semibold text-[#34568a]">{i + 1}. {m.day} · {m.ch === "email" ? "email" : "text"}:</span> {m.subject ? `"${m.subject}" · ` : ""}{m.text}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function StageBox({ initial = null, openSeries = null, openLeft = null }: { initial?: Data | null; openSeries?: string | null; openLeft?: string | null } = {}) {
  const [d, setD] = useState<Data | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(openSeries);
  const [leftOpen, setLeftOpen] = useState<string | null>(openLeft);
  const load = async () => {
    setBusy(true); setErr(null);
    try { const r = await fetch("/api/sales/stage-box"); const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); setD(j); }
    catch (e) { setErr(e instanceof Error ? e.message : "failed"); } finally { setBusy(false); }
  };
  const th = "px-2 py-1 text-left text-[10px] font-semibold uppercase tracking-wide text-[#8a99ab]";
  const td = "px-2 py-1 align-top";
  return (
    <details className="group rounded-lg border border-[#e4ebf2] bg-white px-3 py-1.5" open={!!initial} onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !d && !busy) load(); }}>
      <summary className="cursor-pointer list-none text-[12px] font-semibold text-[#34568a]">
        <span className="inline-block transition-transform group-open:rotate-90">▸</span> 📨 Messages by stage
        {d && <span className="font-normal text-[#8a99ab]"> · live from GHL {new Date(d.checkedAt).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" })}</span>}
      </summary>
      <div className="mt-1">
        {busy && <div className="flex items-center gap-2 py-2 text-[12px] text-[#697a91]"><Loader2 size={13} className="animate-spin" /> Reading GHL… about a minute.</div>}
        {err && <div className="my-1 rounded border border-[#f5c2cf] bg-[#fde8ee] px-2 py-1 text-[12px] text-[#be123c]">{err}</div>}
        {d && (
          <>
            {/* fixed widths: an opened message must not push the columns around */}
            <table className="w-full table-fixed border-collapse text-[12px] text-[#1f3559]">
              <colgroup>
                <col className="w-[13%]" /><col className="w-[6%]" /><col className="w-[29%]" />
                <col className="w-[10%]" /><col className="w-[10%]" /><col className="w-[10%]" /><col className="w-[11%]" /><col className="w-[11%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-[#e4ebf2]">
                  <th className={th}>Stage</th><th className={`${th} text-right`}>People</th><th className={th}>Messages they get</th>
                  <th className={`${th} text-right`}>Getting the messages now</th><th className={`${th} text-right`}>On the list, not started yet</th><th className={`${th} text-right`}>Left out</th>
                  <th className={`${th} text-right`}>Booked a Quick Start call</th><th className={`${th} text-right`}>Ended, no call booked</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => {
                  const parts = r.parts.length ? r.parts : [null];
                  // Opened words / "left out" rows go AFTER the stage's own rows: a row
                  // put between them breaks the cells that span the stage's rows (12/28).
                  const openI = parts.findIndex((_, i) => open === `${r.stage}-${i}`);
                  const openS = openI >= 0 && parts[openI] ? d.series[parts[openI]!.series] : null;
                  return <Fragment key={r.stage}>{parts.map((p, i) => {
                    const s = p ? d.series[p.series] : null;
                    const key = `${r.stage}-${i}`;
                    return (
                      <Fragment key={key}>
                        <tr className={i === parts.length - 1 ? "border-b border-[#eef2f7]" : ""}>
                          {i === 0 && <td className={`${td} font-semibold`} rowSpan={parts.length}>{r.stage}</td>}
                          {i === 0 && <td className={`${td} text-right font-bold`} rowSpan={parts.length}>{n(r.people)}</td>}
                          <td className={td}>
                            {s ? (
                              <button onClick={() => setOpen(open === key ? null : key)} className="inline-flex flex-wrap items-center gap-1.5 text-left">
                                <span className="font-medium text-[#34568a] underline decoration-dotted underline-offset-2">{s.name}</span>
                                <span className="text-[10px] font-semibold" style={{ color: STATUS[s.status] ?? "#64748b" }}>{s.status}</span>
                                {s.approved
                                  ? <span className="rounded bg-[#e7f6ec] px-1 text-[10px] font-semibold text-[#15803d]">✓ approved</span>
                                  : <span className="rounded bg-[#fde8ee] px-1 text-[10px] font-semibold text-[#be123c]">not approved</span>}
                              </button>
                            ) : <span className="text-[#8a99ab]">None</span>}
                            {p?.next && <div className="mt-0.5 text-[10px] text-[#697a91]">🕒 {p.next}</div>}
                          </td>
                          <td className={`${td} text-right`}>{p ? n(p.inNow) : ""}</td>
                          <td className={`${td} text-right`}>{p ? n(p.waiting) : ""}</td>
                          {i === 0 && <td className={`${td} text-right`} rowSpan={parts.length}>
                            {r.left ? <button onClick={() => setLeftOpen(leftOpen === r.stage ? null : r.stage)} className="font-semibold text-[#b45309] underline decoration-dotted underline-offset-2">{n(r.left.total)}</button> : "—"}
                          </td>}
                          <td className={`${td} text-right`}>{p ? n(p.signed) : ""}</td>
                          <td className={`${td} text-right`}>{p ? n(p.notSigned) : ""}</td>
                        </tr>
                        {i === parts.length - 1 && openS && <tr><td /><td /><td colSpan={6} className="break-words px-2 pb-2"><Words s={openS} /></td></tr>}
                        {i === parts.length - 1 && r.left && leftOpen === r.stage && (
                          <tr><td /><td /><td colSpan={6} className="px-2 pb-2">
                            <div className="rounded-md border border-[#f3dcb4] bg-[#fffaf1] px-2 py-1.5 text-[11px]">
                              <div className="mb-1 font-semibold text-[#92400e]">{r.stage}: {n(r.people)} = {n(parts.reduce((a, x) => a + (x?.inNow ?? 0), 0))} getting messages now + {n(parts.reduce((a, x) => a + (x?.waiting ?? 0), 0))} on the list + {n(r.left.total)} left out</div>
                              <ul className="space-y-0.5">
                                {r.left.reasons.map((x) => (
                                  <li key={x.why}><b>{n(x.n)}</b> {x.why}{x.names.length ? <details className="ml-4 inline-block align-top"><summary className="cursor-pointer text-[#34568a]">names</summary><div className="text-[#46607f]">{x.names.join(", ")}{x.n > x.names.length ? " …" : ""}</div></details> : null}</li>
                                ))}
                              </ul>
                            </div>
                          </td></tr>
                        )}
                      </Fragment>
                    );
                  })}</Fragment>;
                })}
              </tbody>
            </table>
            <details className="mt-1 rounded-md bg-[#f8fafc] px-2 py-1">
              <summary className="cursor-pointer list-none text-[11px] text-[#697a91]">▸ Other stages ({d.other.length}): not part of Quick Start</summary>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-[#46607f]">
                {d.other.map((o) => <span key={o.stage}>{o.stage} <b className="text-[#1f3559]">{n(o.people)}</b></span>)}
              </div>
            </details>
            <div className="mt-1 text-right"><button onClick={load} disabled={busy} className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#34568a] disabled:opacity-50"><RefreshCw size={10} /> Read again</button></div>
          </>
        )}
        {/* own button, outside the slow list: that one takes a minute or more to load */}
        <OutreachBuilderLoader />
      </div>
    </details>
  );
}
