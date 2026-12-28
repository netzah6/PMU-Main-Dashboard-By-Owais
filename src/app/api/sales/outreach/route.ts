import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { SERIES } from "@/lib/stage-box";
import {
  buildAudience, findPeople, firstNameOf, ghlSend, isApproved, loadState, nameOf, render, saveState, stageOptions, unknownFills, wordsKey, LOC,
  type Run, type Step,
  finalSend,
} from "@/lib/sales-outreach";
import { getAppLocationToken } from "@/lib/ghl-app";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Sales tab "Send texts" (owner 297 + 298). Admins only. Nothing is sent until an
// admin approved the exact words AND pressed Start with the number confirmed.
const MAX_STEPS = 6, MAX_LEN = 320;

function cleanSteps(raw: unknown): Step[] | string {
  if (!Array.isArray(raw) || !raw.length) return "Add at least one text.";
  if (raw.length > MAX_STEPS) return `At most ${MAX_STEPS} texts.`;
  const out: Step[] = [];
  for (const [i, s] of raw.entries()) {
    const text = String((s as Step)?.text ?? "").trim();
    const afterDays = i === 0 ? 0 : Math.round(Number((s as Step)?.afterDays));
    if (!text) return `Text ${i + 1} is empty.`;
    if (text.length > MAX_LEN) return `Text ${i + 1} is too long (${text.length} letters, max ${MAX_LEN}).`;
    if (i > 0 && !(afterDays >= 1 && afterDays <= 30)) return `Text ${i + 1}: days after must be 1 to 30.`;
    const bad = unknownFills(text); if (bad.length) return `Text ${i + 1}: we can't fill ${bad.join(", ")}. Use {first name} or {month}.`;
    out.push({ afterDays, text });
  }
  return out;
}

export async function GET() {
  const auth = await getAuth();
  if (!auth || auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  try {
    const svc = createServiceClient();
    const [state, stages] = await Promise.all([loadState(svc), stageOptions()]);
    const series = Object.values(SERIES).map((s) => ({ key: s.key, name: s.name, steps: s.messages.map((m, i) => ({ afterDays: i === 0 ? 0 : 3, text: m.text })) }));
    return NextResponse.json({ state: { draft: state.draft, approvedNow: isApproved(state.draft), runs: state.runs }, stages, series });
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 }); }
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth || auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const who = auth.email ?? auth.userId;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const svc = createServiceClient();
  try {
    const st = await loadState(svc);
    const pick = {
      stageIds: ((b.stageIds as string[] | undefined) ?? st.draft.stageIds).slice(0, 30).map(String),
      contactIds: ((b.contactIds as string[] | undefined) ?? st.draft.contactIds).slice(0, 200).map(String),
      names: (b.names as Record<string, string> | undefined) ?? st.draft.names,
    };
    switch (b.action) {
      case "find":
        return NextResponse.json({ people: await findPeople(String(b.q ?? "").slice(0, 60)) });
      case "preview": {
        const { contacts: _c, ...a } = await buildAudience(svc, pick); // eslint-disable-line @typescript-eslint/no-unused-vars
        st.draft = { ...st.draft, ...pick }; await saveState(svc, st);
        return NextResponse.json({ audience: a });
      }
      case "save": {
        const steps = cleanSteps(b.steps); if (typeof steps === "string") return NextResponse.json({ error: steps }, { status: 400 });
        const keep = st.draft.approved && st.draft.approved.key === wordsKey(steps) ? st.draft.approved : null; // any word change = approve again
        st.draft = { ...pick, steps, from: String(b.from ?? st.draft.from ?? ""), approved: keep, savedAt: new Date().toISOString() };
        await saveState(svc, st);
        return NextResponse.json({ ok: true, approvedNow: isApproved(st.draft) });
      }
      case "approve": {
        const steps = cleanSteps(st.draft.steps); if (typeof steps === "string") return NextResponse.json({ error: steps }, { status: 400 });
        st.draft.approved = { by: who, at: new Date().toISOString(), key: wordsKey(steps) };
        await saveState(svc, st);
        return NextResponse.json({ ok: true, approvedNow: true });
      }
      case "start": {
        if (!isApproved(st.draft)) return NextResponse.json({ error: "Approve the words first." }, { status: 400 });
        if (st.runs.some((r) => r.status === "sending")) return NextResponse.json({ error: "Texts are already going out. Stop that first." }, { status: 400 });
        const aud = await buildAudience(svc, { stageIds: st.draft.stageIds, contactIds: st.draft.contactIds });
        const list = finalSend(aud, b.skipBusy !== false); // "leave them out" is ON unless he unticks it
        if (!list.length) return NextResponse.json({ error: "Nobody to send to." }, { status: 400 });
        if (Number(b.expect) !== list.length) return NextResponse.json({ recount: list.length, error: `The number changed: now ${list.length}. Please confirm again.` }, { status: 409 });
        const run: Run = {
          id: `r${Date.now()}`, startedAt: new Date().toISOString(), startedBy: who, steps: st.draft.steps, status: "sending",
          people: list.map((p) => { const c = aud.contacts.get(p.id)!; return { id: p.id, name: nameOf(c), first: firstNameOf(c), tz: c.timezone, sent: 0 }; }),
        };
        const fresh = await loadState(svc);
        fresh.runs = [run, ...fresh.runs].slice(0, 20);
        fresh.draft.approved = null; // next group needs its own approval
        await saveState(svc, fresh);
        return NextResponse.json({ ok: true, run: { id: run.id, people: run.people.length } });
      }
      case "stop": {
        const r = st.runs.find((x) => x.id === b.runId && x.status === "sending");
        if (!r) return NextResponse.json({ error: "Not sending." }, { status: 400 });
        r.status = "stopped"; r.stoppedAt = new Date().toISOString(); r.stoppedBy = who;
        await saveState(svc, st);
        return NextResponse.json({ ok: true });
      }
      case "test": {
        // a test text goes ONLY to a contact named "Test Ignore" (team rule)
        const { token } = await getAppLocationToken(LOC, true);
        if (!token) return NextResponse.json({ error: "no GHL token" }, { status: 500 });
        const r = await fetch(`https://services.leadconnectorhq.com/contacts/${String(b.contactId ?? "")}`, { headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28" }, cache: "no-store" });
        const c = r.ok ? ((await r.json()) as { contact?: { firstName?: string; lastName?: string; id: string } }).contact : null;
        if (!c || !/test ignore/i.test(`${c.firstName ?? ""} ${c.lastName ?? ""}`)) return NextResponse.json({ error: "Tests go only to a contact named Test Ignore." }, { status: 400 });
        const i = Math.max(0, Math.min(st.draft.steps.length - 1, Number(b.step) || 0));
        const step = st.draft.steps[i]; if (!step) return NextResponse.json({ error: "Save the texts first." }, { status: 400 });
        const s = await ghlSend(token, c.id, render(step.text, "Test", Date.now()));
        return NextResponse.json(s.ok ? { ok: true } : { error: s.error }, { status: s.ok ? 200 : 502 });
      }
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 }); }
}
