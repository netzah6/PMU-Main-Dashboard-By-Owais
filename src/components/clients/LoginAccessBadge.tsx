"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";

/* "Login" box on the client profile (owner, 12/01/2026): a client who does
   not pay gets their GoHighLevel login switched off (conversations,
   appointments, pipeline, contacts — everything); once they pay, it goes back
   on with exactly what they had. Both buttons send the Mac Mini a task.
   The state is read live from GoHighLevel. */
type Login = { name: string; email: string; role: string; on: number };
type Task = { id: string; kind: "off" | "on"; status: string; result: string | null; at: string };
type Info = { located: boolean; protected?: boolean; error?: string; state?: "on" | "off" | "partly" | "no_logins"; logins?: Login[]; task?: Task | null };

const STYLE = {
  green: "bg-[#e6f7f5] text-[#0e8f88] border-[#a7e3df] hover:bg-[#d4f1ee]",
  red: "bg-[#fde8ee] text-[#e11d48] border-[#f5c2cf] hover:bg-[#fbd9e2]",
  yellow: "bg-[#fff7ec] text-[#d97706] border-[#fcd9a8] hover:bg-[#ffefd9]",
  gray: "bg-[#f1f5f9] text-[#64748b] border-[#d7e0ea] hover:bg-[#e8eef4]",
};

export function LoginAccessBadge({ owner, business }: { owner: string; business: string }) {
  const [info, setInfo] = useState<Info | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [tick, setTick] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tick === 0) setInfo(undefined);
    if (!owner && !business) { setInfo(null); return; }
    let cancelled = false;
    fetch(`/api/clients/access?owner=${encodeURIComponent(owner)}&business=${encodeURIComponent(business)}`)
      .then((r) => (r.status === 403 ? null : r.json()))
      .then((j) => { if (!cancelled) setInfo(j as Info | null); })
      .catch(() => { if (!cancelled) setInfo(null); });
    return () => { cancelled = true; };
  }, [owner, business, tick]);

  const task = info?.task ?? null;
  const busy = task ? ["queued_browser", "running"].includes(task.status) : false;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setTick((n) => n + 1), 20_000);
    return () => clearInterval(t);
  }, [busy]);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const send = async (action: "off" | "on") => {
    const name = business || owner;
    const ask = action === "off"
      ? `Turn OFF ${name}'s GoHighLevel login?\n\nThey will not see conversations, appointments, the pipeline or their leads until you turn it back on. Their login is not deleted.`
      : `Turn ${name}'s GoHighLevel login back ON?\n\nThey get back exactly what they had before.`;
    if (!window.confirm(ask)) return;
    setSending(true);
    try {
      const r = await fetch("/api/clients/access", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owner, business, businessName: business, action }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Could not send");
      toast.success(j.reused ? "Already sent to the Mac Mini" : action === "off" ? "Sent to the Mac Mini — it will turn the login off" : "Sent to the Mac Mini — it will turn the login back on");
      setTick((n) => n + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send");
    } finally {
      setSending(false);
    }
  };

  if (info === undefined || info === null) return null;
  if (!info.located || info.protected) return null;

  const st = info.state;
  const label = info.error ? "Unknown" : busy ? (task?.kind === "off" ? "Turning off…" : "Turning on…")
    : st === "on" ? "On" : st === "off" ? "Off" : st === "partly" ? "Partly off" : "No login";
  const tone = info.error ? "gray" : busy ? "yellow" : st === "on" ? "green" : st === "off" ? "red" : st === "partly" ? "yellow" : "gray";
  const stuck = task?.result?.match(/ACCESS: STUCK — ([^\n]*)/)?.[1];
  const taskLine = !task ? null
    : busy ? (task.status === "running" ? `The Mac Mini is turning the login ${task.kind} now…` : "Waiting for the Mac Mini…")
    : task.status === "done" ? `The Mac Mini turned the login ${task.kind} on ${new Date(task.at).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" })}.`
    : `The Mac Mini could not finish${stuck ? `: ${stuck}` : ""}.`;
  const canOff = !info.error && !busy && (st === "on" || st === "partly");
  const canOn = !info.error && !busy && (st === "off" || st === "partly");

  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border transition-colors cursor-pointer ${STYLE[tone]}`}>
        Login: <strong className="ml-1">{label}</strong>
        <ChevronDown size={12} className={`ml-1 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-2 z-30 w-72 max-w-[calc(100vw-32px)] max-sm:fixed max-sm:inset-x-4 max-sm:top-auto max-sm:bottom-4 max-sm:w-auto max-sm:max-w-none max-sm:max-h-[70vh] max-sm:overflow-y-auto max-sm:z-50 bg-white border border-[#e4ebf2] rounded-xl p-3 text-left text-xs text-[#34568a] space-y-1.5"
          style={{ boxShadow: "var(--shadow-md)" }}>
          {info.error ? (
            <p className="text-[#e11d48]">Could not read GoHighLevel right now. Try again in a minute.</p>
          ) : st === "no_logins" ? (
            <p>This account has no client login.</p>
          ) : (
            <>
              <p>{st === "on" ? "The client can use their GoHighLevel account." : st === "off" ? "The client's login is off — they see nothing." : "Some of the client's logins are off."}</p>
              {(info.logins ?? []).map((l) => (
                <p key={l.email}><span className="text-[#697a91]">{l.on ? "On" : "Off"}:</span> {l.name || l.email}{l.name ? <span className="text-[#697a91]"> · {l.email}</span> : null}</p>
              ))}
            </>
          )}
          {taskLine && <p className={`font-medium ${busy || task?.status === "done" ? "text-[#0e8f88]" : "text-[#e11d48]"}`}>{taskLine}</p>}
          {canOff && (
            <button type="button" onClick={() => send("off")} disabled={sending}
              className="w-full mt-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#f5c2cf] bg-white hover:bg-[#fde8ee] disabled:opacity-60 text-[#e11d48] font-medium px-3 py-1.5">
              {sending && <Loader2 size={12} className="animate-spin" />}
              {sending ? "Sending…" : "Turn login off (not paid)"}
            </button>
          )}
          {canOn && (
            <button type="button" onClick={() => send("on")} disabled={sending}
              className="w-full mt-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0e8f88] hover:bg-[#0b7570] disabled:opacity-60 text-white font-medium px-3 py-1.5">
              {sending && <Loader2 size={12} className="animate-spin" />}
              {sending ? "Sending…" : "Turn login back on (paid)"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
