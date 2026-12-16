/* Old-lead offer texts: pure rules. Nothing leaves this machine.
   Run: npx tsx --test src/lib/old-lead-offer.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { smsSegments } from "./pick-sms";
import { STUDIOS, areaWords, wrongService, bookedTrace, handledByHand, handledExchange, fromOurFunnel, junkName, optOutReason, optedOut, ourLabels, recentContact, repliedSince, sendWindowOpen, text1, text2, text2Due } from "./old-lead-offer";

const ET = "America/New_York";
test("approved words (plan 12/15, owner yes 12/16)", () => {
  assert.equal(text1({ first: "Maria", sender: "Casandra", studio: "Sabby Beauty Brows", offer: "$200 OFF", area: "eyebrows" }),
    "Hi Maria, it's Casandra from Sabby Beauty Brows! I have a few openings in the next 2 weeks, and I can still give you our $200 off on your eyebrows. Reply YES in the next 48 hours and I'll save one for you.");
  assert.equal(text2({ first: "Maria", offer: "$150 OFF" }),
    "Hi Maria, just a reminder: I can still save you a spot with our $150 off until tomorrow. Want it? Just reply YES.");
});
test("only the 5 approved studios", () => {
  assert.deepEqual(Object.values(STUDIOS).map((s) => s.studio).sort(),
    ["Be Browed ATL", "Belisima Brows Orlando", "Naples Beauty", "Permanent Perfection PMU", "Sabby Beauty Brows"]);
  assert.ok(!("dYwyxDQHMeVYzdEkste0" in STUDIOS) && !("bfrgIDvy4mFHwaQ2TOOq" in STUDIOS) && !("IA1ZnIL1ednAz0Q9BII3" in STUDIOS)); // Alluring, Yeni, Sidney (out 12/16)
  assert.equal(STUDIOS.pYkhOKuPdDFCTUo4JcsV.sender, null); // Naples: name comes from settings after Max confirms
});
test("area words", () => {
  assert.equal(areaWords("Eyebrows"), "eyebrows");
  assert.equal(areaWords("Microblading"), "eyebrows");
  assert.equal(areaWords("Eyebrows, Lips"), "eyebrows and lips");
  assert.equal(areaWords(""), "permanent makeup");
  assert.equal(areaWords("Scalp"), "permanent makeup");
});
test("studio hours: Mon–Sat 10–6, no Sunday, no holiday", () => {
  assert.equal(sendWindowOpen(Date.parse("2026-12-16T15:00:00Z"), ET), true);   // Wed 10 AM
  assert.equal(sendWindowOpen(Date.parse("2026-12-16T14:59:00Z"), ET), false);  // 9:59
  assert.equal(sendWindowOpen(Date.parse("2026-12-16T23:00:00Z"), ET), false);  // 6 PM
  assert.equal(sendWindowOpen(Date.parse("2026-12-20T16:00:00Z"), ET), false);  // Sunday
  assert.equal(sendWindowOpen(Date.parse("2026-12-24T16:00:00Z"), ET), false);  // Christmas Eve
});
test("text 2 only the next studio day", () => {
  const t1 = Date.parse("2026-12-16T16:00:00Z"); // Wed 11 AM ET
  assert.equal(text2Due(t1, Date.parse("2026-12-16T22:00:00Z"), ET), "wait");
  assert.equal(text2Due(t1, Date.parse("2026-12-17T14:00:00Z"), ET), "wait");    // Thu 9 AM
  assert.equal(text2Due(t1, Date.parse("2026-12-17T16:00:00Z"), ET), "now");
  assert.equal(text2Due(t1, Date.parse("2026-12-17T23:30:00Z"), ET), "missed");  // Thu 6:30 PM
  assert.equal(text2Due(t1, Date.parse("2026-12-18T16:00:00Z"), ET), "missed");
  const sat = Date.parse("2026-12-19T16:00:00Z");
  assert.equal(text2Due(sat, Date.parse("2026-12-20T16:00:00Z"), ET), "missed"); // Sunday → no text 2
  const wed23 = Date.parse("2026-12-23T16:00:00Z");
  assert.equal(text2Due(wed23, Date.parse("2026-12-24T16:00:00Z"), ET), "missed"); // Christmas Eve
});

test("text 1 is 2 parts, text 2 is 1 part (plain letters)", () => {
  const t = text1({ first: "Maria", sender: "Casandra", studio: "Sabby Beauty Brows", offer: "$200 OFF", area: "eyebrows" });
  assert.deepEqual([smsSegments(t).unicode, smsSegments(t).segments], [false, 2]);
  assert.equal(smsSegments(text2({ first: "Maria", offer: "$200 OFF" })).segments, 1);
});

test("30-day quiet + replied checks do not depend on message order", () => {
  const now = Date.parse("2026-12-16T16:00:00Z"), D = 86400_000;
  const old = Array.from({ length: 150 }, (_, i) => ({ at: now - (40 + i) * D, dir: "outbound", type: "TYPE_SMS" }));
  const lastWeek = { at: now - 7 * D, dir: "outbound", type: "TYPE_SMS" };
  // a text last week hidden at the END of a long oldest-last list, or at the start
  assert.equal(recentContact([...old, lastWeek], now), true);
  assert.equal(recentContact([lastWeek, ...old], now), true);
  assert.equal(recentContact(old, now), false);
  assert.equal(recentContact([{ at: NaN, dir: "inbound", type: "TYPE_SMS" }], now), true); // unreadable date = not quiet
  const reply = { at: now - 2 * 3600_000, dir: "inbound", type: "TYPE_SMS" };
  assert.equal(repliedSince([...old, reply], now - D), true);
  assert.equal(repliedSince([reply, ...old], now - D), true);
  assert.equal(repliedSince(old, now - D), false);
});

test("both labels are added: offer rules + wake check", () => {
  assert.deepEqual(ourLabels({ label: "win back offer", wakeLabel: "win back" }), ["win back offer", "win back"]);
  assert.deepEqual(ourLabels({ label: "win back", wakeLabel: "win back" }), ["win back"]);
});

// Bella's 12/16 live read of Permanent Perfection "Declining" chats (45 "real no / stop"); names removed.
test("opt-out words: skip for good (Bella's real no / stop cases)", () => {
  const skip = [
    "Stop", "STOP", "stop.", "Please stop texting me. You have messaged me so many times and I'm no longer interested",
    "Unsubscribe", "Hi, thank you, but I've moved out of state, so feel free to remove me from your text list",
    "Wrong number", "wrong number", "No wrong #", "Sorry, wrong number.", "I'm sorry, you have the wrong number.",
    "No this is Dale wrong number", "This is not Claudia.", "Who are you trying to reach?", "I think a scam is using my number lol",
    "I'm sorry, I'm not interested", "No thank you", "No Thanks anyway", "No thank you.",
    "Thank you I'm good. I changed my mind.", "We're not gonna be able to do it. Thanks though.",
    "I already have an appointment with someone else today.", "Facebook, but i refuse a 25$ consultation over the phone",
    "too pushy, no thank you. I don't like getting bothered continuously", "Don't text me again", "no more texts please",
    "No", "Nope", "Who is this?", // unsure → skip
  ];
  for (const t of skip) assert.ok(optOutReason(t), `should skip: ${t}`);
});

test("opt-out words: NOT a skip (friendly, later, price)", () => {
  const keep = [
    "Yes", "How much?", "No I have not", "No previous work", "Can I see before and after images and pricing?",
    "Sorry not paying $349...too expensive for me", "Not in my price range. But thank you", "that's a little out of my price range",
    "I can't afford to have them done until the end of February", "Were you saying 12 o'clock would work if you move someone else's?",
    "These have been on me for 9 years and this is not budging", "Wednesday will be great.", "Maybe after the holidays",
    "I'll stop by Friday?",
  ];
  for (const t of keep) assert.equal(optOutReason(t), null, `should keep: ${t}`);
});

test("opt-out: only HER messages count, any of them, any order", () => {
  const D = 86_400_000;
  const ours = { at: 1, dir: "outbound", type: "TYPE_SMS", body: "Reply STOP to opt out" };
  const hers = (body: string, at: number) => ({ at, dir: "inbound", type: "TYPE_SMS", body });
  assert.equal(optedOut([ours]), null);
  assert.equal(optedOut([hers("How much?", 3 * D), ours]), null);
  assert.equal(optedOut([hers("Stop", D), hers("Hi again, how much?", 5 * D)])?.reason, "stop");
  assert.equal(optedOut([hers("Hi again, how much?", 5 * D), hers("Wrong number", D)])?.reason, "wrong number");
});

// 12/16 Bella hand-read 30 passing leads: 4 should not get the text. Each is a case below.
test("junk first names are skipped, real ones kept", () => {
  for (const n of ["Givbf", "Bccg", "Kp", "Tk", "Hmmm", "Asdf", "Q", "J0hn"]) assert.ok(junkName(n), `junk: ${n}`);
  for (const n of ["Tammy", "Deamarshea", "Kaeleigh", "Porscha", "O’Shea", "De'Nisha", "Kai’Yanni", "Lynn", "Gwyn", "José", "Angélica", "Mary-Jo", "Christy", "Ashley"]) assert.equal(junkName(n), null, `real: ${n}`);
});

test("moved / no longer / won't be able = skip (Adelaida, Rebeca)", () => {
  for (const t of ["I'm no longer in the area", "for now I will not be able to do the service", "I won't be able to come", "I can't do it right now",
    "I moved to Texas", "We relocated back home", "I live too far", "Not in the area anymore", "I'm out of state"]) assert.ok(optOutReason(t), `skip: ${t}`);
  for (const t of ["Is it in the Orlando area?", "Do u have Saturday appointments ?", "I'm able to come Friday"]) assert.equal(optOutReason(t), null, `keep: ${t}`);
});

test("booked before, seen in her chat even if GHL deleted it (Madeline)", () => {
  const m = (body: string, dir = "outbound") => ({ at: 1, dir, type: "TYPE_SMS", body });
  assert.ok(bookedTrace([m("Hi! This is a friendly reminder of your appointment on Sunday at 9:00 AM")]));
  assert.ok(bookedTrace([m("Good morning I have super strong back pain I have to cancel")]));
  assert.ok(bookedTrace([m("Perfect Carol, you're set for 8/25 at 2:00 PM.")]));
  assert.ok(bookedTrace([m("Hi Erica, your permanent makeup appointment is confirmed for Tuesday")]));
  assert.equal(bookedTrace([m("Would you like to book an appointment?"), m("Do u have Saturday appointments ?", "inbound")]), null);
});

test("lead source: only our survey funnel or booking page", () => {
  for (const s of ["CC - PMU Survey", "cc - pmu survey", "CC - PMU Survey (V3)", "One-Box Funnel"]) assert.ok(fromOurFunnel(s), s);
  for (const s of ["", "manual", "Import", "Instagram"]) assert.equal(fromOurFunnel(s), false, s);
});

// 12/16 Bella round 2: 3 of 30 should not get it, 1 borderline.
test("booked outside GHL or came in (Jewell, Connie)", () => {
  const m = (body: string, dir = "outbound") => ({ at: 1, dir, type: "TYPE_SMS", body });
  assert.ok(bookedTrace([m("Hi Jewell are you here for your brow appointment?")]));
  assert.ok(bookedTrace([m("At door", "inbound")]));
  assert.ok(bookedTrace([m("Hello, I'm heading your way. May be about 10 mins behind.", "inbound")]));
  assert.ok(bookedTrace([m("https://app.squarespacescheduling.com/abc/invoice/xyz/pay?source=link")]));
  assert.ok(bookedTrace([m("12 pm on Wednesday 23rd the address is 1 Main st")]));
  assert.equal(bookedTrace([m("Finish your booking here: https://book.pmu-care.com/studio/abc/confirm?via=sms"), m("Here's the $50 reservation link https://pay.fanbasis.com/x")]), null);
  assert.equal(bookedTrace([m("I'm here if you have questions about the price?", "outbound")]), null);
});

test("she will reach out, health (Millybell); can't afford stays IN (Max 12/16)", () => {
  for (const t of ["At a moment that I be able i be in touch with you.", "I'm in medical procedure for my spine.", "I'll let you know when I'm ready"]) assert.ok(optOutReason(t), `skip: ${t}`);
  for (const t of ["I just said I can't afford it.", "I can't afford it until February", "that's a little out of my budget right now but thank you"]) assert.equal(optOutReason(t), null, `keep: ${t}`);
});

test("handled by hand: a person typed a text, or a 1+ minute call (Max 12/16)", () => {
  const out = (source: string, app = "", body = "hi") => ({ at: 1, dir: "outbound", type: "TYPE_SMS", body, source, app });
  const call = (sec: number | null, dir = "outbound") => ({ at: 1, dir, type: "TYPE_CALL", body: "", source: "app", app: "", callSec: sec });
  assert.ok(handledByHand([out("app", "", "12 pm on Wednesday 23rd")]));
  assert.ok(handledByHand([out("mobile", "", "Thanks for your interest")]));
  assert.ok(handledByHand([call(75, "inbound")]));
  assert.equal(handledByHand([out("workflow"), out("app", "CloseBot"), out("api", "New PMU Dashboard Connector"), out("app", "New PMU Dashboard Connector")]), null);
  assert.equal(handledByHand([call(5), call(null), call(59, "inbound")]), null);
  assert.equal(handledByHand([{ at: 1, dir: "inbound", type: "TYPE_SMS", body: "hi", source: "app", app: "" }]), null);
});

test("Bella round 3 (Naples): not interest, Spanish no, too far", () => {
  for (const t of ["To far . I am in north Naples.", "Too far", "That's so far from me", "I live far away", "Not interest at this time. Sorry",
    "No estoy interesada ahora gracias", "Gracias , no estoy interesada en el momento", "No me interesa", "No gracias"]) assert.ok(optOutReason(t), `skip: ${t}`);
  for (const t of ["How far is it from Naples?", "It's not far from me", "Gracias", "Thanks so far!", "that is a little out of my budget"]) assert.equal(optOutReason(t), null, `keep: ${t}`);
});

test("Max 12/16: more English + Spanish no words (every studio)", () => {
  for (const t of ["No not now thank you", "Not now, thank you", "Not at this time", "no me interesa", "Ya no, gracias", "No estamos interesados",
    "Número equivocado", "numero equivocado", "Deja de escribirme por favor", "No me escriban más", "Está muy lejos", "Me mudé a Tampa", "No puedo, lo siento",
    "far from me", "It's far away"]) assert.ok(optOutReason(t), `skip: ${t}`);
  for (const t of ["Hola, cuánto cuesta?", "Sí, me interesa", "No puedo mañana, el viernes sí", "Gracias!", "Is it far from downtown?"]) assert.equal(optOutReason(t), null, `keep: ${t}`);
});

test("wrong service for the offer: removal, touch-up only (Bella 12/16, Gildete)", () => {
  assert.equal(wrongService("Tattoo Removal"), "removal");
  assert.equal(wrongService("Eyebrows, Tattoo Removal"), "removal");
  assert.equal(wrongService("Saline removal"), "removal");
  assert.equal(wrongService("Touch Up"), "touch-up / correction only");
  assert.equal(wrongService("Correction of old work"), "touch-up / correction only");
  for (const a of ["Eyebrows", "Microblading", "Lips", "Eyeliner", "Brow touch up", "", "Other"]) assert.equal(wrongService(a), null, a);
});

test("rule B: only a REAL exchange blocks (Max 12/16, off by default)", () => {
  const D = 86_400_000;
  const hand = (body: string, at = 10 * D) => ({ at, dir: "outbound", type: "TYPE_SMS", body, source: "app", app: "", user: "u1" });
  const her = (body: string, at: number) => ({ at, dir: "inbound", type: "TYPE_SMS", body, source: "", app: "", user: "" });
  const call = (sec: number) => ({ at: 5 * D, dir: "outbound", type: "TYPE_CALL", body: "", source: "app", app: "", user: "u1", callSec: sec });
  // does NOT block: one unanswered ping, a missed-call note, short calls, FB auto-reply, AI replies she answered
  assert.equal(handledExchange([hand("Hi are you still interested in getting your brows done?")]), null);
  assert.equal(handledExchange([call(8), hand("Hi I just tried to call you to do a quick phone consultation for your brows")]), null);
  assert.equal(handledExchange([{ ...hand("Hi, thanks for contacting us. We've received your message"), user: "" }, her("hi", 10 * D + 60_000)]), null);
  assert.equal(handledExchange([hand("Still interested?", 10 * D), her("yes!", 20 * D)]), null); // answered 10 days later = to the AI, not to her
  assert.equal(handledExchange([{ at: 10 * D, dir: "outbound", type: "TYPE_SMS", body: "When works?", source: "app", app: "CloseBot", user: "u1" }, her("Friday", 10 * D + 600_000)]), null);
  // blocks: a call of 1+ min, she answered the artist, a time / address / link / booking word (Jewell, Connie)
  assert.ok(handledExchange([call(75)]));
  assert.ok(handledExchange([hand("Hi are you still interested?"), her("Yes, how much?", 10 * D + 3_600_000)]));
  assert.ok(handledExchange([hand("12 pm on Wednesday 23rd the address is 1205 Hargett st")]));
  assert.ok(handledExchange([hand("1205 Hargett st Jacksonville Nc")]));
  assert.ok(handledExchange([hand("https://app.squarespacescheduling.com/x/invoice/y/pay")]));
  assert.ok(handledExchange([hand("Hi beautiful, your appointment is confirmed for Tuesday")]));
  assert.ok(handledExchange([hand("What day can you come in?")]));
});
