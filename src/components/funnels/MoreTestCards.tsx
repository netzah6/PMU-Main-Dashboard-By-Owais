import type { ReactNode } from "react";

/* Funnels tab, "B2C A/B tests" list: the tests that ran with no card on this
   tab (owner, 12/09/2026: "every A/B test that we are running right now, I
   want to see it on the funnels tab … I must be on the loop"), plus the
   ended "Next available times" row. Read-only: no switch here, so opening
   the list can never start or stop a test. Numbers: /api/onebox/abtests2. */

export type TwoSide = { people: number; paid: number; opened: number | null };
export type Split = { since: string | null; a: TwoSide; b: TwoSide; sent: number; needPerSide: number | null; endedAt?: string; after?: { enrolled: number; sent: number } };
export type Pilot = { since: string | null; studios: number; texted: number; answered: number; waiting: number };
export type SoonSide = { leads: number; picked: number; paid: number };
export type SoonEnded = { a: SoonSide; b: SoonSide; since: string; endedAt?: string };
type Failed = { error: string };

const usDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
const n = (x: number) => x.toLocaleString("en-US");
const pctOf = (paid: number, of: number) => (of > 0 ? `${Math.round((paid / of) * 1000) / 10}%` : "—");
const CARD = "mb-4 border border-[#e4ebf2] rounded-xl bg-white px-4 py-2.5";
const TH = "py-1 font-medium", TD = "py-1.5";

function failed(name: string, x: Failed) {
  return <div className="mb-4 border border-dashed border-[#f5c2c7] rounded-xl bg-white px-4 py-2.5 text-xs text-[#b42318]" title={x.error}>🧪 <b>{name}</b>: numbers not available right now, will retry.</div>;
}

/* One 50/50 "gets it / gets nothing" test: both sides counted the same way
   (people who reached the moment the text or email goes out, not paid before). */
function SplitCard({ title, what, judge, aName, aNote, bName, bNote, peopleHead, peopleTip, x }: {
  title: string; what: string; judge: string; aName: string; aNote: string; bName: string; bNote: string; peopleHead: string; peopleTip: string; x: Split;
}) {
  const rows: [string, string, TwoSide][] = [[aName, aNote, x.a], [bName, bNote, x.b]];
  return (
    <div className={CARD}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 {title}</span>
        {x.since && <span className="text-xs text-[#697a91]">since {usDate(x.since)}</span>}
      </div>
      <div className="mb-1 text-xs text-[#4a5a6e]">{what}</div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Side</th>
          <th className={TH} title={peopleTip}>{peopleHead}</th>
          <th className={TH} title="Opened the link we sent">Opened the link</th>
          <th className={TH} title="Paid a deposit within 7 days">Paid</th>
          <th className={TH} title="Paid ÷ leads, so far. Recent leads still have days left to pay (the same on both sides).">Paid % so far</th>
        </tr></thead>
        <tbody>
          {rows.map(([name, note, s]) => (
            <tr key={name} className="border-t border-[#f0f4f8]">
              <td className={`${TD} pr-2`}><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
              <td className={TD}>{n(s.people)}</td>
              <td className={TD}>{s.opened == null ? "—" : n(s.opened)}</td>
              <td className={TD}>{n(s.paid)}</td>
              <td className={`${TD} font-semibold`}>{pctOf(s.paid, s.people)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1.5 text-[11px] text-[#8595a8]">{judge}{x.needPerSide ? ` A fair answer needs about ${n(x.needPerSide)} leads a side.` : ""}</div>
    </div>
  );
}

/** The running tests that had no card: pick text, deposit email, re-book text, and the longer follow-up pilot. */
export function MoreActiveTestCards({ pick, email, rebook, lfu }: { pick?: Split | Failed; email?: Split | Failed; rebook?: Split | Failed; lfu?: Pilot | Failed }): ReactNode {
  return (<>
    {pick && ("error" in pick ? failed("Finish-your-booking text test", pick) : pick.endedAt ? null : (
      <SplitCard x={pick}
        title="Finish-your-booking text — 1 hour after a time pick, 50/50 by phone"
        what="A lead picks a time, does not pay and stays quiet. Half get one text with her time and pay link about 1 hour later. Studios with the AI only. Changed 12/10/2026: when she answers this text, the “never answered” follow-ups stop and one photo question goes out about 3 minutes later (not in Alluring and Yeni). Compare before and after 12/10 separately."
        judge="Judge on Paid: more on the text side means the text works."
        peopleHead="Quiet leads" peopleTip="Picked a time, did not pay, did not text back, and reached the moment the text goes out"
        aName="A — gets the text" aNote="“You picked {day} at {time}. Finish your booking here” + her pay link"
        bName="B — no text" bNote="Nothing extra is sent" />
    ))}
    {email && ("error" in email ? failed("Deposit reminder email test", email) : (
      <SplitCard x={email}
        title="Deposit reminder email — 50/50 by phone"
        what="A lead picks a time and does not pay. Half get two emails from her artist (1 hour later and the next day) with her pay link."
        judge="Judge on Paid: more on the email side means the emails work."
        peopleHead="Leads" peopleTip="Picked a time and had not paid in the first hour"
        aName="A — gets the emails" aNote="“Finish your deposit” email, twice at most"
        bName="B — no email" bNote="Nothing extra is sent" />
    ))}
    {rebook && ("error" in rebook ? failed("Your-time-has-passed text test", rebook) : rebook.endedAt ? null : (
      <SplitCard x={rebook}
        title="Your-time-has-passed text — 50/50 by phone"
        what="A lead picked a time, did not pay, and the time went by. Half get one text the next day offering a new time."
        judge="Judge on Paid: more on the text side means the text works."
        peopleHead="Leads" peopleTip="Her picked time passed, still not paid, and she reached the moment the text goes out"
        aName="A — gets the text" aNote="One text with a link back to the calendar"
        bName="B — no text" bNote="Nothing extra is sent" />
    ))}
    {lfu && ("error" in lfu ? failed("Longer follow-up pilot", lfu) : (
      <div className={CARD}>
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className="text-sm font-medium text-[#1c2b3a]">🧪 Longer follow-up for older leads — pilot in {lfu.studios} studios</span>
          {lfu.since && <span className="text-xs text-[#697a91]">since {usDate(lfu.since)}</span>}
          <span className="text-[11px] font-semibold rounded-full border border-[#cbd5e1] bg-[#f1f5f9] text-[#475569] px-2 py-0.5">Pilot — not a 50/50</span>
        </div>
        <div className="mb-1 text-xs text-[#4a5a6e]">Older leads who never answered get a few more texts, up to day 100. No second side: we watch answers and complaints. Since 12/17/2026 half of these leads get a new first text (an even split inside each studio’s automation, Task 112); the two halves are not counted apart here yet.</div>
        <div className="text-xs text-[#1c2b3a]"><b>{n(lfu.texted)}</b> leads texted · <b>{n(lfu.answered)}</b> answered · {n(lfu.waiting)} still waiting for their day</div>
        <div className="mt-1.5 text-[11px] text-[#8595a8]">Judge on answers that turn into bookings, with no complaints.</div>
      </div>
    ))}
  </>);
}

/** "Finish your booking" text: ended 12/11/2026, text won → every quiet picker in AI studios gets it (not Alluring / Yeni). Row in the Ended box. */
export function PickEndedRow({ pick }: { pick: Split }): ReactNode {
  const rows: [string, string, TwoSide][] = [
    ["A — gets the text", "“You picked {day} at {time}. Finish your booking here” + her pay link (kept)", pick.a],
    ["B — no text", "Nothing extra was sent", pick.b],
  ];
  return (
    <div className="border-t border-[#f0f4f8] first:border-t-0 px-4 py-2.5">
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 Finish-your-booking text — 1 hour after a time pick, 50/50</span>
        <span className="text-xs text-[#697a91]">ENDED · {pick.since ? usDate(pick.since) : ""} – {pick.endedAt ? usDate(pick.endedAt) : ""}</span>
        <span className="text-[11px] font-semibold rounded-full border border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d] px-2 py-0.5">A won — the text now goes to everyone (owner, 12/11/2026)</span>
      </div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Side</th><th className={TH}>Quiet leads</th><th className={TH}>Opened the link</th><th className={TH}>Paid</th><th className={TH}>Paid %</th>
        </tr></thead>
        <tbody>
          {rows.map(([name, note, s]) => (
            <tr key={name} className="border-t border-[#f0f4f8]">
              <td className={`${TD} pr-2`}><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
              <td className={TD}>{n(s.people)}</td><td className={TD}>{s.opened == null ? "—" : n(s.opened)}</td><td className={TD}>{n(s.paid)}</td><td className={`${TD} font-semibold`}>{pctOf(s.paid, s.people)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1.5 text-[11px] text-[#8595a8]">
        Since {pick.endedAt ? usDate(pick.endedAt) : ""} every quiet picker in studios with the AI gets the text (Alluring and Yeni stay as before).
        {pick.after ? ` Since then: ${n(pick.after.sent)} texts sent.` : ""} Numbers above stop on the end day.
      </div>
    </div>
  );
}

/** "Next available times": ended 12/07/2026, dropped by the owner 12/08. One row in the Ended box with its final numbers. */
export function SoonEndedRow({ soon }: { soon: SoonEnded }): ReactNode {
  const per100 = (s: SoonSide) => (s.leads > 0 ? String(Math.round((s.paid / s.leads) * 1000) / 10) : "—");
  const rows: [string, string, SoonSide][] = [
    ["A — today’s calendar", "Month calendar + the chosen day’s times (kept)", soon.a],
    ["C — next 3 times first", "The next 3 open times first; full calendar behind one tap (dropped)", soon.b],
  ];
  return (
    <div className="border-t border-[#f0f4f8] first:border-t-0 px-4 py-2.5">
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 Next available times — booking page, 50/50</span>
        <span className="text-xs text-[#697a91]">ENDED · {usDate(soon.since)} – {soon.endedAt ? usDate(soon.endedAt) : ""}</span>
        <span className="text-[11px] font-semibold rounded-full border border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d] px-2 py-0.5">A kept — the calendar for everyone; dropped by the owner 12/08/2026</span>
      </div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Side</th><th className={TH}>Leads</th><th className={TH}>Picked a time</th><th className={TH}>Paid</th><th className={TH}>Paid per 100 leads</th>
        </tr></thead>
        <tbody>
          {rows.map(([name, note, s]) => (
            <tr key={name} className="border-t border-[#f0f4f8]">
              <td className={`${TD} pr-2`}><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
              <td className={TD}>{n(s.leads)}</td><td className={TD}>{n(s.picked)}</td><td className={TD}>{n(s.paid)}</td><td className={`${TD} font-semibold`}>{per100(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1.5 text-[11px] text-[#8595a8]">Stopped after one day: deposits on the page fell while it ran. Nobody is sent to side C any more, so the lead counts no longer grow.</div>
    </div>
  );
}

/** "Price on the booking page" (lib/price-head): three groups by the studio's discounted rate, each its own 50/50. */
export type PriceSide = { leads: number; picked: number; paid: number };
export type PriceTest = { on: boolean; since: string | null; endedAt: string | null; kept?: "p" | null; groups: { g: string; label: string; a: PriceSide; p: PriceSide }[] };
export function PriceTestCard({ price }: { price: PriceTest | Failed }): ReactNode {
  if ("error" in price) return failed("Price on the booking page", price);
  const per100 = (s: PriceSide) => (s.leads > 0 ? String(Math.round((s.paid / s.leads) * 1000) / 10) : "—");
  const status = !price.on && price.endedAt && price.kept === "p"
    ? <span className="text-[11px] font-semibold rounded-full border border-[#cbd5e1] bg-[#f1f5f9] text-[#475569] px-2 py-0.5">Ended — tie; price shown kept for everyone (owner 01/01/2027)</span>
    : price.on
    ? <span className="text-[11px] font-semibold rounded-full border border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d] px-2 py-0.5">Running</span>
    : <span className="text-[11px] font-semibold rounded-full border border-[#cbd5e1] bg-[#f1f5f9] text-[#475569] px-2 py-0.5">{price.since ? "Stopped" : "Ready, switched off — waits for the owner’s yes"}</span>;
  const ended = !price.on && !!price.endedAt && price.kept === "p";
  return (
    <div className={ended ? "border-t border-[#f0f4f8] first:border-t-0 px-4 py-2.5" : CARD}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 Price on the booking page — 3 groups, each 50/50</span>
        {price.since && <span className="text-xs text-[#697a91]">since {usDate(price.since)}{price.endedAt ? ` – ${usDate(price.endedAt)}` : ""}</span>}
        {status}
      </div>
      <div className="mb-1 text-xs text-[#4a5a6e]">Half of each studio’s visitors see one short header with her price (“Book now, save $150 · $449 struck, $299”) instead of today’s title. Groups by the studio’s discounted rate. Studios at $400+ or with no discounted rate, (V1), form-only and Alluring are not in it. Yeni joined on 12/12/2026 (group C).</div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Group · side</th><th className={TH}>Leads</th><th className={TH}>Picked a time</th><th className={TH}>Paid</th><th className={TH} title="Paid ÷ leads × 100, so far">Paid per 100 leads</th>
        </tr></thead>
        <tbody>
          {price.groups.flatMap((gr) => ([["A — today’s title", gr.a], ["P — price shown", gr.p]] as [string, PriceSide][]).map(([side, s], i) => (
            <tr key={gr.g + side} className={i === 0 ? "border-t-2 border-[#e4ebf2]" : "border-t border-[#f0f4f8]"}>
              <td className={`${TD} pr-2`}>{i === 0 && <div className="font-semibold text-[#1c2b3a]">Group {gr.g} · {gr.label}</div>}<span className="text-[#4a5a6e]">{side}</span></td>
              <td className={TD}>{n(s.leads)}</td><td className={TD}>{n(s.picked)}</td><td className={TD}>{n(s.paid)}</td><td className={`${TD} font-semibold`}>{per100(s)}</td>
            </tr>
          )))}
        </tbody>
      </table>
      <div className="mt-1.5 text-[11px] text-[#8595a8]">{ended ? "Same deposits on both sides in all 3 groups; with the price shown fewer women picked a time but as many paid. Since the end every visitor in the 3 groups sees the price." : "Judge each group on paid per 100 leads. A fair answer needs about 2,000 leads a side per group (about 2–3 months; group A is the slowest)."}</div>
    </div>
  );
}

/** "Trust box on the pay page" (lib/trust-box, owner 12/19/2026): one 50/50 per lead (her phone). Card added 12/27/2026 (Task 271). */
export type TrustSide = { leads: number; picked: number; paid: number };
export type TrustStudio = { slug: string; name: string; a: { leads: number; paid: number }; b: { leads: number; paid: number } };
export type TrustTest = { on: boolean; since: string | null; endedAt: string | null; a: TrustSide; b: TrustSide; studios?: TrustStudio[] };
/* Team preview of a studio's deposit step (read only, no lead made, never
   counted): &trust=b forces the side with the box, without it = today's step. */
const trustPreview = (slug: string, withBox: boolean) => `https://book.pmu-care.com/f/${encodeURIComponent(slug)}?preview=deposit${withBox ? "&trust=b" : ""}`;
const BTN = "inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap hover:opacity-80";
export function TrustBoxTestCard({ trust }: { trust: TrustTest | Failed }): ReactNode {
  if ("error" in trust) return failed("Trust box on the pay page", trust);
  /* Owner 12/28 (INBOX 331): only studios with trust-box results, no empty rows. */
  const both = (trust.studios ?? []).filter((r) => r.a.leads > 0 && r.b.leads > 0);
  const oneSide = (trust.studios ?? []).filter((r) => (r.a.leads > 0) !== (r.b.leads > 0)).length;
  const per100 = (s: TrustSide) => (s.leads > 0 ? `${Math.round((s.paid / s.leads) * 1000) / 10}%` : "—");
  const status = trust.on
    ? <span className="text-[11px] font-semibold rounded-full border border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d] px-2 py-0.5">Running</span>
    : <span className="text-[11px] font-semibold rounded-full border border-[#cbd5e1] bg-[#f1f5f9] text-[#475569] px-2 py-0.5">{trust.since ? "Stopped" : "Ready, switched off"}</span>;
  return (
    <div className={CARD}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 Trust box on the pay page — 50/50</span>
        {trust.since && <span className="text-xs text-[#697a91]">since {usDate(trust.since)}{trust.endedAt ? ` – ${usDate(trust.endedAt)}` : ""}</span>}
        {status}
      </div>
      <div className="mb-1 text-xs text-[#4a5a6e]">Half of the leads see a small box above the card box on the deposit step: the studio’s photo, name, Google rating and address. The other half see today’s deposit step. (V1), form-only pages, Alluring, Yeni and the other kept-out studios are not in it.</div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Side</th><th className={TH}>Leads</th><th className={TH}>Picked a time</th><th className={TH}>Paid</th><th className={TH} title="Paid ÷ leads, so far">Deposit %</th>
        </tr></thead>
        <tbody>
          {([["B — with trust box", trust.b], ["A — without (today’s step)", trust.a]] as [string, TrustSide][]).map(([side, s]) => (
            <tr key={side} className="border-t border-[#f0f4f8]">
              <td className={`${TD} pr-2 text-[#4a5a6e]`}>{side}</td>
              <td className={TD}>{n(s.leads)}</td><td className={TD}>{n(s.picked)}</td><td className={TD}>{n(s.paid)}</td><td className={`${TD} font-semibold`}>{per100(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1.5 text-[11px] text-[#8595a8]">Judge on deposit % (paid ÷ leads). Each woman counts once per page, even if she filled the form twice. Demo pages are left out.</div>
      {both.length > 0 && (
        <details className="mt-2 border-t border-[#f0f4f8] pt-1.5">
          <summary className="cursor-pointer text-xs font-medium text-[#2563eb]">See each studio ({n(both.length)})</summary>
          <div className="mt-1 text-[11px] text-[#8595a8]">Deposit % for each group (deposits / leads). Only studios with test leads in both groups{oneSide > 0 ? ` (${oneSide} with leads in one group only are left out)` : ""}. Few leads per studio, so one studio alone can not decide the test. The buttons open her deposit step as a team preview: nothing is saved or counted.</div>
          <div className="mt-1 max-h-[420px] overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white"><tr className="text-left text-[#697a91]">
                <th className={TH}>Studio</th><th className={TH}>B · with box</th><th className={TH}>A · without</th>
              </tr></thead>
              <tbody>
                {both.map((r) => {
                  const cell = (x: { leads: number; paid: number }) => <><span className="font-semibold text-[#1c2b3a]">{Math.round((x.paid / x.leads) * 1000) / 10}%</span> <span className="text-[#697a91]">({n(x.paid)}/{n(x.leads)})</span></>;
                  return (
                    <tr key={r.slug} className="border-t border-[#f0f4f8]">
                      <td className={`${TD} pr-2 text-[#1c2b3a]`}>
                        <div>{r.name}</div>
                        <div className="mt-0.5">
                          <a href={trustPreview(r.slug, true)} target="_blank" rel="noreferrer" className={`${BTN} mr-1 border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d]`}>Page with box ↗</a>
                          <a href={trustPreview(r.slug, false)} target="_blank" rel="noreferrer" className={`${BTN} border-[#cbd5e1] bg-[#f1f5f9] text-[#475569]`}>Without ↗</a>
                        </div>
                      </td>
                      <td className={`${TD} pr-2 whitespace-nowrap align-top`}>{cell(r.b)}</td>
                      <td className={`${TD} whitespace-nowrap align-top`}>{cell(r.a)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

const STATUS_ON = "text-[11px] font-semibold rounded-full border border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d] px-2 py-0.5";
const STATUS_OFF = "text-[11px] font-semibold rounded-full border border-[#cbd5e1] bg-[#f1f5f9] text-[#475569] px-2 py-0.5";
const per100 = (paid: number, leads: number) => (leads > 0 ? String(Math.round((paid / leads) * 1000) / 10) : "—");

/** "Later" leads check-back (lib/later-leads): half get one text on the day they named, half nothing. Card added 12/27/2026 (Task 272). */
export type LaterSide = { leads: number; due: number; paid: number };
export type LaterTest = { since: string | null; on: boolean; text: LaterSide; hold: LaterSide };
export function LaterLeadsCard({ later }: { later: LaterTest | Failed }): ReactNode {
  if ("error" in later) return failed("“Later” leads check-back", later);
  const rows: [string, string, LaterSide][] = [
    ["A — gets the check-back text", "One text on the day she named (11 AM her time), one last nudge 3 weeks later", later.text],
    ["B — no text", "Only recorded, nothing is sent", later.hold],
  ];
  return (
    <div className={CARD}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 “Later” leads check-back text — 50/50 by phone</span>
        {later.since && <span className="text-xs text-[#697a91]">since {usDate(later.since)}</span>}
        <span className={later.on ? STATUS_ON : STATUS_OFF}>{later.on ? "Running" : "Stopped"}</span>
      </div>
      <div className="mb-1 text-xs text-[#4a5a6e]">Leads who told the AI “later” (after the holidays, saving money, need to think). Half get one check-back text on that day, half get nothing. Leads where the AI already had a check-in planned are left out on both sides. Not in Alluring and Yeni.</div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Side</th><th className={TH}>Leads</th><th className={TH} title="Her check-back day has come">Day reached</th><th className={TH} title="Paid on the funnel after she was picked">Paid after</th><th className={TH}>Paid per 100 leads</th>
        </tr></thead>
        <tbody>
          {rows.map(([name, note, s]) => (
            <tr key={name} className="border-t border-[#f0f4f8]">
              <td className={`${TD} pr-2`}><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
              <td className={TD}>{n(s.leads)}</td><td className={TD}>{n(s.due)}</td><td className={TD}>{n(s.paid)}</td><td className={`${TD} font-semibold`}>{per100(s.paid, s.leads)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1.5 text-[11px] text-[#8595a8]">Judge on paid after the check-back day. Many leads named a day in January or later, so most results come in 2027.</div>
    </div>
  );
}

/** Win-back offer texts to old leads (lib/old-lead-offer): pilot, no second side. Card added 12/27/2026 (Task 272). */
export type WinbackPilot = { since: string | null; studiosOn: number; text1: number; text2: number; booked: number; paid: number };
export function WinbackPilotCard({ winback }: { winback: WinbackPilot | Failed }): ReactNode {
  if ("error" in winback) return failed("Win-back offer pilot", winback);
  return (
    <div className={CARD}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 Win-back offer to old leads — pilot in {winback.studiosOn} studio{winback.studiosOn === 1 ? "" : "s"}</span>
        {winback.since && <span className="text-xs text-[#697a91]">since {usDate(winback.since)}</span>}
        <span className={winback.studiosOn ? STATUS_ON : STATUS_OFF}>{winback.studiosOn ? "Pilot — not a 50/50" : "Stopped"}</span>
      </div>
      <div className="mb-1 text-xs text-[#4a5a6e]">Leads from 30–365 days ago who never booked get one text with the studio’s offer (“Reply YES in the next 48 hours”), and one reminder the next studio day if they do not answer. On now: Belisima Brows Orlando (Sima). No second side.</div>
      <div className="text-xs text-[#1c2b3a]"><b>{n(winback.text1)}</b> got the first text · <b>{n(winback.text2)}</b> got the reminder · <b>{n(winback.booked)}</b> booked after · <b>{n(winback.paid)}</b> paid after</div>
      <div className="mt-1.5 text-[11px] text-[#8595a8]">Judge on bookings with a deposit, with no complaints. Booked = an appointment added after her first text.</div>
    </div>
  );
}

/** "3 times" AI test (Task 113, live 12/20/2026): side B gets 3 open times right away. Card added 12/27/2026 (Task 272). */
export type TimesSide = { leads: number; offer: number; booked: number; paid: number };
export type TimesTest = { since: string; a: TimesSide; b: TimesSide };
export function TimesTestCard({ times }: { times: TimesTest | Failed }): ReactNode {
  if ("error" in times) return failed("3 times test (AI)", times);
  const rows: [string, string, TimesSide][] = [
    ["A — today’s way", "The AI asks morning or afternoon first, then offers times", times.a],
    ["B — 3 times right away", "The AI offers 3 open times at once; after her pick, the pay link with her time filled in", times.b],
  ];
  return (
    <div className={CARD}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 AI offers 3 times right away vs today’s way — main AI, 50/50</span>
        <span className="text-xs text-[#697a91]">since {usDate(times.since)}</span>
        <span className={STATUS_ON}>Running</span>
      </div>
      <div className="mb-1 text-xs text-[#4a5a6e]">Split by the lead’s record (first character), so it never clashes with the sales-words test. Counted on the same leads as the sales-words card.</div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Side</th><th className={TH}>Leads</th><th className={TH}>Offered times</th><th className={TH}>Booked</th><th className={TH}>Paid</th><th className={TH}>Paid per 100 leads</th>
        </tr></thead>
        <tbody>
          {rows.map(([name, note, s]) => (
            <tr key={name} className="border-t border-[#f0f4f8]">
              <td className={`${TD} pr-2`}><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
              <td className={TD}>{n(s.leads)}</td><td className={TD}>{n(s.offer)}</td><td className={TD}>{n(s.booked)}</td><td className={TD}>{n(s.paid)}</td><td className={`${TD} font-semibold`}>{per100(s.paid, s.leads)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1.5 text-[11px] text-[#8595a8]">Judge on paid per 100 leads. Planned read: 01/19/2027. Recent leads still have days left to pay.</div>
    </div>
  );
}

/** Your-time-has-passed text: switched off 12/19/2026. Row in the Ended box with its final numbers. */
export function RebookEndedRow({ rebook }: { rebook: Split }): ReactNode {
  const rows: [string, TwoSide][] = [["A — gets the text", rebook.a], ["B — no text", rebook.b]];
  return (
    <div className="border-t border-[#f0f4f8] first:border-t-0 px-4 py-2.5">
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 Your-time-has-passed text — 50/50 by phone</span>
        <span className="text-xs text-[#697a91]">ENDED · {rebook.since ? usDate(rebook.since) : ""} – {rebook.endedAt ? usDate(rebook.endedAt) : ""}</span>
        <span className={STATUS_OFF}>Stopped by the owner 12/19/2026</span>
      </div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Side</th><th className={TH}>Leads</th><th className={TH}>Opened the link</th><th className={TH}>Paid</th><th className={TH}>Paid %</th>
        </tr></thead>
        <tbody>
          {rows.map(([name, s]) => (
            <tr key={name} className="border-t border-[#f0f4f8]">
              <td className={`${TD} pr-2 text-[#1c2b3a]`}>{name}</td>
              <td className={TD}>{n(s.people)}</td><td className={TD}>{s.opened == null ? "—" : n(s.opened)}</td><td className={TD}>{n(s.paid)}</td><td className={`${TD} font-semibold`}>{pctOf(s.paid, s.people)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "First reply shows her time" test: ended by the owner 01/01/2027, the old reply is kept for everyone.
    Counted = answered our first text within an hour of her pick and had not paid yet; paid = a deposit
    within 7 days of that answer. Final % only on leads whose 7 days are over. */
export type ReplyEndedSide = { tagged: number; counted: number; paid: number; gotNewText: number; matured: { counted: number; paid: number } };
export function ReplyEndedRow({ reply }: { reply: { since: string | null; studios: number; new: ReplyEndedSide; same: ReplyEndedSide; endedAt?: string } }): ReactNode {
  const rows: [string, ReplyEndedSide][] = [["A — today’s question (kept)", reply.same], ["B — her time + pay link", reply.new]];
  return (
    <div className="border-t border-[#f0f4f8] first:border-t-0 px-4 py-2.5">
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 First reply shows her time — {reply.studios} studios, 50/50 by phone</span>
        <span className="text-xs text-[#697a91]">ENDED · {reply.since ? usDate(reply.since) : ""} – {reply.endedAt ? usDate(reply.endedAt) : ""}</span>
        <span className={STATUS_OFF}>A won — old reply kept for everyone (owner 01/01/2027)</span>
      </div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className={TH}>Side</th><th className={TH}>Picked a time</th><th className={TH} title="Answered our first text within one hour of her pick and had not paid yet">Answered in 1 hour</th><th className={TH} title="Paid a deposit within 7 days of her answer">Paid after</th><th className={TH} title="Only leads whose 7 days are over">Deposit %</th>
        </tr></thead>
        <tbody>
          {rows.map(([name, s]) => (
            <tr key={name} className="border-t border-[#f0f4f8]">
              <td className={`${TD} pr-2 text-[#1c2b3a]`}>{name}</td>
              <td className={TD}>{n(s.tagged)}</td><td className={TD}>{n(s.counted)}</td><td className={TD}>{n(s.paid)}</td><td className={`${TD} font-semibold`}>{pctOf(s.matured.paid, s.matured.counted)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Deposit" vs "reservation fee" word test (Task 116): ran 12/20/2026 15:13–22:40 UTC; owner ended it the same day. No clean numbers. */
export function FeeWordEndedRow(): ReactNode {
  return (
    <div className="border-t border-[#f0f4f8] first:border-t-0 px-4 py-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 “Deposit” vs “reservation fee” word (AI) — 50/50</span>
        <span className="text-xs text-[#697a91]">ENDED · 12/20/2026 – 12/20/2026</span>
        <span className={STATUS_OFF}>Ended by the owner — “reservation fee” for everyone</span>
      </div>
      <div className="mt-1 text-[11px] text-[#8595a8]">Stopped after about 7 hours: the “reservation fee” half sometimes got “deposit”, so the numbers are not clean and are not shown.</div>
    </div>
  );
}
