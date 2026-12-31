import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { SERIES } from "@/lib/stage-box";
import {
  buildAudience, findPeople, firstNameOf, isApproved, nameOf, newRun, stageOptions, trackNow, unknownFills, wordsKey, LOC,
} from "@/lib/sales-outreach";
import { finalSend, summarize, MAX_DAYS, MAX_MIN, type Run, type Step } from "@/lib/sales-outreach-track";
import { dbStore } from "@/lib/sales-outreach-store";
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
    const afterMin = i === 0 ? 0 : Math.round(Number((s as Step)?.afterMin ?? 0));
    const afterDays = i === 0 || afterMin ? 0 : Math.round(Number((s as Step)?.afterDays));
    if (!text) return `Text ${i + 1} is empty.`;
    if (text.length > MAX_LEN) return `Text ${i + 1} is too long (${text.length} letters, max ${MAX_LEN}).`;
    if (i > 0 && !(afterMin >= 1 && afterMin <= MAX_MIN) && !(afterDays >= 1 && afterDays <= MAX_DAYS)) return `Text ${i + 1}: the wait must be 1 to ${MAX_MIN} minutes or 1 to ${MAX_DAYS} days.`;
    const bad = unknownFills(text); if (bad.length) return `Text ${i + 1}: we can't fill ${bad.join(", ")}. Use {first name} or {month}.`;
    out.push(afterMin ? { afterDays: 0, afterMin, text } : { afterDays, text });
  }
  return out;
}

/** The list shows numbers only; the people come when a send is opened. */
const row = (r: Run) => ({ id: r.id, test: r.test, startedAt: r.startedAt, status: r.status, texts: r.steps.length, sum: summarize(r) });

export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth || auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  try {
    const store = dbStore(createServiceClient());
    const id = req.nextUrl.searchParams.get("run");
    if (id) { const run = await store.run(id); return run ? NextResponse.json({ run }) : NextResponse.json({ error: "Not found" }, { status: 404 }); }
    const runs = (await store.runs("recent")).map(row);
    if (req.nextUrl.searchParams.get("runs") === "1") return NextResponse.json({ runs });
    const [draft, stages] = await Promise.all([store.draft(), stageOptions()]);
    const series = Object.values(SERIES).map((s) => ({ key: s.key, name: s.name, steps: s.messages.map((m, i) => ({ afterDays: i === 0 ? 0 : 3, text: m.text })) }));
    return NextResponse.json({ state: { draft, approvedNow: isApproved(draft), runs }, stages, series });
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 }); }
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth || auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const who = auth.email ?? auth.userId;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const svc = createServiceClient(), store = dbStore(svc);
  try {
    const st = { draft: await store.draft() };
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
        await store.saveDraft({ ...(await store.draft()), ...pick }); // read again: the count takes a minute, words may have been saved meanwhile
        return NextResponse.json({ audience: a });
      }
      case "save": {
        const steps = cleanSteps(b.steps); if (typeof steps === "string") return NextResponse.json({ error: steps }, { status: 400 });
        const keep = st.draft.approved && st.draft.approved.key === wordsKey(steps) ? st.draft.approved : null; // any word change = approve again
        st.draft = { ...pick, steps, from: String(b.from ?? st.draft.from ?? ""), approved: keep, savedAt: new Date().toISOString() };
        await store.saveDraft(st.draft);
        return NextResponse.json({ ok: true, approvedNow: isApproved(st.draft) });
      }
      case "approve": {
        const steps = cleanSteps(st.draft.steps); if (typeof steps === "string") return NextResponse.json({ error: steps }, { status: 400 });
        st.draft.approved = { by: who, at: new Date().toISOString(), key: wordsKey(steps) };
        await store.saveDraft(st.draft);
        return NextResponse.json({ ok: true, approvedNow: true });
      }
      case "start": {
        if (!isApproved(st.draft)) return NextResponse.json({ error: "Approve the words first." }, { status: 400 });
        const going = async () => (await store.runs("sending")).some((r) => r.status === "sending" && !r.test);
        if (await going()) return NextResponse.json({ error: "Texts are already going out. Stop that first." }, { status: 400 });
        const aud = await buildAudience(svc, { stageIds: st.draft.stageIds, contactIds: st.draft.contactIds });
        const list = finalSend(aud, b.skipBusy !== false); // "leave them out" is ON unless he unticks it
        if (!list.length) return NextResponse.json({ error: "Nobody to send to." }, { status: 400 });
        if (Number(b.expect) !== list.length) return NextResponse.json({ recount: list.length, error: `The number changed: now ${list.length}. Please confirm again.` }, { status: 409 });
        if (await going()) return NextResponse.json({ error: "Texts are already going out. Stop that first." }, { status: 400 }); // pressed twice
        const run = newRun(st.draft.steps, list.map((p) => { const c = aud.contacts.get(p.id)!; return { id: p.id, name: nameOf(c), first: firstNameOf(c), tz: c.timezone }; }), who);
        await store.saveDraft({ ...(await store.draft()), approved: null }); // next group needs its own approval
        await store.saveRun(run);
        return NextResponse.json({ ok: true, run: { id: run.id, people: run.people.length } });
      }
      case "stop": {
        const r = await store.run(String(b.runId ?? ""));
        if (!r || r.status !== "sending") return NextResponse.json({ error: "Not sending." }, { status: 400 });
        await store.stop(r.id, { at: new Date().toISOString(), by: who });
        return NextResponse.json({ ok: true });
      }
      case "track": {
        const t = await trackNow(svc, String(b.runId ?? ""));
        return t.run ? NextResponse.json(t) : NextResponse.json({ error: "Not found" }, { status: 404 });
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
        // the same road as a real send (saved, sent by the timer within a minute, tracked), for this one contact
        const run: Run = { ...newRun([{ afterDays: 0, text: step.text }], [{ id: c.id, name: nameOf(c), first: "Test" }], who), test: true };
        await store.saveRun(run);
        return NextResponse.json({ ok: true, run: { id: run.id } });
      }
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 }); }
}
