"use client";
import type { QsPicture as Pic } from "@/lib/qs-picture";
import type { DailyOutreachLine } from "@/lib/daily-outreach";

/* Sales tab "Quick Start picture" (owner 12/22/2026, INBOX #74). Same look as
   the 12/22 picture. Live numbers refresh every 30 min; numbers checked by hand
   say so with their date. Admins only. */

const CSS = `
.qsp{--teal:#1f8a80;--teal2:#e6f4f2;--mag:#b8226b;--mag2:#fbe9f1;--navy:#22304f;--grey:#d9dee5;--txt:#22304f;--mut:#7a8597;color:var(--txt);font-size:14px;line-height:1.35}
.qsp .sheet{background:#fff;border-radius:14px;display:flex;flex-wrap:wrap;gap:10px;padding:10px;border:1px solid #e3e8ee}
.qsp .p{flex:1 1 340px;border:1px solid #edf0f3;border-radius:12px;padding:14px 16px;position:relative;min-width:0}
.qsp .h{font-size:10.5px;letter-spacing:.09em;font-weight:700;color:var(--mut);text-transform:uppercase;margin-bottom:10px}
.qsp .date{font-size:10.5px;color:var(--mut);position:absolute;right:14px;top:14px}
.qsp .grp{margin-bottom:14px}
.qsp .gt{display:flex;align-items:baseline;gap:8px;margin-bottom:6px;flex-wrap:wrap}
.qsp .gt b{font-size:13px}.qsp .big{font-size:26px;font-weight:800}
.qsp .dots{display:flex;flex-wrap:wrap;gap:3px}
.qsp .dots i{width:7px;height:7px;border-radius:50%;background:var(--grey);display:block}
.qsp .dots i.t{background:var(--teal)}.qsp .dots i.m{background:var(--mag)}.qsp .dots i.n{background:var(--navy)}
.qsp .key{display:flex;gap:6px 14px;margin-top:7px;font-size:12px;color:var(--mut);flex-wrap:wrap}
.qsp .key span,.qsp .rk span{display:flex;align-items:center;gap:5px}
.qsp em{font-style:normal;font-weight:800;color:var(--txt)}.qsp .key em{font-size:14px}
.qsp .sw{width:9px;height:9px;border-radius:50%;display:inline-block;flex:none}
.qsp .hand{font-size:10.5px;font-weight:700;color:#b45309;background:#fff7ed;border:1px solid #fed7aa;border-radius:6px;padding:0 5px;white-space:nowrap}
.qsp .path{display:flex;flex-direction:column;align-items:stretch;margin-top:4px;max-width:470px;margin-left:auto;margin-right:auto}
.qsp .node{display:flex;align-items:center;gap:14px}
.qsp .ic{width:52px;height:52px;border-radius:50%;border:3px solid var(--teal);display:flex;align-items:center;justify-content:center;flex:none;background:#fff}
.qsp .ic svg{width:24px;height:24px;stroke:var(--teal);fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.qsp .lbl{font-weight:700;font-size:15px;flex:1}
.qsp .cnt{display:flex;gap:6px}
.qsp .pill{border-radius:8px;padding:3px 8px;font-size:12px;font-weight:700;white-space:nowrap}
.qsp .pg1{background:var(--teal2);color:var(--teal)}.qsp .pg2{background:var(--mag2);color:var(--mag)}
.qsp .vline{width:3px;height:18px;background:var(--teal);margin-left:24.5px}
.qsp .arrowdown{width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:8px solid var(--teal);margin-left:20px}
.qsp .branch{display:flex;gap:16px;align-items:flex-start;margin-top:10px}
.qsp .box{border-radius:12px;padding:10px 12px;color:#fff;font-weight:700;width:100%}
.qsp .box small{display:block;font-size:10px;letter-spacing:.08em;opacity:.85;font-weight:700}
.qsp .yes{background:var(--teal)}.qsp .no{border:2px dashed #9aa4b2;color:#5f6b7d;background:#f6f8fa}
.qsp .tick{width:46px;height:46px;border-radius:50%;border:3px solid var(--teal);display:flex;align-items:center;justify-content:center;background:var(--teal2)}
.qsp .tick svg{width:22px;height:22px;stroke:var(--teal);fill:none;stroke-width:3}
.qsp .ya{color:var(--teal);font-weight:800;font-size:12px}.qsp .na{color:var(--mag);font-weight:800;font-size:12px}
.qsp .leg{display:flex;gap:10px;justify-content:center;margin:2px 0 10px;font-size:11.5px;color:var(--mut);flex-wrap:wrap}
.qsp .rb{border:1px solid #edf0f3;border-radius:10px;padding:10px 12px;margin-bottom:9px}
.qsp .rb .t{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.qsp .rb .t .big{font-size:24px}.qsp .rb .t b{font-size:13.5px}
.qsp .to{font-size:11.5px;color:var(--mut);margin:1px 0 6px}
.qsp .bar{display:flex;height:14px;border-radius:5px;overflow:hidden;margin-bottom:6px;background:var(--grey)}
.qsp .bar span{display:block;height:100%}
.qsp .rk{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px}
.qsp .dash{border:2px dashed #b4bdc8;color:#5f6b7d;border-radius:6px;padding:1px 6px;font-size:10.5px;font-weight:800;letter-spacing:.04em}
.qsp .nc{color:#b45309;font-weight:700}
.qsp .foot{font-size:10.5px;color:var(--mut);margin-top:6px}
`;

const fmt = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" });
const Dots = ({ parts }: { parts: [number, string][] }) => (
  <div className="dots">{parts.flatMap(([n, c], k) => Array.from({ length: Math.max(0, n) }, (_, i) => <i key={`${k}-${i}`} className={c} />))}</div>
);
const Sw = ({ c }: { c: string }) => <i className="sw" style={{ background: `var(--${c})` }} />;
const Bar = ({ parts, total }: { parts: [number, string][]; total: number }) => (
  <div className="bar">{parts.map(([n, c], i) => <span key={i} style={{ width: `${total ? (100 * n) / total : 0}%`, background: `var(--${c})` }} />)}</div>
);
const Hand = ({ d }: { d: string }) => <span className="hand">checked by hand {d}</span>;

export function QsPicture({ p, daily }: { p: Pic; daily?: DailyOutreachLine | null }) {
  const { g2, path, noshow, hand } = p;
  const g2Ready = g2.ready + hand.maybe.hadReady;
  const g2NotNow = g2.offeredBefore + g2.stop + g2.client + g2.pastClient + g2.noUs + (hand.maybe.had - hand.maybe.hadReady);
  const g2Total = g2Ready + g2.running + g2NotNow;
  const reading = p.progress.read < p.progress.total;
  const ns = (k: "demo" | "disc") => noshow[k];
  return (
    <div className="qsp">
      <style>{CSS}</style>
      {daily && <DailyLine d={daily} />}
      <div className="sheet">
        {/* PANEL 1 */}
        <div className="p">
          <div className="h">Who we can invite</div>
          <div className="date">live · {fmt(p.checkedAt)}</div>
          <div className="grp">
            <div className="gt"><span className="big" style={{ color: "var(--teal)" }}>{hand.g1.total}</span><b>Group 1 · past clients</b><Hand d={hand.date} /></div>
            <Dots parts={[[hand.g1.ready, "t"], [hand.g1.notNow, ""]]} />
            <div className="key"><span><Sw c="teal" /><em>{hand.g1.ready}</em> ready</span><span><Sw c="grey" /><em>{hand.g1.notNow}</em> not now (client, stop, offered before)</span></div>
          </div>
          <div className="grp">
            <div className="gt"><span className="big" style={{ color: "var(--mag)" }}>{g2Total}</span><b>Group 2 · had a demo, didn&apos;t sign</b></div>
            <Dots parts={[[g2Ready, "m"], [g2.running, "n"], [g2NotNow, ""]]} />
            <div className="key"><span><Sw c="mag" /><em>{g2Ready}</em> ready</span><span><Sw c="navy" /><em>{g2.running}</em> in an offer now</span><span><Sw c="grey" /><em>{g2NotNow}</em> not now</span></div>
          </div>
          <div className="foot">1 dot = 1 person · Group 2: +{hand.maybe.had} found in the maybe pile (checked by hand {hand.date}){g2.byHand ? ` · ${g2.byHand} set aside by hand ${hand.date}` : ""}{g2.unread ? ` · ${g2.unread} not read yet` : ""}</div>
        </div>

        {/* PANEL 2 */}
        <div className="p">
          <div className="h">The path</div>
          <div className="leg"><span className="pill pg1">Group 1</span><span className="pill pg2">Group 2</span><span>= people at that step today</span></div>
          <div className="path">
            <Node icon={<path d="M4 5h16v11H9l-5 4z" />} label="Text 1 · waiting" n={path.wait1} />
            <Arrow />
            <Node icon={<><path d="M4 5h16v11H9l-5 4z" /><path d="M9 10h6" /></>} label="Text 2 · waiting" n={path.wait2} />
            <Arrow />
            <Node icon={<><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>} label="Last text · no answer" n={path.last} />
            <Arrow />
            <Node icon={<path d="M20 5H4v11h11l5 4z" />} label="She answered" n={path.answered} />
            <div className="branch">
              <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
                <span className="ya">yes ↓</span>
                <div className="tick"><svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10" /></svg></div>
                <div style={{ fontWeight: 800, color: "var(--teal)", textAlign: "center" }}>Quick Start Call booked</div>
                <div style={{ fontSize: 12, color: "var(--mut)", textAlign: "center" }}><b style={{ color: "var(--txt)" }}>{path.bookedAll}</b> booked so far<br />from the 3 offers running</div>
              </div>
              <div style={{ flex: 1.3, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
                <span className="na">no answer / went quiet ↓</span>
                <div className="box yes"><small>RUNS TODAY</small>AI checks in on quiet ones<span style={{ float: "right", background: "#fff3", borderRadius: 6, padding: "0 6px" }}>{path.aiCheckIns} of {path.quiet}</span></div>
                <div className="box no"><small>NOT BUILT YET</small>Long follow-up<span style={{ float: "right" }}>{path.last} now · +{path.wait1 + path.wait2} soon</span></div>
              </div>
            </div>
          </div>
          <div className="foot" style={{ textAlign: "center", marginTop: 12 }}>Group 1 has not started. Group 2&apos;s numbers come from the 3 offers running today. {path.no} {path.no === 1 ? "person" : "people"} said no.{path.unread ? ` ${path.unread} not read yet.` : ""}</div>
        </div>

        {/* PANEL 3 */}
        <div className="p">
          <div className="h">Not Quick Start</div>
          <div className="rb">
            <div className="t"><span className="big" style={{ color: "var(--navy)" }}>{hand.maybe.total}</span><b>Maybe had a demo</b><Hand d={hand.date} /></div>
            <div className="to">checked one by one</div>
            <Bar total={hand.maybe.total} parts={[[hand.maybe.had, "teal"], [hand.maybe.missed, "mag"], [hand.maybe.cantTell, "grey"]]} />
            <div className="rk">
              <span><Sw c="teal" /><em>{hand.maybe.had}</em> had it → added to Group 2</span>
              <span><Sw c="mag" /><em>{hand.maybe.missed}</em> missed it</span>
              <span style={{ width: "100%", color: "#c0262d", fontWeight: 700 }}>↳ the {hand.maybe.missed} who missed it: in no follow-up today (stage never moved)</span>
              <span><Sw c="grey" /><em>{hand.maybe.cantTell}</em> can&apos;t tell <span className="nc">(Zoom not checked)</span></span>
            </div>
          </div>
          <NsBox title="Missed demo" to="demo reschedule follow-up · on, sending" s={ns("demo")} rest="stop or client" notBuilt />
          <NsBox title="Missed discovery call" to="discovery reschedule follow-up · on, sending" s={ns("disc")} rest="stop, client or test" />
          <div className="foot">&quot;Never in it&quot;: {ns("demo").neverOld + ns("disc").neverOld} of the {ns("demo").never + ns("disc").never} joined before 03/2024. Why: not checked yet.</div>
        </div>
      </div>
      {reading && <div className="foot" style={{ marginTop: 4 }}>Still reading people for the first time: {p.progress.read} of {p.progress.total} done. Numbers fill in over the next runs (every 30 min).</div>}
    </div>
  );
}

function Node({ icon, label, n }: { icon: React.ReactNode; label: string; n: number }) {
  return (
    <div className="node">
      <div className="ic"><svg viewBox="0 0 24 24">{icon}</svg></div>
      <div className="lbl">{label}</div>
      <div className="cnt"><span className="pill pg1">0</span><span className="pill pg2">{n}</span></div>
    </div>
  );
}
const Arrow = () => <><div className="vline" /><div className="arrowdown" /></>;

function NsBox({ title, to, s, rest, notBuilt }: { title: string; to: string; s: Pic["noshow"]["demo"]; rest: string; notBuilt?: boolean }) {
  return (
    <div className="rb">
      <div className="t"><span className="big" style={{ color: "var(--navy)" }}>{s.total}</span><b>{title}</b></div>
      <div className="to">→ {to}</div>
      <Bar total={s.total} parts={[[s.inNow, "teal"], [s.ended, "navy"], [s.never, "mag"], [s.stopOrClient, "grey"]]} />
      <div className="rk">
        <span><Sw c="teal" /><em>{s.inNow}</em> in it now</span>
        <span><Sw c="navy" /><em>{s.ended}</em> finished it</span>
        <span><Sw c="mag" /><em>{s.never}</em> never in it</span>
        <span><Sw c="grey" /><em>{s.stopOrClient}</em> {rest}</span>
        {s.unread ? <span className="nc">{s.unread} not read yet</span> : null}
      </div>
      {notBuilt && <div style={{ marginTop: 6, fontSize: 12 }}><span className="dash">NOT BUILT YET</span> long follow-up after it ends</div>}
    </div>
  );
}

/* One line: daily artist outreach (owner 12/23/2026, 120 a day Mon–Fri from 01/04). */
function DailyLine({ d }: { d: DailyOutreachLine }) {
  const md = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
  const started = d.today >= d.start;
  const parts = [d.byGroup.round1 ? `${d.byGroup.round1} round 1` : "", d.byGroup.g2 ? `${d.byGroup.g2} demo didn't sign` : "", d.byGroup.demo ? `${d.byGroup.demo} missed demo` : "", d.byGroup.disc ? `${d.byGroup.disc} missed call` : ""].filter(Boolean);
  return (
    <div style={{ background: "#fff", border: "1px solid #e3e8ee", borderRadius: 12, padding: "8px 14px", marginBottom: 8, fontSize: 13 }}>
      <b>Daily artist outreach</b>{" · "}
      {d.paused ? <span style={{ color: "#b45309", fontWeight: 700 }}>paused</span>
        : !started ? <>starts Mon {md(d.start)} · {d.perDay} a day, Mon–Fri</>
        : <>today <b>{d.todayAdded}</b> added · <b>{d.total}</b> since {md(d.start)}{parts.length ? ` (${parts.join(" · ")})` : ""}</>}
      {d.lastRun && <span style={{ color: "#7a8597", fontSize: 11.5 }}>{" · "}last check {fmt(d.lastRun)}</span>}
    </div>
  );
}
