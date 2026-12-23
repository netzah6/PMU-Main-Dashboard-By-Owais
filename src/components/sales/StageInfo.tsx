"use client";
import { useEffect, useState } from "react";
import type { StageKey } from "@/lib/board-flow";
import { waitDays, type StageAi, type StageFlow } from "@/lib/board-stage-texts";

/* Sales board: click a stage → what its own follow-up sends, in order, and which AI answers a reply
   (owner 12/23/2026, INBOX #97). View only. The texts load only on the click. */


export function StageInfo({ stage, open: open0 = false }: { stage: StageKey; open?: boolean }) {
  const [d, setD] = useState<{ flows: StageFlow[]; ai: StageAi; read: string } | null>(null);
  const [open, setOpen] = useState(open0);
  useEffect(() => {
    let live = true;
    import("@/lib/board-stage-texts").then((m) => { if (live) setD({ flows: m.STAGE_TEXTS[stage], ai: m.STAGE_AI[stage], read: m.STAGE_TEXTS_READ }); });
    return () => { live = false; };
  }, [stage]);
  if (!d) return <div className="si mut">Loading what this stage sends…</div>;
  const all = d.flows.flatMap((f) => f.steps);
  const n = (k: string) => d.flows[0]?.alt ? Math.max(0, ...d.flows.map((f) => f.steps.filter((s) => s.k === k).length)) : all.filter((s) => s.k === k).length; // alt = she gets only one of them
  const sms = n("sms"), em = n("email"), vm = n("voicemail");
  const days = Math.max(0, ...d.flows.map((f) => waitDays(f.steps)));
  return (
    <div className="si">
      <div><b>If she replies:</b> {d.ai.ai ? <><b className="ai">{d.ai.ai}</b> answers · {d.ai.what}</> : <span>no AI answers</span>}{d.ai.note ? <span className="mut"> · {d.ai.note}</span> : null}</div>
      <div>
        <b>Automatic follow-up:</b>{" "}
        {!d.flows.length ? <span>nothing starts when she enters this stage.</span>
          : !sms && !em && !vm ? <span>no texts or emails · {d.flows[0].steps.map((s) => s.t).join(" ")}</span>
          : <>{all.some((s) => s.br) || d.flows[0]?.alt ? "up to " : ""}{[sms && `${sms} texts`, em && `${em} emails`, vm && `${vm} voicemail`].filter(Boolean).join(", ")}{days ? ` over ~${days} days` : ""}{all.some((s) => s.br) || d.flows[0]?.alt ? " (depends on her path)" : ""}{" "}
            <button className="link" onClick={() => setOpen(!open)}>{open ? "hide" : "show them in order"}</button></>}
      </div>
      {open && d.flows.map((f, i) => (
        <div key={i} className="flow">
          <div className="mut">Automation “{f.name}”{f.note ? ` · ${f.note}` : ""}</div>
          <ol>{f.steps.flatMap((s, j) => [...(s.br && s.br !== f.steps[j - 1]?.br ? [<li key={`b${j}`} className="br">{s.br}</li>] : []), s.k === "wait" ? <li key={j} className="wait">⏱ wait {s.t}</li>
            : s.k === "sms" ? <li key={j}><b>Text:</b> “{s.t}”</li>
            : s.k === "email" ? <li key={j}><details><summary><b>Email:</b> {s.s}</summary><div className="body">{s.t}</div></details></li>
            : <li key={j} className="mv">{s.k === "voicemail" ? "📞 " : "→ "}{s.t}</li>])}</ol>
        </div>
      ))}
      {open && <div className="mut">Read live from GHL on {d.read}. Words in [brackets] are filled in with her own details. View only.</div>}
    </div>
  );
}

export const STAGE_INFO_CSS = `
.bfl .si{background:#f7f9fb;border:1px solid #e3e8ee;border-radius:10px;padding:10px 12px;margin:0 0 10px;font-size:13px;line-height:1.5}
.bfl .si .ai{color:#1f8a80}
.bfl .si .link{background:none;border:0;color:#b8226b;font-weight:700;text-decoration:underline;cursor:pointer;padding:0;font-size:13px}
.bfl .si .flow{margin-top:8px}
.bfl .si ol{margin:4px 0 0;padding-left:20px}
.bfl .si li{margin:3px 0}
.bfl .si li.wait,.bfl .si li.mv{color:#6b7785;font-size:12px;list-style:none;margin-left:-20px}
.bfl .si details summary{cursor:pointer}
.bfl .si li.br{list-style:none;margin:8px 0 2px -20px;font-weight:800;color:#b8226b;font-size:12px}
.bfl .si .body{white-space:pre-wrap;color:#3a4552;font-size:12px;margin:4px 0 6px;padding:6px 8px;background:#fff;border-radius:6px}
`;
