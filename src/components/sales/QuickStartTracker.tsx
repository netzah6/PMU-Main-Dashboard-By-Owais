"use client";
import { useState } from "react";
import type { QsTracker, TrackerPerson } from "@/lib/outreach-box";
import { wholePool, BLASTS, type QsBlastsState, type BlastRow, type WholePool } from "@/lib/qs-blasts";

/* ⚡ Quick Start Call tracker (owner yes 12/21/2026): ONE box at the top of Sales.
   Big numbers; a tap on a number opens the names (and her last reply). Live from
   GHL every 30 min (the discovery job). Read only: nothing here sends. */

type Key = keyof QsTracker["people"];
const GHL = "https://app.gohighlevel.com/v2/location/SfpNMJ5YU9lBkxss47lK";
const GHL_CONTACT = (id: string) => `${GHL}/contacts/detail/${id}`;
const GHL_CHAT = (convId: string) => `${GHL}/conversations/conversations/${convId}`;

const MOOD: Record<string, string> = { positive: "👍", negative: "👎", unsure: "❔" };

// showChat: owner only (owner 12/21: "a little button next to each client … open the conversation").
export function QuickStartTracker({ t, checkedAt, showChat = false, blasts }: { t: QsTracker; checkedAt?: string; showChat?: boolean; blasts?: QsBlastsState }) {
  const [open, setOpen] = useState<Key | "closedAll" | null>(null);
  const [blastOpen, setBlastOpen] = useState<string | null>(null);
  const [poolOpen, setPoolOpen] = useState<keyof WholePool["people"] | null>(null);
  const qc = blasts?.closed;
  const su = blasts?.signups;
  const wp = blasts && Object.values(blasts.rows).some((r) => r.members) ? wholePool(blasts.rows) : null;
  const poolTiles: Array<{ k: keyof WholePool["people"]; label: string; n: number; tone: string }> = wp ? [
    { k: "pool", label: "In the pool", n: wp.pool, tone: "text-[#1f3559]" },
    { k: "replied", label: "Replied", n: wp.replied, tone: "text-[#1f3559]" },
    { k: "positive", label: "👍 Yes", n: wp.positive, tone: "text-[#15803d]" },
    { k: "negative", label: "👎 No", n: wp.negative, tone: "text-[#be123c]" },
    { k: "booked", label: "📅 Booked a call", n: wp.booked, tone: "text-[#0e8f88]" },
    { k: "signed", label: "✅ Signed after a text offer", n: wp.signed, tone: "text-[#15803d]" },
    { k: "follow", label: "⏳ Still in follow-ups", n: wp.follow, tone: "text-[#34568a]" },
    { k: "quiet", label: "💤 No reply, follow-ups over", n: wp.quiet, tone: "text-[#94a3b8]" },
  ] : [];
  const tiles: Array<{ k: Key; label: string; n: number; tone: string; big?: boolean }> = [
    { k: "pool", label: "In the pool", n: t.pool, tone: "text-[#1f3559]" },
    { k: "replied", label: "Replied", n: t.replied, tone: "text-[#1f3559]" },
    { k: "positive", label: "👍 Positive", n: t.positive, tone: "text-[#15803d]" },
    { k: "negative", label: "👎 Negative", n: t.negative, tone: "text-[#be123c]" },
    { k: "unsure", label: "❔ Unsure", n: t.unsure, tone: t.unsure ? "text-[#d97706]" : "text-[#94a3b8]" },
    { k: "booked", label: "📅 Booked a call", n: t.booked, tone: "text-[#0e8f88]" },
    { k: "fuBefore", label: "⏳ Follow-ups · no reply yet", n: t.fuBefore, tone: "text-[#34568a]" },
    { k: "fuAfter", label: "💬 Follow-ups · after reply", n: t.fuAfter, tone: "text-[#34568a]" },
  ];
  // Small leftovers, shown only when someone is in them, so every person is counted somewhere.
  const extra = ([
    { k: "fuDone", label: `got all ${t.followTexts} texts, never replied`, n: t.fuDone },
    { k: "repliedIdle", label: "replied, nobody following up (AI off)", n: t.repliedIdle },
    { k: "stoppedSilent", label: "blocked our texts, never replied", n: t.stoppedSilent },
  ] as Array<{ k: Key; label: string; n: number }>).filter((x) => x.n > 0);
  const ago = checkedAt ? Math.round((Date.now() - Date.parse(checkedAt)) / 60000) : null;
  const list: TrackerPerson[] = open === "closedAll" && su ? su.people : open === "closedAll" ? [...(qc?.people.closed ?? []), ...(qc?.people.noProof ?? []).map((p) => ({ ...p, note: "booked, no signed agreement found" }))] : open ? t.people[open] : [];
  const label = open === "closedAll" && su ? `New pay-per-appointment sign-ups since ${new Date(su.since).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "numeric", day: "numeric" })}` : open === "closedAll" ? "Everyone ever booked on the Quick Start Call calendar" : open ? [...tiles, ...extra].find((x) => x.k === open)?.label : "";
  const rows = BLAST_ORDER.map((k) => blasts?.rows[k]).filter((r): r is BlastRow => !!r);
  return (
    <div className="rounded-xl border-2 border-[#9fe0dc] bg-white px-3 py-2.5">
      <div className="flex items-baseline gap-2">
        <div className="text-sm font-bold text-[#1f3559]">⚡ Quick Start Call tracker</div>
        <div className="text-[10px] text-[#8595a8]">live from GHL{ago != null ? ` · ${ago < 1 ? "now" : `${ago} min ago`}` : ""}</div>
      </div>
      {wp && (
        <div className="mt-1.5">
          <div className="text-[11px] font-bold text-[#1f3559]">Whole pool <span className="font-normal text-[#697a91]">· everyone who ever got a Quick Start / pay-per-appointment offer, each once{wp.lists < BLASTS.length ? ` · ${BLASTS.length - wp.lists} list${BLASTS.length - wp.lists > 1 ? "s" : ""} still loading` : ""}</span></div>
          <div className="mt-1 grid grid-cols-4 gap-1.5">
            {poolTiles.map((x) => (
              <button key={x.k} onClick={() => setPoolOpen(poolOpen === x.k ? null : x.k)}
                className={`rounded-lg border px-1.5 py-1.5 text-left ${poolOpen === x.k ? "border-[#0e8f88] bg-[#e9f9f8]" : "border-[#d7e3ef] bg-[#f3f7fb] hover:bg-[#eaf1f8]"}`}>
                <div className={`text-xl font-extrabold leading-none ${x.tone}`}>{x.n}</div>
                <div className="mt-0.5 text-[9.5px] font-semibold leading-tight text-[#697a91]">{x.label}</div>
              </button>
            ))}
          </div>
          {wp.unsure > 0 && <div className="mt-1 text-[10px] text-[#697a91]">Also: <button onClick={() => setPoolOpen(poolOpen === "unsure" ? null : "unsure")} className="underline">{wp.unsure} ❔ unsure replies</button></div>}
          {poolOpen && <People title={`Whole pool · ${poolTiles.find((x) => x.k === poolOpen)?.label ?? "❔ Unsure"}`} list={wp.people[poolOpen]} showChat={showChat} />}
        </div>
      )}
      <div className="mt-2.5 text-[11px] font-bold text-[#1f3559]">Current campaign <span className="font-normal text-[#697a91]">· since 12/16 · artists who did not answer earlier offers</span></div>
      <div className="mt-1 grid grid-cols-4 gap-1.5">
        {tiles.map((x) => (
          <button key={x.k} onClick={() => setOpen(open === x.k ? null : x.k)}
            className={`rounded-lg border px-1.5 py-1.5 text-left ${open === x.k ? "border-[#0e8f88] bg-[#e9f9f8]" : "border-[#e4ebf2] bg-[#f8fafc] hover:bg-[#f1f5f9]"}`}>
            <div className={`text-xl font-extrabold leading-none ${x.tone}`}>{x.n}</div>
            <div className="mt-0.5 text-[9.5px] font-semibold leading-tight text-[#697a91]">{x.label}</div>
          </button>
        ))}
      </div>
      {extra.length > 0 && (
        <div className="mt-1 text-[10px] text-[#697a91]">
          Also: {extra.map((x, i) => (
            <span key={x.k}>{i ? " · " : ""}<button onClick={() => setOpen(open === x.k ? null : x.k)} className="underline">{x.n} {x.label}</button></span>
          ))}
        </div>
      )}
      {qc && (
        <button onClick={() => setOpen(open === "closedAll" ? null : "closedAll")}
          className={`mt-1.5 flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left ${open === "closedAll" ? "border-[#15803d] bg-[#ecfdf3]" : "border-[#bbf7d0] bg-[#f3fdf6] hover:bg-[#ecfdf3]"}`}>
          {su ? (<>
            <span className="text-xl font-extrabold leading-none text-[#15803d]">{su.count}</span>
            <span className="text-[10.5px] font-semibold leading-tight text-[#3f5a49]">✅ new sign-ups since {new Date(su.since).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "numeric", day: "numeric" })} <span className="font-normal text-[#697a91]">· {su.fromQs} from Quick Start Calls</span></span>
          </>) : (<>
          <span className="text-xl font-extrabold leading-none text-[#15803d]">{qc.closed}</span>
          <span className="text-[10.5px] font-semibold leading-tight text-[#3f5a49]">✅ clients closed from Quick Start Calls <span className="font-normal text-[#697a91]">· signed agreement · of {qc.booked} ever booked{wp ? ` · ${qc.people.closed.filter((c) => wp.people.pool.some((x) => x.id === c.id)).length} came from the text offers, the rest from sales calls` : ""}</span></span>
          </>)}
        </button>
      )}
      {open && <People title={label ?? ""} list={list} showChat={showChat} />}
      {rows.length > 0 && (
        <details className="mt-1.5 rounded-lg border border-[#e4ebf2]">
          <summary className="cursor-pointer list-none px-2 py-1.5 text-[11px] font-semibold text-[#34568a]">▸ 📜 Past Quick Start text blasts · {rows.length}{rows.length < BLAST_ORDER.length ? ` (${BLAST_ORDER.length - rows.length} still loading)` : ""}</summary>
          <div className="px-1.5 pb-1.5">
            <div className="grid grid-cols-[1fr_repeat(6,2.1rem)] gap-x-0.5 px-1 text-[9px] font-semibold text-[#8595a8]">
              <span /> <span className="text-right">sent</span><span className="text-right">replied</span><span className="text-right">👍</span><span className="text-right">👎</span><span className="text-right">📅 call</span><span className="text-right">✅</span>
            </div>
            {rows.map((r) => (
              <div key={r.key}>
                <button onClick={() => setBlastOpen(blastOpen === r.key ? null : r.key)}
                  className={`grid w-full grid-cols-[1fr_repeat(6,2.1rem)] items-baseline gap-x-0.5 rounded-md px-1 py-1 text-left ${blastOpen === r.key ? "bg-[#e9f9f8]" : "hover:bg-[#f6f9fc]"}`}>
                  <span className="text-[10.5px] font-semibold leading-tight text-[#1f3559]">{r.name}<span className="font-normal text-[#8595a8]"> · {md(r.from)}</span></span>
                  <span className="text-right text-[11px] font-bold text-[#495a72]">{r.sent}</span>
                  <span className="text-right text-[11px] font-bold text-[#1f3559]">{r.replied}</span>
                  <span className="text-right text-[11px] font-bold text-[#15803d]">{r.positive}</span>
                  <span className="text-right text-[11px] font-bold text-[#be123c]">{r.negative}</span>
                  <span className="text-right text-[11px] font-bold text-[#0e8f88]">{r.beforeQs ? "–" : r.booked}</span>
                  <span className="text-right text-[11px] font-bold text-[#15803d]">{r.beforeQs && !r.closed ? "–" : r.closed}</span>
                </button>
                {blastOpen === r.key && (
                  <div className="pb-1">
                    {r.beforeQs && <div className="px-1 text-[10px] text-[#8595a8]">Sent before Quick Start Calls existed (11/26). Past clients often come back without signing again, so ✅ can miss them.</div>}
                    <People title="Replied" list={r.people.replied} showChat={showChat} />
                    {r.people.booked.length > 0 && <People title="📅 Booked a Quick Start Call" list={r.people.booked} showChat={showChat} />}
                    {r.people.closed.length > 0 && <People title="✅ Closed (signed agreement)" list={r.people.closed} showChat={showChat} />}
                  </div>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      <details className="mt-1.5 text-[10px] text-[#697a91]">
        <summary className="cursor-pointer list-none text-[#34568a]">▸ How we count</summary>
        <div className="mt-0.5 space-y-0.5">
          <div><b>Pool</b> = every artist who got the first Quick Start text (&ldquo;Are you taking new brow clients in January?&rdquo;).</div>
          <div><b>Positive</b> = booked a Quick Start Call, or gave a price, said yes, or asked a question. <b>Negative</b> = said stop, blocked texts, or her last reply says no. <b>Unsure</b> = anything else (always shown).</div>
          <div><b>Closed</b> = a signed agreement (our e-sign or the signed agreements list). Labels and board stages never count. Setters close before the Quick Start Call, so a signature up to 30 days before the booking counts.</div>
          <div><b>New sign-ups</b> = on the pay-per-appointment list, and signed (or had the first Launch Call) on/after the date shown, with no Launch Call before it. Past clients who came back and monthly clients who switched are not counted.</div>
          <div><b>Whole pool</b> = every artist in any list below, counted once. Her yes / no = her replies to the latest offer she answered. <b>Still in follow-ups</b> = not signed, not a no, and the pay-per-appointment AI is still on for her (or the current campaign still has texts to send her). <b>No reply, follow-ups over</b> = never answered and nothing more is planned.</div>
          <div><b>Past blasts</b>: each line counts only artists whose chat shows that blast&apos;s own first text. A reply counts for the latest blast before it. Older AI-tool offers (May–Aug) are not included.</div>
          <div><b>Follow-ups · no reply yet</b> = no reply, and the follow-up still has texts to send (up to {t.followTexts}). <b>Follow-ups · after reply</b> = replied, not a no, not booked yet, and the AI is still on for her.</div>
        </div>
      </details>
    </div>
  );
}

const BLAST_ORDER = ["aiOffer", "dec3", "bf2", "bfwb", "bf1", "winback"];
const md = (iso: string) => { const [, m, d] = iso.split("-"); return `${Number(m)}/${Number(d)}`; };

function People({ title, list, showChat }: { title: string; list: TrackerPerson[]; showChat: boolean }) {
  return (
    <div className="mt-1.5 rounded-lg bg-[#f6f9fc] px-2.5 py-1.5 text-[11px]">
      <div className="font-bold text-[#1f3559]">{title} · {list.length}</div>
      {list.length === 0 ? <div className="text-[#8595a8]">nobody</div> : (
        <ul className="mt-0.5 space-y-0.5 max-h-72 overflow-auto">
          {list.map((p) => (
            <li key={p.id} className="text-[#495a72]">
              {showChat && (
                <a href={p.convId ? GHL_CHAT(p.convId) : GHL_CONTACT(p.id)} target="_blank" rel="noreferrer" title="Open the chat with her in GHL"
                  className="mr-1 inline-flex items-center rounded-md border border-[#9fe0dc] bg-[#effaf9] px-1.5 py-px text-[10px] font-bold text-[#0e8f88] no-underline hover:bg-[#d9f3f1]">💬 Chat</a>
              )}
              {p.mood && <span>{MOOD[p.mood]} </span>}
              <a href={GHL_CONTACT(p.id)} target="_blank" rel="noreferrer" className="font-semibold text-[#1f3559] underline">{p.name}</a>
              {p.reply && <span className="text-[#697a91]"> · &ldquo;{p.reply}&rdquo;</span>}
              {p.note && <span className={p.note.startsWith("signed") ? "text-[#15803d]" : "text-[#8595a8]"}> · {p.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
