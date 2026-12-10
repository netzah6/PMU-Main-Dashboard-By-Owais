"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CheckRow, SendResult, WorkflowLive } from "@/lib/ppa-offer";
import { OFFER_GROUPS } from "@/lib/ppa-offer-list";

/* 💸 Pay per appointment offer (owner, 12/10/2026): tick people from Chloe's
   12/09 list and press one button — each ticked person is added to the GHL
   automation that sends the pay-per-appointment first text and turns on the
   CloseBot AI for her replies. Every row is re-checked live in GHL first. */

type Data = { rows: CheckRow[]; workflow: WorkflowLive; checkedAt: string; read: { textPriceKnown: string; textAsksPrice: string; waitFirst: string; readAt: string } };

const TZ = "America/Los_Angeles";
const mdy = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: TZ });
const mdyTime = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", timeZone: TZ });
const show = (t: string) => t.replace("{{contact.first_name}}", "[her first name]");

const SECTIONS: Array<{ key: CheckRow["verdict"][]; title: string; hint: string; cls: string }> = [
  { key: ["ok"], title: "✅ Ready", hint: "checked live, nothing against", cls: "text-[#047857]" },
  { key: ["warn"], title: "👀 Read her chat first", hint: "OK to send, but she wrote last", cls: "text-[#b45309]" },
  { key: ["sent"], title: "📨 Already sent", hint: "in the AI now", cls: "text-[#1d4ed8]" },
  { key: ["blocked", "error"], title: "⛔ Not OK", hint: "left out, reason on the row", cls: "text-[#b91c1c]" },
];

export type PpaOfferData = Data;

/* preview: fixed data for a look-only picture (no GHL call, Send does nothing). */
export function PpaOffer({ preview, previewPicked }: { preview?: Data; previewPicked?: string[] } = {}) {
  const [data, setData] = useState<Data | null>(preview ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set(previewPicked ?? []));
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<SendResult[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setErr(null);
    try {
      const r = await fetch("/api/ppa-offer", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setData(j);
      setPicked((old) => new Set(Array.from(old).filter((id) => (j as Data).rows.some((x) => x.id === id && (x.verdict === "ok" || x.verdict === "warn")))));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setLoading(false);
  }, []);
  useEffect(() => { if (!preview) load(); }, [preview, load]);

  const sendable = useMemo(() => (data?.rows ?? []).filter((r) => r.verdict === "ok" || r.verdict === "warn"), [data]);
  const count = (v: CheckRow["verdict"][]) => (data?.rows ?? []).filter((r) => v.includes(r.verdict)).length;
  const toggle = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const readyIds = (data?.rows ?? []).filter((r) => r.verdict === "ok").map((r) => r.id);
  const allReady = readyIds.length > 0 && readyIds.every((id) => picked.has(id));

  async function doSend() {
    const ids = Array.from(picked);
    if (!ids.length || !data || preview) return;
    if (!window.confirm(`Send ${ids.length} ${ids.length === 1 ? "person" : "people"} to the AI?\n\nEach one gets the first text from Stephanie about ${data.read.waitFirst} from now. Her replies go to the AI.`)) return;
    setSending(true); setResults(null);
    try {
      const r = await fetch("/api/ppa-offer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setResults(j.results); setPicked(new Set());
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setSending(false);
  }

  const wf = data?.workflow;
  return (
    <div className="max-w-3xl mx-auto px-4 pb-32 pt-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#1f3559]">💸 Pay per appointment offer</h1>
          <p className="text-sm text-[#4a5a6e]">Chloe&apos;s list of 96 (12/09). Tick who gets it, then press Send. The AI follows up.</p>
        </div>
        <button onClick={load} disabled={loading} className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[#e4ebf2] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1f3559] disabled:opacity-50">
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Check again
        </button>
      </div>

      {err && <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-sm text-[#b91c1c]">{err}</div>}
      {loading && !data && <div className="rounded-xl border border-[#e4ebf2] bg-white p-4 text-sm text-[#4a5a6e] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin text-[#15B7AE]" /> Checking all 96 in GHL right now (about 1 minute)…</div>}

      {data && (
        <>
          <div className="flex flex-wrap gap-2">
            {SECTIONS.map((s) => (
              <div key={s.title} className="rounded-xl border border-[#e4ebf2] bg-white px-3 py-2 min-w-[6.5rem]">
                <div className={cn("text-xl font-bold leading-tight", s.cls)}>{count(s.key)}</div>
                <div className="text-xs font-semibold text-[#1f3559]">{s.title.replace(/^\S+ /, "")}</div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[#697a91]">Checked live in GHL {mdyTime(data.checkedAt)} PT: stop / do not text, booked a call, closed or paid, already in the AI, US number.</p>

          {/* What she gets — the words the owner approves with the click */}
          <div className="rounded-xl border border-[#a7e3df] bg-[#effaf9] p-3 space-y-2">
            <div className="text-sm font-bold text-[#1f3559]">What she gets ({data.read.waitFirst} after you press Send)</div>
            <div className="rounded-lg bg-white border border-[#e4ebf2] p-2.5 text-sm text-[#1f3559]">“{show(data.read.textAsksPrice)}”</div>
            <div className="text-[11px] text-[#4a5a6e]">If her brow price is already marked OK in GHL, the last line is “Want the details?” instead. Then her replies go to the AI (PPA Closer).</div>
            <div className={cn("text-[11px] font-semibold", wf?.ok ? "text-[#047857]" : "text-[#b91c1c]")}>{wf?.ok ? "✓ " : "⚠ "}Automation: {wf?.note}</div>
          </div>

          <div className="rounded-xl border border-[#fcd34d] bg-[#fff7e6] p-3 text-[12px] text-[#7c4a03] space-y-1">
            <div className="font-bold">⚠ Good to know before you send</div>
            <div>• Double first text (Mariia K, 12/07) still can happen: the text is fixed and does not read her old chat. If she asked us something and nobody answered, she gets this text instead of an answer. Those people are under “Read her chat first”.</div>
            <div>• Some already got the group text signed Nicolas. This one is signed Stephanie.</div>
            <div>• The text goes exactly {data.read.waitFirst} after you press Send, even at night. Press Send in the daytime.</div>
          </div>

          {results && (
            <div className="rounded-xl border border-[#e4ebf2] bg-white p-3 text-sm space-y-1">
              <div className="font-bold text-[#1f3559]">Sent {results.filter((r) => r.ok).length} of {results.length}</div>
              {results.filter((r) => !r.ok).map((r) => <div key={r.id} className="text-[12px] text-[#b91c1c]">{r.name}: {r.detail}</div>)}
            </div>
          )}

          {SECTIONS.map((s) => {
            const rows = data.rows.filter((r) => s.key.includes(r.verdict));
            if (!rows.length) return null;
            const canTick = s.key.includes("ok") || s.key.includes("warn");
            return (
              <section key={s.title} className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <h2 className={cn("text-sm font-bold", s.cls)}>{s.title} ({rows.length}) <span className="font-normal text-[11px] text-[#697a91]">{s.hint}</span></h2>
                  {s.key.includes("ok") && (
                    <label className="text-xs text-[#1f3559] flex items-center gap-1 cursor-pointer">
                      <input type="checkbox" className="w-4 h-4 accent-[#15B7AE]" checked={allReady} onChange={(e) => setPicked((p) => { const n = new Set(p); readyIds.forEach((id) => (e.target.checked ? n.add(id) : n.delete(id))); return n; })} /> all
                    </label>
                  )}
                </div>
                {rows.map((r) => (
                  <label key={r.id} className={cn("flex gap-2.5 rounded-xl border bg-white px-3 py-2", canTick ? "cursor-pointer border-[#e4ebf2]" : "border-[#eef1f5] opacity-70", picked.has(r.id) && "ring-2 ring-[#15B7AE]")}>
                    {canTick ? (
                      <input type="checkbox" className="mt-0.5 w-5 h-5 shrink-0 accent-[#15B7AE]" checked={picked.has(r.id)} onChange={(e) => toggle(r.id, e.target.checked)} />
                    ) : <span className="w-5 shrink-0" />}
                    <div className="min-w-0 text-[12px] leading-snug">
                      <div className="text-sm font-semibold text-[#1f3559]">{r.name} <span className="text-[10px] font-normal text-[#697a91]">· {OFFER_GROUPS[r.group]}</span></div>
                      <div className="text-[#4a5a6e]">{r.words}</div>
                      <div className="text-[#697a91]">Brow price: {r.price} · our last contact {r.last}</div>
                      {r.verdict === "sent" && r.sentAt && <div className="font-semibold text-[#1d4ed8]">📨 Sent on {mdy(r.sentAt)}{r.sentBy ? ` by ${r.sentBy}` : ""}</div>}
                      {r.verdict !== "sent" && r.reasons.map((x) => <div key={x} className="font-semibold text-[#b91c1c]">⛔ {x}</div>)}
                      {r.verdict !== "sent" && r.warnings.map((x) => <div key={x} className="text-[#b45309]">⚠ {x}</div>)}
                    </div>
                  </label>
                ))}
              </section>
            );
          })}
        </>
      )}

      {data && sendable.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-20 border-t border-[#e4ebf2] bg-white/95 backdrop-blur px-4 py-3">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
            <div className="text-xs text-[#4a5a6e]">{picked.size} ticked</div>
            <button onClick={doSend} disabled={!picked.size || sending || !wf?.ok}
              className="inline-flex items-center gap-2 rounded-xl bg-[#15B7AE] px-5 py-2.5 text-sm font-bold text-white shadow disabled:opacity-40">
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {picked.size ? `Send ${picked.size} to the AI` : "Tick people to send"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
