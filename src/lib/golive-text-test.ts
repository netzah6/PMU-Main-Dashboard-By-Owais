import { getAppLocationToken } from "@/lib/ghl-app";
import { pushLeadToGhl } from "@/lib/ghl-push";
import { TEST_LEAD_PHONE } from "@/lib/setup-runbook";

/* Go-live "welcome text" check (owner, 12/04/2026). Daisi PMU went live on
   12/01 with an old "Funnel Survey" workflow that only started on the old
   GHL survey — the one-box tag trigger was never added, and four real
   leads got no text for days. The checklist box for that step was ticked
   by hand; nothing checked it. Our app token cannot read workflow
   triggers (401), so this checks the RESULT instead: a qualified test lead
   (our demo number, named "TEST Ignore") goes in exactly like a one-box
   sign-up, and the check passes once GHL shows any message sent to it.

   The tag is removed and added again so a re-test of the same contact
   still fires the "tag added" trigger (re-adding a tag that is already on
   fires nothing — leaks map, 11/22). Once passed, the result is kept for
   that sub-account; a new sub-account (returning client) tests again. */

export const TEXT_TEST_NAME = "TEST Ignore";
/** Minutes to wait for the first message before the check fails. */
export const TEXT_TEST_WAIT_MIN = 10;

export interface TextTest {
  locationId: string;
  contactId: string;
  startedAt: string;
  passedAt?: string;
}

export type TextTestState =
  | { state: "passed"; note: string; test: TextTest }
  | { state: "waiting"; note: string; test: TextTest }
  | { state: "failed"; note: string; test?: TextTest };

const TEST_ANSWERS: Record<string, string> = {
  area: "Eyebrows", had_pmu: "No", age: "36-42", commutable: "Yes",
  seriousness: "10 I Want This Treatment!", aftercare_kit: "Yes",
};

type Fetch = typeof fetch;

export async function startTextTest(locationId: string, surveyTag: string, f: Fetch = fetch): Promise<TextTestState> {
  const pushed = await pushLeadToGhl({
    locationId, fullName: TEXT_TEST_NAME, phone: TEST_LEAD_PHONE, email: "", answers: TEST_ANSWERS,
    isB2B: false, surveyTag, withTag: false, partial: false, disqualified: false,
  });
  if (!pushed.contactId) return { state: "failed", note: `could not create the test lead in GHL (${pushed.error ?? "no contact"})` };
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) return { state: "failed", note: `no GHL access (${tok.error ?? "token"})` };
  const url = `https://services.leadconnectorhq.com/contacts/${pushed.contactId}/tags`;
  const headers = { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" };
  /* Start clean: an earlier test on this demo contact may have left
     "booked", "ai off", "(v3)"… and the survey workflow's branches would
     stop on them (Demo, 12/05/2026). Only our own test contact is touched. */
  const cur = (await (await f(`https://services.leadconnectorhq.com/contacts/${pushed.contactId}`, { headers }).catch(() => null))?.json().catch(() => ({})) ?? {}) as { contact?: { tags?: string[] } };
  const old = Array.from(new Set([...(cur.contact?.tags ?? []), surveyTag]));
  await f(url, { method: "DELETE", headers, body: JSON.stringify({ tags: old }) }).catch(() => null);
  await new Promise((r) => setTimeout(r, 1500));
  const add = await f(url, { method: "POST", headers, body: JSON.stringify({ tags: [surveyTag] }) }).catch(() => null);
  if (!add || !add.ok) return { state: "failed", note: `could not tag the test lead "${surveyTag}" (${add?.status ?? "network"})` };
  const test: TextTest = { locationId, contactId: pushed.contactId, startedAt: new Date().toISOString() };
  return { state: "waiting", note: `test lead sent — waiting for the welcome text (up to ${TEXT_TEST_WAIT_MIN} min)`, test };
}

const SENT_TYPES = new Set(["TYPE_SMS", "TYPE_EMAIL", "TYPE_WHATSAPP", "TYPE_CALL"]);

/** Any message GHL sent to the test lead after the test started. */
export async function checkTextTest(test: TextTest, now = Date.now(), f: Fetch = fetch): Promise<TextTestState> {
  if (test.passedAt) return { state: "passed", note: `test lead got the welcome text (${test.passedAt.slice(0, 10)})`, test };
  const tok = await getAppLocationToken(test.locationId);
  if (!tok.token) return { state: "failed", note: `no GHL access (${tok.error ?? "token"})`, test };
  const H4 = { Authorization: `Bearer ${tok.token}`, Version: "2021-04-15", Accept: "application/json" };
  const H7 = { ...H4, Version: "2021-07-28" };
  const since = Date.parse(test.startedAt) - 5000;
  let sent = false;
  try {
    const conv = (await (await f(`https://services.leadconnectorhq.com/conversations/search?locationId=${test.locationId}&contactId=${test.contactId}`, { headers: H4 })).json()) as { conversations?: { id: string }[] };
    for (const c of conv.conversations ?? []) {
      const m = (await (await f(`https://services.leadconnectorhq.com/conversations/${c.id}/messages?limit=30`, { headers: H7 })).json()) as
        { messages?: { messages?: Msg[] } | Msg[] };
      const list = Array.isArray(m.messages) ? m.messages : m.messages?.messages ?? [];
      if (list.some((x) => x.direction === "outbound" && SENT_TYPES.has(String(x.messageType)) && Date.parse(String(x.dateAdded)) >= since)) { sent = true; break; }
    }
  } catch (e) {
    return { state: "failed", note: `could not read the test lead's messages (${String((e as Error).message ?? e).slice(0, 60)})`, test };
  }
  if (sent) {
    const done = { ...test, passedAt: new Date(now).toISOString() };
    return { state: "passed", note: "test lead got the welcome text", test: done };
  }
  const mins = (now - Date.parse(test.startedAt)) / 60000;
  if (mins < TEXT_TEST_WAIT_MIN) return { state: "waiting", note: `test lead sent ${Math.max(0, Math.floor(mins))} min ago — no text yet, check again in a few minutes`, test };
  /* Studios only text in the daytime: a test sent at night waits for the
     morning, so night is "waiting", never a failure. Unknown timezone →
     the western-most one, so night can only last longer, never end early. */
  let tz = "America/Los_Angeles";
  try {
    const loc = (await (await f(`https://services.leadconnectorhq.com/locations/${test.locationId}`, { headers: H7 })).json()) as { location?: { timezone?: string } };
    if (loc.location?.timezone) { new Intl.DateTimeFormat("en-US", { timeZone: loc.location.timezone }); tz = loc.location.timezone; }
  } catch { /* keep fallback */ }
  if (!isDaytime(test.startedAt, now, tz)) {
    return { state: "waiting", note: "test lead sent at night at the studio — texts go out in the morning; run checks again after 9 AM her time", test };
  }
  return {
    state: "failed",
    note: `no welcome text ${Math.floor(mins)} min after the test lead — in GHL, the "CC- Funnel Survey" workflow needs a Contact Tag trigger "onebox-survey" (tag added), then Publish`,
    test,
  };
}

/** True when the test had at least 10 daytime minutes (9 AM – 8 PM studio time) since it started. */
export function isDaytime(startedAt: string, now: number, tz: string): boolean {
  const hourAt = (t: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date(t)));
  let day = 0;
  for (let t = Date.parse(startedAt); t <= now; t += 60_000) {
    const h = hourAt(t);
    if (h >= 9 && h < 20) day++;
    if (day >= TEXT_TEST_WAIT_MIN) return true;
  }
  return false;
}

interface Msg { direction?: string; messageType?: string; dateAdded?: string }
