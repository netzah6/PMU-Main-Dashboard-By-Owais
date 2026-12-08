"use client";
import { useCallback, useEffect, useState } from "react";
import { Loader2, Check, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type Credit = {
  id: string;
  owner_key: string;
  client_label: string | null;
  amount: number;
  reason: string;
  status: "pending" | "approved" | "denied";
  applied: number;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
};

const money = (n: number) => `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** Display only: the box is all credits, so a leading "Credit for" is noise
 *  (owner, 12/07/2026). The saved text is not changed. */
const shortReason = (r: string) => (r ?? "").replace(/^\s*credit for\s*:?\s*/i, "") || r;

/**
 * Account credit for PPS clients. A Client Success Coach asks for one and says
 * why; an admin approves it here. Approved credit comes off the client's next
 * service-fee charge automatically, so nothing has to be remembered on the day.
 */
export function CreditsPanel({
  clients, onChanged, open: openProp, onOpenChange, onSummary,
}: {
  clients: Array<{ ownerKey: string; label: string }>;
  onChanged?: () => void;
  /** Controlled mode + a summary feed, so the PPS Billing tab can show the
   *  unused balance on its panel bar without opening the panel. */
  open?: boolean; onOpenChange?: (open: boolean) => void;
  onSummary?: (s: { unused: number; pending: number }) => void;
}) {
  const [credits, setCredits] = useState<Credit[]>([]);
  const [role, setRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [openSelf, setOpenSelf] = useState(false);
  const open = openProp ?? openSelf;
  const setOpen = (v: boolean | ((o: boolean) => boolean)) => {
    const next = typeof v === "function" ? v(open) : v;
    if (onOpenChange) onOpenChange(next); else setOpenSelf(next);
  };
  const [ownerKey, setOwnerKey] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  // Look only: which request shows its full text, and whether the unused list is open.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showBalances, setShowBalances] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/credits");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed to load credits");
      setCredits(j.credits ?? []);
      setRole(j.role ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load credits");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const canRequest = role === "admin" || role === "editor";
  const isAdmin = role === "admin";
  const pending = credits.filter((c) => c.status === "pending");
  const active = credits.filter((c) => c.status === "approved" && Number(c.amount) - Number(c.applied) > 0);
  const unusedTotal = active.reduce((t, c) => t + (Number(c.amount) - Number(c.applied)), 0);
  // One chip per client: several approved credits add up to one balance
  // (billing draws them down together, oldest first) — user request 2026-09-16.
  const balances = Object.values(active.reduce<Record<string, { key: string; label: string; left: number; parts: Credit[] }>>((m, c) => {
    const b = (m[c.owner_key] ??= { key: c.owner_key, label: c.client_label || c.owner_key, left: 0, parts: [] });
    b.left += Number(c.amount) - Number(c.applied); b.parts.push(c);
    return m;
  }, {}));

  // Requests of the same client sit under one name with the total.
  const pendingGroups = Object.values(pending.reduce<Record<string, { key: string; label: string; total: number; items: Credit[] }>>((m, c) => {
    const g = (m[c.owner_key] ??= { key: c.owner_key, label: c.client_label || c.owner_key, total: 0, items: [] });
    g.total += Number(c.amount); g.items.push(c);
    return m;
  }, {}));
  const toggleExpanded = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function submit() {
    if (!ownerKey || !amount.trim() || !reason.trim() || busy) return;
    setBusy("new");
    setError(null);
    try {
      const label = clients.find((c) => c.ownerKey === ownerKey)?.label ?? ownerKey;
      const r = await fetch("/api/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerKey, clientLabel: label, amount, reason }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Request failed");
      setAdding(false); setOwnerKey(""); setAmount(""); setReason("");
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(null);
    }
  }

  async function decide(id: string, decision: "approve" | "deny") {
    if (busy) return;
    setBusy(`${id}:${decision}`); // remembers which button to spin
    setError(null);
    try {
      const r = await fetch("/api/credits/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Action failed");
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  // Feed the headline numbers to the parent so a collapsed panel can still
  // show "$395 unused" on the PPS Billing panel bar.
  useEffect(() => { onSummary?.({ unused: unusedTotal, pending: pending.length }); }, [unusedTotal, pending.length, onSummary]);

  if (loading) {
    return <div className="flex items-center gap-2 text-xs text-[#697a91] py-2"><Loader2 size={13} className="animate-spin" />Loading credits…</div>;
  }
  if (!canRequest && pending.length === 0 && active.length === 0) return null;

  return (
    <div className="rounded-xl border border-[#cfe3f7] bg-[#f7fbff] p-3 space-y-2">
      {/* Summary always visible; the breakdown and the Give-credit form sit
          behind the dropdown so the top of PPS stays short. */}
      <div className="flex items-center gap-2 flex-wrap cursor-pointer" onClick={() => setOpen((o) => !o)}>
        <h2 className="text-sm font-bold text-[#1d4ed8]">💳 Account credit</h2>
        {pending.length > 0 && (
          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#fff7ec] text-[#b45309] border border-[#fcd9a8]">
            {pending.length} waiting<span className="hidden sm:inline"> for approval</span>
          </span>
        )}
        {active.length > 0 && (
          <span className={cn("px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#e6f7ee] text-[#15803d] border border-[#c7edd4]",
            // On a phone the open box already shows this on its own green line.
            open && "hidden sm:inline")}>
            {money(unusedTotal)} unused
          </span>
        )}
        {canRequest && (
          <button onClick={(e) => { e.stopPropagation(); setOpen(true); setAdding((a) => !a); }}
            className="ml-auto flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-[#bfdbfe] bg-white text-[#1d4ed8] hover:bg-[#eff6ff]">
            {adding ? <X size={12} /> : <Plus size={12} />} {adding ? "Cancel" : "Give credit"}
          </button>
        )}
        <span className={cn("text-[#1d4ed8] text-xs", canRequest ? "" : "ml-auto")}>{open ? "▲" : "▼"}</span>
      </div>

      {error && <p className="text-[11px] text-[#e11d48]">{error}</p>}

      {open && adding && (
        <div className="rounded-lg border border-[#e4ebf2] bg-white p-2.5 space-y-2">
          <div className="flex gap-2">
            <select value={ownerKey} onChange={(e) => setOwnerKey(e.target.value)}
              className="flex-1 min-w-0 sm:min-w-[180px] px-2 py-1.5 bg-[#eef2f7] border border-[#d7e0ea] rounded-lg text-sm text-[#1f3559]">
              <option value="">Choose a client…</option>
              {clients.map((c) => <option key={c.ownerKey} value={c.ownerKey}>{c.label}</option>)}
            </select>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="$ amount" inputMode="decimal"
              className="w-[84px] sm:w-[110px] px-2 py-1.5 bg-[#eef2f7] border border-[#d7e0ea] rounded-lg text-sm text-[#1f3559]" />
          </div>
          {/* Phone: reason + button share one line, and the helper note is
              desktop-only, so the form is 2 lines tall (owner, 12/08/2026). */}
          <div className="flex items-center gap-2">
            <input value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="Why is this credit owed?"
              title="The client sees nothing — this is for the approval"
              className="flex-1 min-w-0 px-2 py-1.5 bg-[#eef2f7] border border-[#d7e0ea] rounded-lg text-sm text-[#1f3559]" />
            <button onClick={submit} disabled={busy === "new" || !ownerKey || !amount.trim() || !reason.trim()}
              title={isAdmin ? "Admins still approve it in the list below before it comes off a charge." : "Nicolas reviews it before it comes off a charge."}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#15B7AE] text-[#1f3559] disabled:opacity-50 whitespace-nowrap">
              {busy === "new" ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
              {isAdmin ? "Add" : "Send"}
            </button>
          </div>
        </div>
      )}

      {/* One short row per request, grouped by client, so a phone shows many
          at once. Tap the reason to read all of it and see who asked. */}
      {open && pendingGroups.length > 0 && (
        <div className="space-y-1.5">
          {pendingGroups.map((g) => (
            <div key={g.key} className="rounded-lg border border-[#f0e4cf] bg-white px-2.5 py-1.5">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 line-clamp-2 text-[13px] font-semibold leading-tight text-[#1f3559]">{g.label}</span>
                {g.items.length > 1 && <span className="shrink-0 text-[11px] text-[#697a91]" title={`${g.items.length} requests`}>×{g.items.length}</span>}
                <span className="shrink-0 text-[13px] font-bold text-[#1d4ed8]">{money(g.total)}</span>
              </div>
              {g.items.map((c) => {
                const full = expanded.has(c.id);
                return (
                  <div key={c.id} className="flex items-start gap-2 pt-1">
                    <button type="button" onClick={() => toggleExpanded(c.id)} aria-expanded={full}
                      className="min-w-0 flex-1 text-left text-[12px] leading-5 text-[#4b5d78] py-1">
                      <span className={cn("block", !full && "truncate")}>
                        {g.items.length > 1 && <b className="text-[#1d4ed8]">{money(c.amount)} · </b>}
                        {shortReason(c.reason)}
                      </span>
                      {full && (
                        <span className="block text-[11px] text-[#697a91]">
                          asked by {c.requested_by?.split("@")[0] ?? "—"}
                          {c.requested_at ? ` · ${new Date(c.requested_at).toLocaleDateString("en-US")}` : ""}
                        </span>
                      )}
                    </button>
                    {isAdmin ? (
                      <div className="flex shrink-0 gap-2">
                        <button disabled={!!busy} onClick={() => decide(c.id, "approve")} aria-label="Approve" title="Approve"
                          className="flex h-8 w-9 items-center justify-center rounded-lg bg-[#e6f7ee] hover:bg-[#d5f0e0] text-[#15803d] border border-[#86efac] disabled:opacity-50">
                          {busy === `${c.id}:approve` ? <Loader2 size={14} className="animate-spin" /> : <Check size={15} />}
                        </button>
                        <button disabled={!!busy} onClick={() => decide(c.id, "deny")} aria-label="Deny" title="Deny"
                          className="flex h-8 w-9 items-center justify-center rounded-lg bg-white hover:bg-[#fde8ee] text-[#e11d48] border border-[#f5c2cf] disabled:opacity-50">
                          {busy === `${c.id}:deny` ? <Loader2 size={14} className="animate-spin" /> : <X size={15} />}
                        </button>
                      </div>
                    ) : (
                      <span className="shrink-0 mt-1 px-2 py-0.5 rounded text-[11px] font-bold bg-[#fff7ec] text-[#b45309] border border-[#fcd9a8]">Waiting</span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* Unused credit: one line, the per-client list opens on tap. */}
      {open && balances.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowBalances((v) => !v)} aria-expanded={showBalances}
            className="flex w-full items-center gap-2 rounded-lg border border-[#c7edd4] bg-[#e6f7ee] px-2.5 py-1.5 text-left text-[12px] font-semibold text-[#15803d]">
            <span className="flex-1">{money(unusedTotal)} unused · {balances.length} client{balances.length === 1 ? "" : "s"}</span>
            <span className="text-[10px]">{showBalances ? "▲" : "▼"}</span>
          </button>
          {showBalances && (
            <div className="mt-1 divide-y divide-[#e4f3ea] rounded-lg border border-[#c7edd4] bg-white">
              {balances.map((b) => (
                <div key={b.key} className="flex items-baseline gap-2 px-2.5 py-1 text-[12px]"
                  title={b.parts.map((c) => `${money(Number(c.amount) - Number(c.applied))} left of ${money(c.amount)} — ${c.reason} (approved by ${c.decided_by?.split("@")[0] ?? "—"})`).join("\n")}>
                  <span className="min-w-0 flex-1 truncate text-[#1f3559]">{b.label}</span>
                  {b.parts.length > 1 && <span className="shrink-0 text-[11px] text-[#697a91]">{b.parts.length} credits</span>}
                  <span className="shrink-0 font-semibold text-[#15803d]">{money(b.left)} left</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
