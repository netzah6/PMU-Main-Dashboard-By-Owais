"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { failWords } from "@/lib/pause-words";

/* "Pause dates…" next to the campaign on/off switch on the Performance tab
   (owner yes 12/16/2026, task #96). Server: /api/performance/campaign-pause,
   timer: src/lib/campaign-pause.ts. Same people as the on/off switch (owner,
   admins, coaches, media buyers — src/lib/switch-roles.ts); the cell shows it
   only where the switch shows. */

export type OpenPause = { id: number; campaign_id: string; tz: string; off_on: string; back_on: string; status: "scheduled" | "paused"; was_off_already: boolean; last_error: string | null; tries: number; off_at?: string | null };
/* A "Start on" (Task 141): an OFF campaign that turns ON on one date. Saved as an open pause we never turned off. */
const isStart = (p: OpenPause) => p.status === "paused" && !p.off_at;
type Zone = { tz: string; label: string };

const mmdd = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;
const usDay = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
/* Full US date beside each date field, MM/DD/YYYY (owner rule). */
const usLong = (d: string) => `${new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} ${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
const validZone = (tz: string) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } };
const zoneName = (tz: string) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((x) => x.type === "timeZoneName")?.value || tz; } catch { return tz; } };
const dayIn = (tz: string, plus = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + plus * 86400_000));
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);

/* Our own US date field (owner 12/18/2026, Task 139): the browser's date box
   draws dd/mm/yyyy on a computer set to another language, so month / day /
   year are three plain lists, always in US order. Value stays YYYY-MM-DD. */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
function UsDate({ value, onChange, min, label }: { value: string; onChange: (v: string) => void; min?: string; label: string }) {
  const y0 = Number((min || new Date().toISOString()).slice(0, 4));
  const [y, m, d] = value ? [Number(value.slice(0, 4)), Number(value.slice(5, 7)), Number(value.slice(8, 10))] : [y0, 0, 0];
  const dim = m ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 31;
  const set = (ny: number, nm: number, nd: number) => {
    if (!nm || !nd) return onChange("");
    const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    onChange(`${ny}-${pad(nm)}-${pad(Math.min(nd, last))}`);
  };
  const cls = "border border-[#cfd7e2] rounded-lg px-2 py-2 text-sm bg-white";
  return (
    <div className="flex gap-1.5" role="group" aria-label={label}>
      <select aria-label={`${label}: month`} value={m || ""} onChange={(e) => set(y, Number(e.target.value), d || 1)} className={cn(cls, "flex-[2]")}>
        <option value="">Month</option>
        {MONTHS.map((mn, i) => <option key={mn} value={i + 1}>{mn}</option>)}
      </select>
      <select aria-label={`${label}: day`} value={d || ""} onChange={(e) => set(y, m || 1, Number(e.target.value))} className={cn(cls, "flex-1")}>
        <option value="">Day</option>
        {Array.from({ length: dim }, (_, i) => <option key={i} value={i + 1}>{pad(i + 1)}</option>)}
      </select>
      <select aria-label={`${label}: year`} value={y} onChange={(e) => set(Number(e.target.value), m, d)} className={cn(cls, "flex-1")}>
        {[y0, y0 + 1].map((yy) => <option key={yy} value={yy}>{yy}</option>)}
      </select>
    </div>
  );
}

/* fbOff: no Facebook key right now → only the open pause and "Cancel and leave it off" (nothing on Facebook changes). */
export function PauseDates({ fb, campName, client, sheetRow, pause, onChanged, fbOff = false }: {
  fb: { id: string; account_id: string; active: boolean }; campName: string; client: string; sheetRow: number; pause: OpenPause | null; onChanged: () => void; fbOff?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  /* During the pause he picks: turn it on now, or leave it off. Before the off day nothing changes on Facebook. */
  const [choosing, setChoosing] = useState(false);
  /* ONE 📅 button, two modes (owner 12/18/2026, Task 141): ON → Pause (2 dates); OFF → Start on (1 date). */
  const startMode = pause ? isStart(pause) : !fb.active;
  async function cancel(turnOn: boolean) {
    if (!pause || busy) return;
    if (isStart(pause) && !window.confirm(`Cancel the start date ${mmdd(pause.back_on)}?\n\nClient: ${client}\nCampaign: ${campName}\n\nIt stays OFF. Nothing changes on Facebook.`)) return;
    if (pause.status !== "paused" && !window.confirm(`Cancel the pause planned for ${mmdd(pause.off_on)}–${mmdd(pause.back_on)}?\n\nClient: ${client}\nCampaign: ${campName}\n\nNothing changes on Facebook.`)) return;
    setBusy(true); setMsg(null); setChoosing(false);
    try {
      const r = await fetch("/api/performance/campaign-pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", campaignId: fb.id, turnOn }) });
      const j = await r.json().catch(() => ({}));
      setMsg(j.ok ? { ok: true, text: j.turnedOn ? `Pause cancelled. It is back on.${j.note ? ` ${j.note}` : ""}` : j.note ? `Pause cancelled. ${j.note}` : "Pause cancelled." } : { ok: false, text: j.error ?? "Failed." });
      if (!j.ok && j.canLeaveOff) setChoosing(true);
      if (j.ok) onChanged();
    } catch { setMsg({ ok: false, text: "Could not reach the dashboard server." }); }
    setBusy(false);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {pause ? (
        <>
          <span title={pause.last_error ? `Last try failed: ${pause.last_error}` : `8:00 AM her time (${pause.tz})`}
            className={cn("px-1.5 py-0.5 rounded border text-[10px] font-bold", pause.last_error ? "bg-[#fde8ee] border-[#f5c2cf] text-[#be123c]" : "bg-[#fff4d6] border-[#f3d27a] text-[#8a5a00]")}>
            {pause.last_error ? `⚠ ${pause.status === "scheduled" ? "Not paused" : isStart(pause) ? "Not started" : "Not back on"}: ${failWords(pause.last_error)}` : isStart(pause) ? `▶ Starts ${mmdd(pause.back_on)}` : <>⏸ {pause.status === "paused" ? `Paused until ${mmdd(pause.back_on)}` : `Pause ${mmdd(pause.off_on)}–${mmdd(pause.back_on)}`}</>}
          </span>
          {!fbOff && <button onClick={() => setOpen(true)} disabled={busy} className="px-1.5 py-0.5 rounded border border-[#a7e3df] text-[#0e8f88] hover:bg-[#e6f7f5] text-[10px] font-semibold">Change</button>}
          {!choosing && <button onClick={() => (pause.status === "paused" && !isStart(pause) ? setChoosing(true) : cancel(false))} disabled={busy} className={cn("px-1.5 py-0.5 rounded border border-[#f5c2cf] text-[#be123c] hover:bg-[#fde8ee] text-[10px] font-semibold", busy && "opacity-60")}>{busy ? "Working…" : isStart(pause) ? "Cancel start" : "Cancel pause"}</button>}
          {choosing && (
            <>
              {!fbOff && <button onClick={() => cancel(true)} disabled={busy} className="px-1.5 py-0.5 rounded border border-[#0e8f88] bg-[#0e8f88] text-white text-[10px] font-semibold">Cancel and turn on now</button>}
              <button onClick={() => cancel(false)} disabled={busy} className="px-1.5 py-0.5 rounded border border-[#cfd7e2] text-[#5b6b80] text-[10px] font-semibold">Cancel and leave it off</button>
              <button onClick={() => setChoosing(false)} disabled={busy} className="px-1 text-[10px] text-[#94a3b8]">✕</button>
            </>
          )}
        </>
      ) : fbOff ? null : (
        <button onClick={() => setOpen(true)} title={startMode ? "Start on: this campaign is OFF; turn it ON by itself on one day, 8:00 AM her time" : "Pause dates: turn this campaign off on one day and back on by itself on another day"} aria-label={startMode ? "Start on" : "Pause dates"}
          className="px-1.5 py-0.5 rounded border border-[#0e8f88] bg-[#0e8f88] text-white hover:bg-[#0b7a74] text-[10px] font-semibold">{startMode ? "📅 Start on" : "📅 Pause"}</button>
      )}
      {msg && <span className={cn("text-[10px] whitespace-normal", msg.ok ? "text-[#0e8f88]" : "text-[#be123c]")}>{msg.text}</span>}
      {open && <PauseSheet startMode={startMode} fb={fb} campName={campName} client={client} sheetRow={sheetRow} pause={pause} onClose={() => setOpen(false)} onSaved={(t) => { setOpen(false); setMsg({ ok: true, text: t }); onChanged(); }} />}
    </span>
  );
}

function PauseSheet({ startMode, fb, campName, client, sheetRow, pause, onClose, onSaved }: {
  startMode: boolean; fb: { id: string; account_id: string; active: boolean }; campName: string; client: string; sheetRow: number; pause: OpenPause | null; onClose: () => void; onSaved: (text: string) => void;
}) {
  const [zones, setZones] = useState<Zone[]>([]);
  const [tz, setTz] = useState(pause?.tz ?? "");
  const [tzFrom, setTzFrom] = useState<string | null>(pause ? "saved with this pause" : null);
  const [offOn, setOffOn] = useState(pause?.off_on ?? "");
  const [backOn, setBackOn] = useState(pause?.back_on ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(!!pause);
  const offDone = !startMode && pause?.status === "paused";

  useEffect(() => {
    fetch(`/api/performance/campaign-pause?sheetRow=${sheetRow}`).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j) return;
      setZones(j.zones ?? []); setLoaded(true);
      if (!pause) {
        /* Any real zone saved on her studio counts (US/Eastern, America/Detroit…),
           not only the 8 in the picker (owner 12/18/2026: no picker). */
        const t = j.tz && validZone(j.tz) ? j.tz : "";
        setTz(t); setTzFrom(t ? j.from : null);
        if (t) { setOffOn((v) => v || dayIn(t, 2)); setBackOn((v) => v || dayIn(t, startMode ? 1 : 12)); }
      }
    }).catch(() => {});
  }, [sheetRow, pause, startMode]);

  const n = offOn && backOn ? days(offOn, backOn) : 0;
  /* Off day = today and it is past 8 AM her time → the timer turns it off at its next run. */
  const soon = !startMode && !offDone && !!tz && offOn === dayIn(tz) && Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date())) >= 8;
  const label = zones.find((z) => z.tz === tz)?.label ?? zoneName(tz);
  /* The picker only for a studio with no saved zone (17 of 141 live, 12/18/2026). */
  const needZone = loaded && !offDone && !tzFrom;

  async function save() {
    if (busy) return;
    if (!tz) return setErr("No time zone saved for her studio — pick one.");
    if (startMode) {
      if (!backOn) return setErr("Pick the start date.");
      if (backOn <= dayIn(tz)) return setErr("The start date must be tomorrow or later. To start it today, use the On switch.");
      setBusy(true); setErr(null);
      try {
        const r = await fetch("/api/performance/campaign-pause", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "start", campaignId: fb.id, accountId: fb.account_id, sheetRow, startOn: backOn, tz }) });
        const j = await r.json().catch(() => ({}));
        if (j.ok) onSaved(`Saved. Turns ON ${mmdd(backOn)}, 8:00 AM her time.`);
        else setErr(j.error ?? "Failed.");
      } catch { setErr("Could not reach the dashboard server."); }
      setBusy(false);
      return;
    }
    if (!offOn || !backOn) return setErr("Pick both dates.");
    if (backOn <= offOn) return setErr("The back-on day must be after the off day.");
    if (!offDone && tz && offOn < dayIn(tz)) return setErr("The off day can't be in the past.");
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/performance/campaign-pause", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set", campaignId: fb.id, accountId: fb.account_id, sheetRow, offOn, backOn, tz }) });
      const j = await r.json().catch(() => ({}));
      if (j.ok) onSaved(offDone ? `Saved. Back on ${mmdd(backOn)}, 8:00 AM her time.` : `Saved. Off ${mmdd(offOn)}, back on ${mmdd(backOn)} (8:00 AM her time).`);
      else setErr(j.error ?? "Failed.");
    } catch { setErr("Could not reach the dashboard server."); }
    setBusy(false);
  }

  /* On top of everything (owner 12/18/2026, Task 139): drawn straight into the
     page body, so a greyed (OFF) row or the table's colored cells can never
     cover or dim it. */
  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-end sm:items-center justify-center bg-[rgba(15,23,42,0.35)] whitespace-normal" onClick={onClose}>
      <div className="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl p-4 shadow-xl max-h-[92vh] overflow-y-auto text-left" onClick={(e) => e.stopPropagation()}>
        <div className="text-base font-bold text-[#1f2a37]">{startMode ? "Start" : "Pause"} &quot;{campName}&quot;</div>
        <div className="text-xs text-[#5b6b80] mt-0.5">{client} · {startMode ? "it is OFF now. It turns ON by itself on the day you pick." : "all its ads stop, then start again by themselves."}</div>

        {startMode ? (
          <>
            <label className="block text-[11px] font-bold text-[#5b6b80] mt-3 mb-1">Turn ON on{backOn ? <span className="font-normal"> · {usLong(backOn)}</span> : null}</label>
            <UsDate label="Turn ON on" value={backOn} min={tz ? dayIn(tz, 1) : undefined} onChange={setBackOn} />
            {backOn && tz && <div className="text-xs text-[#5b6b80] mt-3">On {usDay(backOn)}, 8:00 AM {label}. Only if she is still Live then.</div>}
          </>
        ) : (<>
        {!fb.active && !offDone && (
          <div className="mt-3 text-xs rounded-lg border border-[#f3d27a] bg-[#fff4d6] text-[#8a5a00] p-2">
            This campaign is OFF now. If it is still off on the off day, we leave it OFF at the end too (we only undo our own change). To have it come on at the end, turn it on first.
          </div>
        )}

        <label className="block text-[11px] font-bold text-[#5b6b80] mt-3 mb-1">Turn OFF on{offOn && !offDone ? <span className="font-normal"> · {usLong(offOn)}</span> : null}</label>
        {offDone
          ? <div className="text-sm text-[#1f2a37]">{usDay(offOn)} (done)</div>
          : <UsDate label="Turn OFF on" value={offOn} min={tz ? dayIn(tz) : undefined} onChange={setOffOn} />}
        <label className="block text-[11px] font-bold text-[#5b6b80] mt-3 mb-1">Turn back ON on{backOn ? <span className="font-normal"> · {usLong(backOn)}</span> : null}</label>
        <UsDate label="Turn back ON on" value={backOn} min={offOn || (tz ? dayIn(tz) : undefined)} onChange={setBackOn} />

        </>)}

        {needZone && (
          <>
            <label className="block text-[11px] font-bold text-[#be123c] mt-3 mb-1">No time zone saved for her studio — pick one</label>
            <select value={tz} onChange={(e) => setTz(e.target.value)} className="w-full border border-[#cfd7e2] rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">Pick…</option>
              {zones.map((z) => <option key={z.tz} value={z.tz}>{z.label}</option>)}
            </select>
          </>
        )}

        {/* Owner 12/18/2026 (Task 130): no long text here — the texts to him, the
            red alert and the "someone turned it back on" rule work exactly as before. */}
        {!startMode && offOn && backOn && n > 0 && <div className="text-xs text-[#5b6b80] mt-3">Off {usDay(offOn)} → back on {usDay(backOn)} ({n} day{n === 1 ? "" : "s"}){tz ? `, 8:00 AM ${label}` : ""}.</div>}
        {soon && <div className="text-xs font-semibold text-[#8a5a00] mt-1">Already past 8:00 AM there today: it turns off within 30 minutes.</div>}
        {!startMode && n >= 7 && (
          /* Meta Business Help Center, "About significant edits and the learning phase" (read 12/16/2026):
             "An ad set paused for 7 days or longer (the ad set reenters the learning phase once you unpause it)". */
          <div className="mt-2 text-[11px] rounded-lg border border-[#e5e9f0] bg-[#f8fafc] text-[#5b6b80] p-2">
            7 days or more off: Facebook says the ads start &quot;learning&quot; again when they come back on, so the first days can cost more per lead.
          </div>
        )}
        {err && <div className="text-xs text-[#be123c] mt-2">{err}</div>}
        <div className="flex gap-2 mt-4">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-[#cfd7e2] text-sm font-semibold text-[#5b6b80]">Close</button>
          <button onClick={save} disabled={busy} className={cn("flex-[2] py-2.5 rounded-xl bg-[#0e8f88] text-white text-sm font-bold", busy && "opacity-60")}>{busy ? "Saving…" : startMode ? `${pause ? "Save change" : "Set start date"} · 8:00 AM her time` : `${pause ? "Save change" : "Set pause"} · starts 8:00 AM her time`}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
