import { AGENTS, AGENTS_CHECKED, type Agent } from "@/lib/closebot-agents";

/* Sales tab: which CloseBot agents we have right now (owner 12/23/2026, INBOX #107).
   Short: one line per agent; a click shows what it does, who is sent to it, last real chat. */
const DOT: Record<Agent["use"], [string, string]> = { on: ["#16a34a", "in use"], waiting: ["#d97706", "on, no real chat yet"], off: ["#9aa8b8", "not used"], protected: ["#7c3aed", "Yeni's own"] };

function Row({ a }: { a: Agent }) {
  const [c, t] = DOT[a.use];
  return (
    <details className="border-b border-[#eef2f7] last:border-0">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 text-[12px] text-[#1f3559]">
        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: c }} title={t} />
        <span className={a.use === "off" ? "text-[#8a99ab]" : "font-medium"}>{a.name}</span>
        <span className="ml-auto shrink-0 text-[10px] text-[#8a99ab]">{t}</span>
      </summary>
      <div className="mb-1.5 ml-3.5 space-y-0.5 text-[11px] text-[#46607f]">
        <div><b>Does:</b> {a.does}</div>
        <div><b>Who goes to it:</b> {a.who}</div>
        <div><b>Last real chat:</b> {a.last}</div>
      </div>
    </details>
  );
}

export function AiAgents() {
  const inUse = AGENTS.filter((a) => a.use === "on" || a.use === "waiting").length;
  const part = (g: Agent["group"], title: string) => (
    <div>
      <div className="mt-1 text-[10px] font-bold uppercase tracking-wide text-[#8a99ab]">{title}</div>
      {AGENTS.filter((a) => a.group === g).map((a) => <Row key={a.name} a={a} />)}
    </div>
  );
  return (
    <details className="group rounded-lg border border-[#e4ebf2] bg-white px-3 py-1.5">
      <summary className="cursor-pointer list-none text-[12px] font-semibold text-[#34568a]">
        <span className="inline-block transition-transform group-open:rotate-90">▸</span> 🤖 AI agents · {inUse} of {AGENTS.length} on <span className="font-normal text-[#8a99ab]">· checked {AGENTS_CHECKED}</span>
      </summary>
      <div className="mt-1">
        {part("b2b", "B2B · artists (sales board)")}
        {part("b2c", "B2C · studio leads")}
        <div className="mt-1 text-[10px] text-[#8a99ab]">Click a name to see what it does. Names as they are in CloseBot.</div>
      </div>
    </details>
  );
}
