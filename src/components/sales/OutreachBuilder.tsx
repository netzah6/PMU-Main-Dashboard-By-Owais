"use client";
import { useState } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { finalSend, type Audience, type Run, type Step, type StageOpt, type Draft, type LeftKey } from "@/lib/sales-outreach";

/* Sales tab "Send texts" (owner 297 + 298): 1) pick who, 2) pick / change the
   words, 3) approve the words and press Start. Nothing goes out before step 3. */

type SeriesOpt = { key: string; name: string; steps: Step[] };
export type BuilderData = { stages: StageOpt[]; series: SeriesOpt[]; state: { draft: Draft; approvedNow: boolean; runs: Run[] } };
const LEFT: Record<LeftKey, string> = {
  client: "Clients, closed or signed",
  stop: "Asked to stop / do not contact",
  notInterested: "Only said \"not interested\"",
  noPhone: "No US or Canada phone",
  dq: "Disqualified (in another stage)",
  test: "Test names",
};
const btn = "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-semibold disabled:opacity-50";
const when = (s?: string) => (s ? new Date(s).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) : "");

export function OutreachBuilder({ data, initialAudience = null, initialEdit = null, initialOpenLeft = null }: { data: BuilderData; initialAudience?: Audience | null; initialEdit?: number | null; initialOpenLeft?: string | null }) {
  const d0 = data.state.draft;
  const [stageIds, setStageIds] = useState<string[]>(d0.stageIds);
  const [people, setPeople] = useState<{ id: string; name: string }[]>(d0.contactIds.map((id) => ({ id, name: d0.names?.[id] ?? "1 person" })));
  const [steps, setSteps] = useState<Step[]>(d0.steps);
  const [from, setFrom] = useState(d0.from ?? "");
  const [approved, setApproved] = useState(data.state.approvedNow ? d0.approved : null);
  const [dirty, setDirty] = useState(false);
  const [aud, setAud] = useState<Audience | null>(initialAudience);
  const [edit, setEdit] = useState<number | null>(initialEdit);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [q, setQ] = useState(""); const [found, setFound] = useState<{ id: string; name: string; phone: string }[]>([]);
  const [runs, setRuns] = useState<Run[]>(data.state.runs);
  const [openLeft, setOpenLeft] = useState<string | null>(initialOpenLeft);
  const [skipBusy, setSkipBusy] = useState(true); // owner decides; ON by default (no two series at once)
  const list = aud ? finalSend(aud, skipBusy) : [];

  const call = async (action: string, body: Record<string, unknown> = {}) => {
    setBusy(action); setMsg(null);
    try {
      const r = await fetch("/api/sales/outreach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, stageIds, contactIds: people.map((p) => p.id), names: Object.fromEntries(people.map((p) => [p.id, p.name])), ...body }) });
      const j = await r.json(); if (!r.ok && r.status !== 409) throw new Error(j.error || `HTTP ${r.status}`); return j;
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "failed" }); return null; } finally { setBusy(null); }
  };
  const changeWords = (s: Step[]) => { setSteps(s); setDirty(true); setApproved(null); };
  const toggle = (id: string) => { setStageIds((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id])); setAud(null); };
  const save = async () => { const j = await call("save", { steps, from }); if (j?.ok) { setDirty(false); setMsg({ ok: true, text: "Saved." }); } return !!j?.ok; };
  const refresh = async () => { const r = await fetch("/api/sales/outreach"); if (r.ok) setRuns((await r.json()).state.runs); };
  const start = async () => {
    if (!aud) return;
    if (!window.confirm(`Send to ${list.length} artists?\n\nText 1 goes out Mon–Fri, 10 AM–6 PM in each artist's time zone.`)) return;
    let j = await call("start", { expect: list.length, skipBusy });
    if (j?.recount !== undefined) {
      if (!window.confirm(`The number changed: now ${j.recount} artists. Send to ${j.recount} artists?`)) return;
      j = await call("start", { expect: j.recount, skipBusy });
    }
    if (j?.ok) { setApproved(null); setMsg({ ok: true, text: `Started: ${j.run.people} artists.` }); refresh(); }
  };
  const sel = stageIds.length + people.length > 0;

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-[#c9d7ea] bg-[#f7faff] p-3 text-[12px] text-[#1f3559]">
      <div className="text-[13px] font-bold">✉️ Send texts</div>

      {/* 1 · who */}
      <section className="rounded-md bg-white p-2">
        <div className="mb-1 font-semibold">1 · Who gets it</div>
        <div className="flex flex-wrap gap-1">
          {data.stages.map((s) => (
            <button key={s.id} onClick={() => toggle(s.id)} className={`rounded-full border px-2 py-0.5 text-[11px] ${stageIds.includes(s.id) ? "border-[#34568a] bg-[#34568a] text-white" : "border-[#d5dfeb] text-[#46607f]"}`}>{s.name}</button>
          ))}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {people.map((p) => <span key={p.id} className="rounded-full bg-[#e8eef7] px-2 py-0.5 text-[11px]">{p.name} <button onClick={() => { setPeople(people.filter((x) => x.id !== p.id)); setAud(null); }}>×</button></span>)}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="+ add one person (name)" className="w-44 rounded border border-[#d5dfeb] px-1.5 py-0.5 text-[11px]"
            onKeyDown={async (e) => { if (e.key === "Enter" && q.trim()) { const j = await call("find", { q }); setFound(j?.people ?? []); } }} />
          {found.map((f) => <button key={f.id} onClick={() => { setPeople([...people.filter((x) => x.id !== f.id), { id: f.id, name: f.name }]); setFound([]); setQ(""); setAud(null); }} className="rounded border border-[#d5dfeb] px-1.5 text-[11px]">{f.name} {f.phone.slice(-4) && `…${f.phone.slice(-4)}`}</button>)}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <button disabled={!sel || !!busy} onClick={async () => { const j = await call("preview"); if (j?.audience) setAud(j.audience); }} className={`${btn} bg-[#e8eef7] text-[#34568a]`}>
            {busy === "preview" && <Loader2 size={12} className="animate-spin" />} Count who gets it
          </button>
          {busy === "preview" && <span className="text-[11px] text-[#697a91]">Reading each person in GHL… about a minute.</span>}
        </div>
        {aud && (
          <div className="mt-2">
            <div className="text-[14px] font-bold text-[#15803d]">{list.length.toLocaleString("en-US")} {list.length === 1 ? "artist" : "artists"} will get it</div>
            {aud.busy && (aud.busy.now.length + aud.busy.planned.length > 0) && (
              <div className="mt-0.5 rounded bg-[#fff7e6] px-1.5 py-1 text-[11px] text-[#92400e]">
                <button onClick={() => setOpenLeft(openLeft === "busyNow" ? null : "busyNow")} className="underline decoration-dotted">Already getting other texts now: {aud.busy.now.length}</button>
                {" · "}
                <button onClick={() => setOpenLeft(openLeft === "busyPlan" ? null : "busyPlan")} className="underline decoration-dotted">Planned for other texts: {aud.busy.planned.length}</button>
                <label className="ml-3 inline-flex items-center gap-1 font-semibold"><input type="checkbox" checked={skipBusy} onChange={(e) => setSkipBusy(e.target.checked)} /> leave them out</label>
                {(openLeft === "busyNow" || openLeft === "busyPlan") && (
                  <div className="mt-1 max-h-28 overflow-auto text-[#697a91]">
                    {Object.entries((openLeft === "busyNow" ? aud.busy.now : aud.busy.planned).reduce<Record<string, string[]>>((m, p) => ((m[p.why] = [...(m[p.why] ?? []), p.name]), m), {})).map(([why, names]) => (
                      <div key={why}><b className="text-[#92400e]">{names.length} {why}:</b> {names.slice(0, 60).join(", ")}{names.length > 60 ? " …" : ""}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="mt-0.5 text-[11px] text-[#697a91]">Always left out:</div>
            <ul className="ml-1 text-[11px]">
              {(Object.keys(LEFT) as LeftKey[]).filter((k) => aud.left[k].length).map((k) => (
                <li key={k}>
                  <button onClick={() => setOpenLeft(openLeft === k ? null : k)} className="text-left">− {aud.left[k].length} {LEFT[k]}</button>
                  {openLeft === k && k !== "notInterested" && <div className="ml-3 text-[#697a91]">{aud.left[k].slice(0, 50).map((p) => p.name).join(", ")}{aud.left[k].length > 50 ? " …" : ""}</div>}
                  {openLeft === k && k === "notInterested" && (
                    <div className="ml-3 text-[#697a91]">
                      <div>Left out by default. You can add one back by name:</div>
                      {aud.left[k].slice(0, 100).map((p) => (
                        <div key={p.id} className="flex items-center gap-2">{p.name}
                          {people.some((x) => x.id === p.id)
                            ? <span className="text-[10px] font-semibold text-[#15803d]">added back (press Count again)</span>
                            : <button onClick={() => { setPeople([...people, { id: p.id, name: p.name }]); setDirty(true); }} className="text-[10px] font-semibold text-[#34568a] underline">add back</button>}
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
              {aud.unread > 0 && <li className="text-[#b45309]">− {aud.unread} could not be read in GHL (left out)</li>}
            </ul>
          </div>
        )}
      </section>

      {/* 2 · words */}
      <section className="rounded-md bg-white p-2">
        <div className="mb-1 flex items-center gap-2">
          <span className="font-semibold">2 · The texts</span>
          <select value="" onChange={(e) => { const s = data.series.find((x) => x.key === e.target.value); if (s) { changeWords(s.steps.map((x) => ({ ...x }))); setFrom(s.name); setEdit(null); } }} className="rounded border border-[#d5dfeb] px-1 py-0.5 text-[11px]">
            <option value="">Start from a series…</option>
            {data.series.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </select>
          {from && <span className="text-[11px] text-[#697a91]">copied from: {from}</span>}
        </div>
        <ol className="space-y-1.5">
          {steps.map((s, i) => (
            <li key={i} className="rounded border border-[#e4ebf2] px-2 py-1">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-[#34568a]">
                <span>Text {i + 1}</span>
                {i === 0 ? <span className="font-normal text-[#697a91]">first day</span> : (
                  <span className="font-normal text-[#697a91]"><input type="number" min={1} max={30} value={s.afterDays} onChange={(e) => changeWords(steps.map((x, k) => (k === i ? { ...x, afterDays: Number(e.target.value) } : x)))} className="w-10 rounded border border-[#d5dfeb] px-1" /> days after the last text</span>
                )}
                <button onClick={() => setEdit(edit === i ? null : i)} title="Change the words" className="ml-auto text-[#34568a]"><Pencil size={13} /></button>
                <button onClick={() => { changeWords(steps.filter((_, k) => k !== i)); setEdit(null); }} title="Remove" className="text-[#be123c]"><Trash2 size={13} /></button>
              </div>
              {edit === i
                ? <textarea autoFocus value={s.text} onChange={(e) => changeWords(steps.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} rows={3} className="mt-1 w-full rounded border border-[#9fb6d6] px-1.5 py-1 text-[12px]" />
                : <div className="mt-0.5">{s.text}</div>}
            </li>
          ))}
        </ol>
        <div className="mt-1.5 flex items-center gap-2">
          <button onClick={() => { changeWords([...steps, { afterDays: 3, text: "" }]); setEdit(steps.length); }} disabled={steps.length >= 6} className={`${btn} text-[#34568a]`}><Plus size={12} /> Add a text</button>
          <button onClick={save} disabled={!dirty || !!busy} className={`${btn} bg-[#e8eef7] text-[#34568a]`}>{busy === "save" && <Loader2 size={12} className="animate-spin" />} Save words</button>
          <span className="text-[11px] text-[#697a91]">Write {"{first name}"} for her name. Later texts go only if she did not reply, book or say stop.</span>
        </div>
      </section>

      {/* 3 · approve + start */}
      <section className="rounded-md bg-white p-2">
        <div className="mb-1 font-semibold">3 · Approve and send</div>
        <div className="flex flex-wrap items-center gap-2">
          {approved
            ? <span className="rounded bg-[#e7f6ec] px-2 py-1 text-[11px] font-semibold text-[#15803d]">✓ Words approved {when(approved.at)}</span>
            : <button disabled={!steps.length || dirty || !!busy} onClick={async () => { const j = await call("approve"); if (j?.ok) setApproved({ by: "you", at: new Date().toISOString(), key: "" }); }} className={`${btn} border border-[#15803d] text-[#15803d]`}>✓ I approve these words</button>}
          <button disabled={!approved || !list.length || !!busy} onClick={start} className={`${btn} bg-[#15803d] text-white`}>{busy === "start" && <Loader2 size={12} className="animate-spin" />} ▶ Start sending{aud ? ` to ${list.length}` : ""}</button>
          <span className="text-[11px] text-[#697a91]">Mon–Fri, 10 AM–6 PM her time.</span>
          <button disabled={!steps.length || dirty || !!busy} onClick={async () => {
            const f = await call("find", { q: "Test Ignore" });
            const t = (f?.people ?? []).find((p: { name: string }) => /test ignore/i.test(p.name));
            if (!t) { setMsg({ ok: false, text: "No contact named Test Ignore found." }); return; }
            if (!window.confirm(`Send text 1 as a test to ${t.name} (…${String(t.phone).slice(-4)})?`)) return;
            const j = await call("test", { contactId: t.id, step: 0 }); if (j?.ok) setMsg({ ok: true, text: `Test sent to ${t.name}.` });
          }} className={`${btn} ml-auto text-[#34568a]`}>Send a test to Test Ignore</button>
        </div>
        {!approved && <div className="mt-1 text-[11px] text-[#b45309]">Nothing goes out until you approve the words and press Start.</div>}
      </section>

      {msg && <div className={`rounded px-2 py-1 text-[12px] ${msg.ok ? "bg-[#e7f6ec] text-[#15803d]" : "bg-[#fde8ee] text-[#be123c]"}`}>{msg.text}</div>}

      {runs.length > 0 && (
        <section className="rounded-md bg-white p-2">
          <div className="mb-1 font-semibold">Sending now and before</div>
          {runs.slice(0, 5).map((r) => {
            const n = (f: (p: Run["people"][number]) => boolean) => r.people.filter(f).length;
            return (
              <div key={r.id} className="flex flex-wrap items-center gap-x-3 border-t border-[#eef2f7] py-1 text-[11px] first:border-0">
                <span className="font-semibold">{when(r.startedAt)}</span>
                <span>{r.people.length} artists · {r.steps.length} texts</span>
                <span>text 1 sent {n((p) => p.sent >= 1)}</span>
                <span className="text-[#15803d]">replied {n((p) => p.done === "replied")} · booked {n((p) => p.done === "booked")}</span>
                <span className="text-[#697a91]">stopped {n((p) => p.done === "stop" || p.done === "client")}{n((p) => p.done === "failed") ? ` · failed ${n((p) => p.done === "failed")}` : ""}</span>
                <span className={r.status === "sending" ? "font-semibold text-[#15803d]" : "text-[#697a91]"}>{r.status === "sending" ? "sending" : r.status === "stopped" ? "stopped" : "done"}</span>
                {r.status === "sending" && <button onClick={async () => { if (window.confirm("Stop these texts? Nobody gets another one.")) { const j = await call("stop", { runId: r.id }); if (j?.ok) refresh(); } }} className={`${btn} ml-auto border border-[#be123c] text-[#be123c]`}>■ Stop</button>}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}

/** Loads the builder's data when opened. */
export function OutreachBuilderLoader() {
  const [d, setD] = useState<BuilderData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!d) return (
    <div className="mt-2">
      <button disabled={busy} onClick={async () => { setBusy(true); setErr(null); try { const r = await fetch("/api/sales/outreach"); const j = await r.json(); if (!r.ok) throw new Error(j.error); setD(j); } catch (e) { setErr(e instanceof Error ? e.message : "failed"); } finally { setBusy(false); } }}
        className={`${btn} bg-[#34568a] text-white`}>{busy && <Loader2 size={12} className="animate-spin" />} ✉️ Send texts to a group</button>
      {err && <span className="ml-2 text-[12px] text-[#be123c]">{err}</span>}
    </div>
  );
  return <OutreachBuilder data={d} />;
}
