import Anthropic from "@anthropic-ai/sdk";
import { createServiceClient } from "@/lib/supabase/server";
import {
  clientPhotoBlocks, firstUnansweredIndex, formatThreadForPrompt, getRoster, getThread, getVoiceSamples, resolveVoiceUser,
  type PmuAccount, type ThreadMessage,
} from "@/lib/ghl-conversations";
import { getReplyKb } from "@/lib/reply-kb";
import { waitUntil } from "@vercel/functions";
import { callViolation, clientAskedForCall, stripCallInvites } from "@/lib/call-guard";
import { DEMO_BLAST_CLOSE, DEMO_BLAST_RATE, demoBlastRule, inDemoBlast } from "@/lib/demo-blast";
import { getWinbackForContact, PPS_MAX_INITIAL, PPS_RATE_LATER, PPS_RATE_NOW, rateHoldUntil, winbackContext, winbackInstructions, type WinbackContext } from "@/lib/winback";
import {
  getClientMemory, getLearnedExamples, matchSentReplies, recordDraft, refreshClientMemory, withoutSecrets,
  type ClientMemory, type LearnedExample,
} from "@/lib/reply-learning";

// Sensible, cost-effective default; override with ANTHROPIC_MODEL if desired.
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";

export type DraftInput = {
  thread: ThreadMessage[];
  contactName: string;
  agentName: string; // the team member the reply should sound like
  voiceSamples: string[]; // that person's real past replies
  instructions?: string; // background guidance the system adds (win-back context)
  note?: string; // the team member's own note for this reply — rule 0, checked after drafting
  standingNotes?: string; // team-wide notes considered on EVERY draft (from the Notes panel)
  nameByUserId?: Map<string, string>; // GHL user id → teammate name, to label who sent what
  inviteCall?: boolean; // the "📞 Invite to a strategy call" switch — OFF unless a person turned it on
  clientMemory?: string; // what we know about this client from earlier chats
  learned?: LearnedExample[]; // past drafts the team rewrote before sending
  revise?: boolean; // editing an earlier draft: keep all of it, length may grow
  /** 🔁 A win-back chat: the former client we texted first, the approved offer and where the flow stands. */
  winback?: WinbackContext;
  /** 🖤 A demo no-closer who got the Black Friday $65 pay-per-show text (11/17/2026). */
  demoBlast?: boolean;
};

// The invite carries the SENDER's own booking page (owner, 2026-10-01) —
// the steps of the GHL funnel "Strategy - Booking Page" in PMU Bookings On
// Demand (both answer 200). Someone without a page gets Nicolas's rather
// than a dead link; add a rep here when their page is added to that funnel.
const CALL_LINKS: Record<string, string> = {
  nicolas: "www.pmu-bookings.com/nicolas-strategy-call",
  stephanie: "www.pmu-bookings.com/stephanie-strategy-call-799294",
};
const ownCallLink = (agentName: string): string | undefined => CALL_LINKS[(agentName.split(" ")[0] || "").toLowerCase()];
const callInviteText = (agentName: string) => ownCallLink(agentName)
  ? `a strategy call with ${agentName.split(" ")[0]} here: ${ownCallLink(agentName)}`
  : `a strategy call with Nicolas here: ${CALL_LINKS.nicolas}`;

const EMOJI_RE = /\p{Extended_Pictographic}/gu;

/* The owner's complaint (2026-10-01): replies kept adding 😊 and call
   invites he never writes. A rule like "match their emoji habits" let the
   model fall back on its own habit, so the habit is now COUNTED from his
   real replies and stated as a hard rule. */
function emojiRule(agentName: string, samples: string[]): string {
  if (!samples.length) return "Do not use emojis.";
  const withEmoji = samples.filter((s) => (s.match(EMOJI_RE) ?? []).length > 0);
  const used = [...new Set(samples.flatMap((s) => s.match(EMOJI_RE) ?? []))];
  const share = withEmoji.length / samples.length;
  if (share < 0.3 || !used.length) {
    return `${agentName} used an emoji in only ${withEmoji.length} of ${samples.length} real replies — do NOT use emojis.`;
  }
  return `${agentName} used an emoji in ${withEmoji.length} of ${samples.length} real replies. Use at most ONE, and only one of these: ${used.slice(0, 8).join(" ")}. Never 😊 unless it is in that list.`;
}

const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/* COMPLETE MIRRORING (owner, 2026-10-12): the reply matches the CLIENT's
   latest message in every way — energy, formality, emojis, layout and
   sign-off. "Nicolas" at the bottom of a reply to a casual text was the
   complaint: a sign-off exists only when the client signed off. The
   client's own habits are measured from their NEW messages so the rule is
   stated as facts, not left to the model's own habit. */
/* The client's CURRENT message = everything she sent since our last reply
   (owner, 11/03/2026: Marie Winfield's 5-paragraph letter was measured
   together with 3-week-old texts, so her "Hello," greeting was missed). */
function clientBurst(thread: ThreadMessage[]): string {
  const msgs = [...thread].sort((a, b) => Date.parse(a.dateAdded ?? "") - Date.parse(b.dateAdded ?? ""));
  let lastOut = -1;
  msgs.forEach((m, i) => { if (m.direction === "outbound") lastOut = i; });
  const burst = msgs.slice(lastOut + 1).filter((m) => m.direction === "inbound").map((m) => (m.body ?? "").trim()).filter(Boolean);
  if (burst.length) return burst.join("\n");
  const inbound = msgs.filter((m) => m.direction === "inbound" && (m.body ?? "").trim());
  return (inbound[inbound.length - 1]?.body ?? "").trim();
}

/* A careful, letter-style message (several paragraphs, 60+ words): she took
   time to explain — a three-line text back reads as brushing her off. */
function letterShape(text: string): { words: number; paras: number } | null {
  const paras = text.split(/\n\s*\n|\n/).map((l) => l.trim()).filter(Boolean).length;
  const words = wordCount(text);
  return words >= 60 && paras >= 3 ? { words, paras } : null;
}

export function clientVibe(thread: ThreadMessage[], agentName: string): string {
  const latest = clientBurst(thread);
  if (!latest) return "No client message to mirror — write one short, plain, friendly line.";
  const emojis = [...new Set(latest.match(EMOJI_RE) ?? [])];
  const exclaim = (latest.match(/!/g) ?? []).length;
  const lines = latest.split("\n").map((l) => l.trim()).filter(Boolean);
  const greeting = /^(hi|hey|hello|dear|good (morning|afternoon|evening))\b/i.test(lines[0] ?? "");
  const last = lines[lines.length - 1] ?? "";
  const prev = lines[lines.length - 2] ?? "";
  const signOffWord = /^(thanks?|thank you|regards|best|cheers|sincerely|warmly|talk soon)[,!. ]*/i;
  // A sign-off is a SHORT closing line ("Thanks!", "Regards, Sara") — a long
  // closing sentence that happens to start "Thank you again…" is not one.
  const shortLine = (l: string) => wordCount(l) <= 6;
  const signedOff = (signOffWord.test(last) && shortLine(last)) || (signOffWord.test(prev) && shortLine(prev) && wordCount(last) <= 3) || (wordCount(last) <= 2 && /^[A-Z][a-z]+/.test(last) && lines.length >= 2);
  const warmClose = !signedOff && lines.length >= 3 && /\b(thank|thanks|appreciate|grateful|hope|hopeful|looking forward)\b/i.test(last);
  const letter = letterShape(latest);
  const formal = !emojis.length && (letter !== null
    || /\b(regards|sincerely|dear|kindly|please advise|appreciate your|genuinely|at this point|moving forward|regroup|I would love to)\b/i.test(latest)
    || /^(hello|dear)\b[^\n]*,\s*$/i.test(lines[0] ?? ""));
  const parts: string[] = [];
  parts.push(emojis.length
    ? `EMOJIS: the client used ${emojis.join(" ")} — match that energy with a similar amount of emojis (${emojis.join(" ")} or close in spirit). Not more than they did.`
    : "EMOJIS: the client used none — use none.");
  parts.push(exclaim >= 2 ? "ENERGY: excited (several '!') — be warm and upbeat, '!' is fine." : exclaim === 1 ? "ENERGY: friendly — at most one '!'." : "ENERGY: calm — no exclamation marks.");
  parts.push(formal ? "REGISTER: polite and composed — full sentences, no slang (no \"Totally\", \"Got it\"), no emojis. Warm, but written like a considered reply, not a quick text." : "REGISTER: casual, texty, like a peer.");
  parts.push(greeting ? `GREETING: they opened with a greeting line ("${lines[0].slice(0, 40)}") — open with a greeting line to them, with their first name (e.g. "Hi ${"{first name}"},").` : "GREETING: they opened without a greeting — do the same, start straight in.");
  parts.push(signedOff
    ? `SIGN-OFF: they closed with a sign-off ("${prev && signOffWord.test(prev) ? prev : last}"${signOffWord.test(prev) ? ` / "${last}"` : ""}) — close the same way: the same kind of closing word, then "${agentName.split(" ")[0]}" on its own line.`
    : warmClose
    ? `SIGN-OFF: they ended with a warm closing sentence but no name — end with one warm closing sentence of your own (thanks / looking forward), and NO name at the end. Never add "${agentName.split(" ")[0]}" on its own.`
    : `SIGN-OFF: they did NOT sign off — NO closing line and NO name at the end. Never add "${agentName.split(" ")[0]}" on its own.`);
  parts.push(letter
    ? `LAYOUT: a careful, letter-style message — ${letter.paras} paragraphs, about ${letter.words} words. Reply as a short letter: the greeting line, then one short paragraph for each of her points IN HER ORDER (thank her for what she thanked you for; acknowledge her reason in her own terms, e.g. results, client quality, spend; confirm her plan back with her exact details — dates, amounts like a daily budget, goals; then your warm close). Every point she raised gets a sentence back.`
    : lines.length >= 3 ? `LAYOUT: ${lines.length} short lines/paragraphs — answer in the same shape and order.` : lines.length === 2 ? "LAYOUT: two short parts — reply in two short parts." : "LAYOUT: one line — reply in one line.");
  return parts.join(" ");
}

/* Same idea for length (live test 2026-10-01: a client with five questions
   got a five-point numbered essay; Nicolas texts a line or two). The limit
   is measured from his real replies, not guessed. */
function lengthRule(agentName: string, samples: string[], clientText = ""): string {
  // A letter gets a proportionate answer (owner, 11/03/2026: Marie's five
  // paragraphs got three short lines back).
  const letter = letterShape(clientText);
  if (letter) return `the client wrote a careful ${letter.paras}-paragraph message (about ${letter.words} words). Answer in about ${Math.round(letter.words * 0.5)} words (never over ${Math.round(letter.words * 0.75)}), covering each of her points — this overrides ${agentName}'s usual short-text length. Still no filler, no lists, no new promises.`;
  if (samples.length < 5) return "Keep it to 1–2 short sentences, like a text message. No lists.";
  const w = samples.map(wordCount).sort((a, b) => a - b);
  const median = w[Math.floor(w.length / 2)];
  const cap = Math.max(w[Math.floor(w.length * 0.9)], 25);
  const lists = samples.some((t) => /(^|\n)\s*(\d+[.)]|[-•])\s/.test(t));
  return `${agentName}'s real replies are usually about ${median} words. Stay close to that and never go over ${cap} words — even when the client asked several things: then answer each in a few plain words, and say you'll follow up on anything that needs more.${lists ? "" : " No numbered or bulleted lists — he never uses them."}`;
}

/* 🔁 Win-back replies continue the agreed flow (owner, 2026-10-20): we texted
   her first and asked her brow price; her answer opens a sales conversation,
   so a bare "got it" is wrong. React → offer → one forward question. The
   normal SCOPE rule (never pitch) is replaced by this one for these chats;
   the call switch still decides whether the closing question is a call. */
const SETUP_CALL_QUESTION = "Want to jump on a quick call so we can set it up for you? What day works best this week?";

export function winbackRule(w: WinbackContext, callInvite: string | null): string {
  const first = w.name.split(" ")[0] || "she";
  // PPS needs a first session of $400 or less (owner, 2026-10-25). Over it:
  // explain the requirement, offer to move the difference onto the touch-up,
  // and ask if that works — every time, at every stage, until she agrees.
  // Built on her LOWEST first-session price ("$500 -$550" → $500).
  const low = w.lowPrice ?? w.price;
  const priceSaid = w.price && low && low !== w.price ? `$${low}–$${w.price}` : `$${w.price}`;
  const overCap = w.offer === "pps" && !!low && low > PPS_MAX_INITIAL;
  const touch = overCap ? (w.touchUp ?? 0) + (low! - PPS_MAX_INITIAL) : 0;
  const capSuggestion = overCap
    ? `$${PPS_MAX_INITIAL} for the initial treatment and $${w.touchUp ? touch : Math.max(200, touch)} for the touch-up`
    : "";
  const capRule = overCap
    ? ` PRICE REQUIREMENT — she charges ${priceSaid} for the initial treatment${w.touchUp ? ` and $${w.touchUp} for the touch-up` : ""}, and the pay-per-appointment program requires the initial treatment to be $${PPS_MAX_INITIAL} or less. Say this plainly and kindly as part of the program ("one requirement: the initial treatment has to be $${PPS_MAX_INITIAL} or less"), suggest she can charge more for the touch-up instead — use exactly these numbers: ${capSuggestion}${w.touchUp ? `, so she still makes the same per client as at $${low}` : ""} — and ask if that works for her. Never call her price too high; it's how the program is set up.`
    : "";
  // At $400 or less (owner, 2026-10-25): never mention a minimum — ask for
  // her LOWEST first-session price (new-client / promo); lower books more.
  const underCap = w.offer === "pps" && !!w.price && !overCap;
  const lowestQ = `"What's the lowest you'd go for the first session, like a new-client or promo price? We'll use that one in the ads — a lower first price gets a lot more people booking, and you make it up on the touch-up."`;
  const lowRule = underCap
    ? ` LOWEST PRICE — she charges about $${w.price}. Never mention any minimum or maximum price. If she hasn't already told us her lowest first-session price (a new-client or promo price), ask for it in these words or very close: ${lowestQ}`
    : "";
  /* Owner, 11/06/2026: never compare the $60 to her price
     as a percent ("about 16% of one appointment") — he never asked for it and
     it reads like a commission. Ad spend: many former clients don't remember
     theirs, so say what we recommend (about $20 a day). And once we know her
     price, the lowest-price talk waits for the call: the details message
     ends with the call question. */
  const pitch = w.offer === "pps"
    ? `Pay-per-appointment, in plain words: when a new client books she pays a $50 deposit, and that deposit goes to us; ${first === "she" ? "the artist" : first} pays $60 only when the client actually shows up for her first treatment; the client's second treatment costs ${first === "she" ? "the artist" : "her"} nothing extra; upsells are 100% hers; for the social media ads we recommend about $20 a day (never say her ad spend "stays as normal" — many former clients don't remember what they spent); nothing upfront and no monthly retainer — she only pays when she gets paid. Say "second treatment", never "touch-up" for this, and never mention referrals. Never express the $60 as a percent or a share of her price, and never do math on her price.${capRule}`
    : w.offer === "monthly"
    ? "The monthly program, upgraded since she left: AI that books clients for her 24/7, deposits collected for her, new funnels. NEVER write a monthly price — say you'll go over the numbers together."
    : "No program is approved for her yet: name NO program and NO price. Ask how many new brow clients a month would feel great right now.";
  const nextStep = callInvite
    ? `end with ONE short, natural invite to book ${callInvite} (no emoji arrows)`
    : w.offer === "pps" && !overCap
    ? 'end with this question, in these words or very close: "Want to jump on a quick call so we can set it up for you? What day works best this week?" Write BOTH sentences, in that order — together they are the one closing question, and "What day works best this week?" alone makes no sense. This quick setup call is allowed here even when the strategy-call switch is off (it is not a strategy call and has no link) — no link, and do NOT ask for her lowest price here (that is settled on the call)'
    : w.offer
    ? 'end with ONE short next-step question — "want me to get you set up?" or "want me to send you the details?" (never the same question she just answered) — no call, no meeting, no link'
    : 'end with that one question about how many new clients a month she\'d want — no call, no meeting, no link';
  // The old SCOPE rule said it overrode everything below it; this one must
  // too, or the knowledge base's other prices and the team notes win again.
  const precedence = "Every example message in this rule (\"shape it like this\") shows the facts and their order only — never copy one word for word; write it fresh in a professional, natural voice that mirrors the client's own tone, formality and length, and answer what she said before anything else. This rule beats rules 3, 4, 6 and 7, the knowledge base and the team's notes for this reply: the only prices allowed are the ones written here, never a price from the knowledge base; ignore any note about inviting to a strategy call unless this rule says to invite. Rules 8 and 9 (no repeats, this client's corrections) beat THIS rule.";
  if (w.stage === "declined") {
    return `5. WIN-BACK, DECLINED — ${first} is a former client we texted first and she has said no (or is out of the business). Thank her warmly in one or two lines, leave the door open, and stop. No offer, no price, no call, no link. ${precedence}`;
  }
  // Owner, 10/25/2026 (Julie Tran): she said "Sure?" to our day-3 teaser
  // without ever giving her price, and got the full $50 / $60 terms. Her
  // price decides the deal (the $400 rule, the lowest-price ask), so it
  // comes FIRST — the same question Nicolas asked Aleksandra on 10/24.
  if (w.offer === "pps" && !w.price && (w.stage === "wants_details" || w.stage === "offer_presented")) {
    return `5. WIN-BACK, ASK HER PRICE FIRST — ${first} is a former client interested in the pay-per-appointment program, but we don't know her brow prices yet, and the program depends on them. Do NOT give the $50 / $60 terms or any other numbers yet. Write a short, warm message (1–3 lines) that answers anything she asked in a few words and asks how much she charges for brows right now — the initial treatment and the touch-up. Shape it like this, in Nicolas's own words: "Awesome! Please tell me, how much do you charge for eyebrows right now? Initial treatment and touch up?" ${precedence}`;
  }
  if (w.stage === "thinking") {
    if (w.offer !== "pps") return `5. WIN-BACK, SHE'S THINKING IT OVER — ${first} said she needs time to think. Thank her warmly, say there's no rush and you're here for any questions, and stop. No new pitch, no price, no call, no link. ${precedence}`;
    const until = rateHoldUntil();
    return `5. WIN-BACK, SHE'S THINKING IT OVER — ${first} has the offer and said she'll think about it / get back to us. Never push, never repeat the $50 / $60 terms she already has. Write ONE warm message: "You're welcome" (if she thanked you), it's free to join and there's nothing to pay up front, a lot of PMU artists want to sign up for this program, and right now we're reaching out to previous clients first with a special rate of $${PPS_RATE_NOW} per client. The rate goes up to $${PPS_RATE_LATER}, and you can hold the $${PPS_RATE_NOW} rate for her until ${until} — use exactly that day and date, never another one. Close with: if she wants the special rate, let you know by then. Shape it like this, in Nicolas's own words: "You're welcome, because it's free to join and there is nothing to pay up front. A lot of PMU artists want to sign up for this program, and right now we're reaching out to previous clients first with a special rate of $${PPS_RATE_NOW} per client. It's going up to $${PPS_RATE_LATER} soon, but I can hold the $${PPS_RATE_NOW} rate for you until ${until}. If you want it, just let me know by then 😊" This rule beats rule 8 for the program's rate only. ${precedence}`;
  }
  /* Owner-approved "how it works" answer (10/26): start positive, end
     positive; every one of these points, every time the terms are asked
     about ("what is your fee for each appt?" counts — Linsey, 10/26). */
  const approvedScript = w.offer === "pps"
    ? ` Use ALL of these points, in this order — none may be dropped, even if she only asked about the fee: (1) a warm, positive first line; (2) nothing upfront and no monthly retainer; (3) we follow up with her leads and book them on her calendar; (4) the $50 deposit the new client pays when booking goes to us; (5) she pays $60 only after the client actually shows up for her first treatment — no show, she pays nothing; (6) the client's second treatment and all upsells are 100% hers; (7) for the social media ads we recommend about $20 a day; (8) no risk for her: she only pays after she gets paid; (9) the closing question. Write points 2–6 as a short checklist, one "✅" line each, with a blank line before and after the list. ${overCap ? `Right after the checklist and before the closing question, the price requirement: ${capRule}` : ""} The example below shows the FACTS and their ORDER only — do NOT copy it word for word. Write it fresh, in a professional and natural voice, in the same tone, formality and length as her last message, and answer whatever she said first (her timing, her question). Example: "Here's how it works${first === "she" ? "" : `, ${first}`} 👇\n\n✅ $0 upfront and no monthly retainer\n✅ We follow up with your leads and book them on your calendar\n✅ The new client pays a $50 deposit when she books. That goes to us\n✅ You pay $60 only after she shows up for her first treatment. No show = you pay nothing\n✅ Her second treatment and all upsells are 100% yours\n\nFor the social media ads, we recommend about $20 a day. So there is no risk for you: you only pay after you get paid 🙌\n\n${overCap ? "Want me to get you set up?" : "Want to jump on a quick call so we can set it up for you? What day works best this week?"}" Never write "that's it" after the fee, and never a percent. The closing line must be kept whole, both sentences.`
    : "";
  if (w.stage === "wants_details") {
    return `5. WIN-BACK, SHE WANTS THE DETAILS — ${first} is a former client we texted first; we mentioned the offer and she said yes / asked for more. Give her the details now, clearly, in plain words: ${pitch}${approvedScript} Then ${nextStep}. Do not ask again whether she wants the details or wants to try it — she just said so. Never promise results or a number of clients. ${precedence}`;
  }
  /* Owner, 11/05/2026 (Kelly Waldeck: "Is this the same Monthly fee? I'm
     still paying off the last contract"): she only had the teaser, asked a
     question, and got "no monthly fee… want me to get you set up?" with no
     numbers. Until our texts have shown the $50 + $60, any question of hers
     about the program is answered WITH the full approved terms. */
  if (w.stage === "offer_presented" && w.offer === "pps" && !w.termsShown) {
    return `5. WIN-BACK, SHE ASKED ABOUT THE PROGRAM AND HASN'T SEEN THE PRICE YET — ${first} is a former client we texted first. We mentioned the pay-per-appointment program but never told her the $50 + $60 terms, and she wrote back with a question or a worry. The first line answers exactly what she asked, plainly and kindly (asked if it is the same monthly fee → no, there is no monthly fee and no contract with this one; shared a money worry → one short, warm line that you understand). Then give her the full terms, every time: ${pitch}${approvedScript} The warm first line of that message IS your answer to her question — do not open with "love that you're open to it" unless she said yes. Then ${nextStep}. Never promise results or a number of clients. ${precedence}`;
  }
  if (w.stage === "offer_presented") {
    return `5. WIN-BACK, OFFER ON THE TABLE — ${first} is a former client we texted first and we have already described the offer. Answer exactly what she asked or objected to, using only these facts: ${pitch}${w.offer === "pps" ? ` If she asks about the fee, the price, the cost, or how it works, that IS the details question — answer with the full approved message:${approvedScript}` : ""} Then ${nextStep}. If she says she's not interested or fully booked on her own, thank her warmly and stop — never push. Never promise results or a number of clients. ${precedence}`;
  }
  // Owner, 2026-10-20: after her price, ONE message — react, ask whether more
  // clients would help, and mention the program in a line ("no monthly
  // retainer, you only pay after you get paid") — the $50 / $60 terms wait
  // for her yes (wants_details). Less back and forth.
  const teaser = w.offer === "pps" && overCap
    ? `then say we have a pay-per-appointment program now — no monthly retainer, she only pays after she gets paid, and we follow up with her clients, book them on her calendar and collect a deposit — then the price requirement:${capRule} Close with that question ("would that work for you?") instead of "want to try it?". Do NOT write the $50 / $60 terms yet. Shape it like this, in Nicolas's own words: "Nice, ${priceSaid}${w.touchUp ? ` + $${w.touchUp} for the touch-up` : ""} is solid 🙌 How's your calendar looking — would a few more new brow clients a month help? We have a pay-per-appointment program now: no monthly retainer, you only pay after you get paid, and we book your clients and collect a deposit. One requirement: the initial treatment has to be $${PPS_MAX_INITIAL} or less — you could do ${capSuggestion}. Would that work for you?"`
    : w.offer === "pps" && underCap
    ? `then say we have a pay-per-appointment program now — no monthly retainer, she only pays after she gets paid, and we follow up with her clients, book them on her calendar and collect a deposit — and close with the lowest-price question instead of "want to try it?":${lowRule} Never mention a minimum price. Do NOT write the $50 / $60 terms yet. Shape it like this, in Nicolas's own words: "Nice, $${w.price} is a great price 🙌 We have a pay-per-appointment program now: no monthly retainer, you only pay after you get paid, and we book your clients and collect a deposit. What's the lowest you'd go for the first session, like a new-client or promo price? We'd use that one in the ads — a lower first price gets a lot more people booking, and you make it up on the touch-up."`
    : w.offer === "pps"
    ? `then say we have a pay-per-appointment program now — no monthly retainer, she only pays after she gets paid — that we also follow up with her clients, book them on her calendar and collect a deposit, and close with "want to try it?". Do NOT write the $50 / $60 terms yet; they come when she says yes. Shape it like this, in ${first === "she" ? "the team's" : "Nicolas's"} own words: "Nice, that's a solid price 🙌 How's your calendar looking these days — would a few more new brow clients a month help? We have a pay-per-appointment program now: no monthly retainer, you only pay after you get paid. We also follow up with your clients, book them on your calendar and get a deposit. Want to try it?"`
    : w.offer === "monthly"
    ? `then say a lot changed since you worked together (AI that books clients for her 24/7, deposits collected for her) and close with "want me to show you how it works now?". NEVER write a monthly price.`
    : `and close with that one question — name NO program and NO price.`;
  const closeOpener = callInvite ? ` If the call switch is on, the closing question is instead ONE short, natural invite to book ${callInvite} (no emoji arrows).` : "";
  return `5. WIN-BACK, SHE ANSWERED OUR OPENER — ${first} is a former client we texted first ("what are you charging for brows these days?"). Her reply is the start of a sales conversation, NOT a question to close with "got it". Write ONE short message (3–5 lines, under ${overCap || underCap ? 95 : 75} words): (a) react to what she said in a few warm, specific words, using her number if she gave one; (b) ask how her calendar looks — would a few more new brow clients a month help; (c) ${teaser}${closeOpener} Never promise results or a number of clients. If instead she says she's busy and fully booked, be happy for her and leave the door open in one line; if she says no or not interested, thank her warmly and stop — never push; if she mentions money pressure, acknowledge it first${w.offer === "pps" ? ' — "you only pay after you get paid" is the answer to it, not a new ask' : " before anything else"}. ${precedence}`;
}

function buildSystemPrompt(input: DraftInput): string {
  const { agentName, voiceSamples } = input;
  const samplesBlock = voiceSamples.length
    ? voiceSamples.map((s, i) => `Example ${i + 1}: "${s}"`).join("\n")
    : "(No past replies found for this person — write short, plain, friendly texts.)";

  return [
    `You are a drafting assistant for "PMU Bookings On Demand", an agency that runs ads and booking systems for permanent-makeup (PMU) artists. You write the next text message that ${agentName} will send to one of the agency's artist clients.`,
    "",
    "RULES THAT MATTER MOST:",
    // Owner, 2026-10-23 (Vui Bybee): the note's points were dropped or
    // reworded and a "for next month" was invented. The note is the brief.
    // Owner, 12/06/2026 (Denise Size): with the call switch ON, rule 5 is
    // the CALL INVITE — the note must not beat it, or the invite is dropped.
    ...(input.note?.trim()
      ? [`0. THE TEAM'S NOTE IS THE BRIEF — ${agentName} wrote a note saying what this reply must say. Cover EVERY point in it, in its order, and keep ${agentName}'s own key phrases (e.g. "I totally understand", "we can't waive the service fee") instead of swapping them for your own. If the note says to affirm or repeat what the client said, reflect her actual points back to her. Add NO fact, date, time frame, amount or promise that is not in the note or the chat. This rule beats rules ${input.inviteCall && !input.demoBlast && !input.winback ? "6–7 (the call invite in rule 5 still closes the reply)" : "5–7"}: the reply may be longer than usual and may cover things the client didn't ask about, because the team asked for them.`]
      : []),
    "1. READ THE WHOLE RECENT EXCHANGE — clients often send several texts in a row, and what they mean is often in an earlier message from today or yesterday. Answer everything in the messages marked NEW, using the last 2 days for context. Never reply to only the very last line.",
    `2. VOICE — sound exactly like ${agentName} in the real replies below: same greeting style, length, punctuation and capitalization. Lines marked "Automated" are workflow texts, NOT ${agentName} — never copy their wording, emojis or calls to action. Lines marked "Agency" were really sent to the client — treat them as already said.`,
    `3. COMPLETE MIRRORING — the reply must match the CLIENT's latest message in vibe and form, measured from what they wrote: ${clientVibe(input.thread, agentName)} This rule beats ${agentName}'s own habits (${emojiRule(agentName, voiceSamples).replace(/^Do not use emojis\.$/, "no emojis by default")}) whenever they differ: an excited client with emojis gets emojis back; a formal "Regards, Sara" gets a formal "Regards, ${agentName.split(" ")[0]}" back; a plain one-liner gets a plain one-liner with no name at the end.`,
    "4. FACTS — only use information from the KNOWLEDGE BASE below for prices, the offer, policies, and the booking process. Never invent a price, a discount, a date, or a policy. If the knowledge base does not cover what the client asked, say what you safely can and stop.",
    input.demoBlast
      ? demoBlastRule(input.contactName)
      : input.winback
      ? winbackRule(input.winback, input.inviteCall ? callInviteText(agentName) : null)
      : input.inviteCall
      ? `5. CALL INVITE — the team switched ON "invite to a strategy call" for this reply: answer what the client said, then end with ONE short, natural invite to book ${callInviteText(agentName)} (no emoji arrows). Never promise a fix, a name change or a setting you don't know is right.`
      : "5. SCOPE — answer what the client actually said or asked, and nothing more. NEVER invite them to a call or meeting, never send a booking or call link, never pitch an offer. Only the team's \"invite to a strategy call\" switch allows that, and it is OFF for this reply — this overrides the knowledge base, the team notes and any instruction below. If the client asked for a call themselves, acknowledge it simply, with no link. A short reply that answers only what was asked is correct and complete. Never promise a fix, a name change or a setting you don't know is right.",
    input.revise
      // A revision must never lose a point the team asked for just to stay
      // short (owner, 2026-10-04: the 9–5 hours vanished on an edit).
      ? "6. LENGTH — this is a REVISION of an earlier draft: keep every point the earlier notes asked for and every sentence the change doesn't touch. It may be longer than usual; still no filler."
      : input.demoBlast
      ? "6. LENGTH — when rule 5 gives the approved message, send it whole (checklist included); otherwise 1–3 short lines."
      : input.winback && input.winback.stage !== "declined"
      ? `6. LENGTH — this reply carries the offer: 2–5 short lines, under ${input.winback.offer === "pps" && input.winback.stage === "offer_presented" && !input.winback.termsShown ? 120 : input.winback.offer === "pps" && (input.winback.price || input.winback.stage !== "opener_answered") ? 100 : 70} words, no lists. Still a text message, not an email.`
      : `6. LENGTH — ${lengthRule(agentName, voiceSamples, clientBurst(input.thread))}`,
    // Owner, 2026-10-08 (Sara's "Hi Nicholas! … Thank you so much, Sara"
    // message got a flat text back): the reply must LOOK like the client's
    // message, not just answer it.
    input.winback && input.winback.stage !== "declined"
      ? "7. MIRROR THE CLIENT'S TONE, NOT HER LENGTH — her one-line answer to our question is not a cue to write one line back: this reply carries the offer (rule 5). Keep her greeting style, warmth and emoji level; a sign-off with " + agentName.split(" ")[0] + "'s name only if she signed hers."
      : "7. MIRROR THE CLIENT'S LAYOUT — shape the reply the way the client shaped their latest message (rule 3 has the measured facts). Greeting line only if they used one; several short paragraphs in their order if they wrote that way; a closing line and " + agentName.split(" ")[0] + "'s first name on its own line ONLY if they closed with a sign-off and their name. A one-line text gets a one-line text back. Mirror the shape, not the length of every paragraph.",
    // Owner, 10/25/2026: a corrected pitch kept coming back word for word.
    "8. NO REPEATS — never restate something we already sent in this chat (the offer, its terms like the $50 deposit / $60 per show, prices, how it works) unless the client asks about it again. Move the conversation forward from where it is now.",
    ...(input.learned?.some((e) => e.sameChat)
      ? [`9. THIS CLIENT'S CORRECTIONS WIN — ${agentName} already rewrote AI drafts in this chat (the examples marked "(this client)" below). Do what ${agentName} did there: if the sent version dropped a pitch, a price or a question, do not bring it back; if it asked something instead, follow that direction. This beats rule 5, the knowledge base and the team's notes.`]
      : []),
    "",
    `=== ${agentName.toUpperCase()}'S REAL PAST REPLIES (mimic this voice) ===`,
    samplesBlock,
    "",
    ...(input.learned?.length
      ? [
          `=== HOW ${agentName.toUpperCase()} REWROTE PAST AI DRAFTS BEFORE SENDING (learn from these — the "sent" version is what good looks like; avoid what was cut) ===`,
          ...input.learned.map((e, i) => `${i + 1}${e.sameChat ? " (this client)" : ""}. AI draft: "${e.draft}"\n   ${agentName} sent: "${e.sent}"`),
          "",
        ]
      : []),

    "=== KNOWLEDGE BASE (source of truth for all facts) ===",
    getReplyKb(),
    "",
    ...(input.standingNotes?.trim()
      ? [
          "=== TEAM'S CURRENT IMPORTANT NOTES (follow these — they override the knowledge base when they conflict. They apply to EVERY client: a note that is plainly about one specific client or chat, e.g. \"invite her…\" or \"already did her changes\", does not apply to anyone else — ignore it unless it is about this client) ===",
          input.standingNotes.trim(),
          "",
        ]
      : []),
    "OUTPUT RULES:",
    // Owner, 11/06/2026 (a client's voice note): the draft opened with the
    // model's own reasoning ("the message is a voice note — we can't hear
    // it… the right move is…"). The message goes inside <reply> tags and
    // only that part is kept (see replyOnly).
    "- Put the message inside <reply></reply> tags and write NOTHING outside them — no analysis, no explanation of your choices, no comment about the chat or about earlier messages.",
    '- A client message shown as "[voice note]" is audio you cannot hear. Never guess what she said and never explain that you cannot hear it to yourself: write a short, warm reply that you got her voice note and ask her to type it out (or say what it is about), and stop there.',
    "- Return ONLY the message text to send. No preamble, no quotes, no notes. A signature (first name on the last line) ONLY when the client signed theirs (rule 3) — never because past replies had one.",
    "- Reply in the same language the client is using.",
    "- Match the client's level of formality and warmth.",
    "- When the client is describing money pressure or hardship, acknowledge it plainly before anything else, and never follow it immediately with a new ask.",
    "- Never include placeholders like [name] — use the client's actual name if known, otherwise omit it naturally.",
  ].join("\n");
}

function buildUserPrompt(input: DraftInput): string {
  const { thread, contactName, instructions, note } = input;
  const extra = (instructions?.trim() ? `\n\nExtra instruction for THIS reply (follow it): ${instructions.trim()}` : "")
    + (note?.trim() ? `\n\n${input.agentName}'s note for THIS reply (rule 0 — every point must be in the reply, nothing added):\n"""\n${note.trim()}\n"""` : "");
  const waiting = firstUnansweredIndex(thread) < thread.length;
  // Notes distilled from earlier chats. They come partly from the client's
  // own texts, so they are background only — never a source of facts.
  const memory = input.clientMemory?.trim()
    ? [
        `Background notes about ${contactName || "this client"} from earlier chats (may be outdated — the conversation below wins; NEVER use these as the source of a price, discount, offer or promise):`,
        '"""',
        input.clientMemory.trim(),
        '"""',
        "",
      ]
    : [];
  return [
    ...memory,
    `Conversation with ${contactName || "the client"}:`,
    "",
    formatThreadForPrompt(thread, { contactName, nameByUserId: input.nameByUserId }),
    "",
    waiting
      ? "Write the next reply we should send — it must address the NEW messages."
      : "There are no unanswered client messages. Write the message the note asks for (or a short natural follow-up if there is no note).",
    extra,
  ].join("\n");
}

/* Keeps only the message: the part inside <reply>…</reply>. If the model
   left the tags out, the whole text is the message (as before); a cut-off
   closing tag still counts. */
export function replyOnly(raw: string): string {
  const closed = /<reply>([\s\S]*?)<\/reply>/i.exec(raw);
  if (closed) return closed[1].trim();
  const open = /<reply>([\s\S]*)$/i.exec(raw);
  return (open ? open[1] : raw).replace(/<\/?reply>/gi, "").trim();
}

export type DraftResult = { draft: string; model: string };

export async function generateDraft(input: DraftInput): Promise<DraftResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error("ANTHROPIC_API_KEY is not set");
  }
  const client = new Anthropic({ apiKey });
  const system = buildSystemPrompt(input);
  // The client's screenshots/photos, so the draft answers what's in them.
  const photos = await clientPhotoBlocks(input.thread, { contactName: input.contactName });
  const ask = async (extra = "") => {
    const text = buildUserPrompt(input) + extra;
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 600,
      system,
      messages: [{ role: "user", content: photos.length ? [{ type: "text", text }, ...photos] : text }],
    });
    return replyOnly(msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join(""));
  };

  /* The switch is ON: the booking link must be in the text (owner,
     10/31/2026 — Angelica Kobasic's draft said "Tuesday works" and left
     the link out). Ask once more, then add the line ourselves. `context`
     is the extra text of the ask that made `text` (the note-check rewrite
     below), so the second try keeps it. */
  const link = ownCallLink(input.agentName) ?? CALL_LINKS.nicolas;
  const hasLink = (t: string) => t.toLowerCase().includes(link.toLowerCase().replace(/^www\./, ""));
  const withCallLink = async (text: string, context = ""): Promise<string> => {
    if (hasLink(text)) return text;
    const again = await ask(`${context}\n\nIMPORTANT: the team switched ON "invite to a strategy call" — the reply MUST end with a short invite that includes this exact link: ${link}`);
    return again && hasLink(again) ? again : `${text.trim()}\n\nYou can grab a time for our strategy call here: ${link}`;
  };

  let draft = await ask();
  if (input.inviteCall && draft) draft = await withCallLink(draft);
  /* Owner, 11/06/2026: the win-back "how it works" message (pay-per-
     appointment, price known and within the limit) ends with a quick setup
     call question. That is not a strategy-call invite, so the check below
     must not cut it (it did: the draft ended with a bare "What day works
     best this week?"). Links stay forbidden. */
  const wb = input.winback;
  const setupCallOk = !input.inviteCall && !!wb && wb.offer === "pps" && !!wb.price
    && (wb.lowPrice ?? wb.price) <= PPS_MAX_INITIAL
    && (wb.stage === "wants_details" || wb.stage === "offer_presented");
  /* Owner, 11/17/2026: the Black Friday $65 message ends with its own
     quick setup call question — keep it, no link. */
  const blastCallOk = !input.inviteCall && !!input.demoBlast;
  if (blastCallOk && draft) {
    if (/https?:\/\/|www\./i.test(draft)) draft = (await ask("\n\nIMPORTANT: do NOT include any link.")) || draft;
    if (new RegExp(`\\$${DEMO_BLAST_RATE}\\b`).test(draft) && !/quick call/i.test(draft)) {
      const body = draft.trim().replace(/\n*\s*What day works best this week\?\s*$/i, "").trim();
      draft = `${body}\n\n${DEMO_BLAST_CLOSE}`;
    }
  }
  if (setupCallOk && draft) {
    const hasLink = /https?:\/\/|www\./i.test(draft);
    if (hasLink) draft = (await ask("\n\nIMPORTANT: do NOT include any link.")) || draft;
    // Only the full "how it works" message (it carries the $60) must end
    // with the question — a short answer to something else is left alone.
    if (/\$60/.test(draft) && !/quick call/i.test(draft)) {
      const body = draft.trim().replace(/\n*\s*What day works best this week\?\s*$/i, "").trim();
      draft = `${body}\n\n${SETUP_CALL_QUESTION}`;
    }
  }
  if (!input.inviteCall && !setupCallOk && !blastCallOk) {
    // The switch is off: no call link ever; no invite unless the client
    // asked for a call themselves (then a plain acknowledgement is fine).
    const asked = clientAskedForCall(input.thread);
    if (callViolation(draft, asked)) {
      draft = await ask(asked
        ? "\n\nIMPORTANT: they asked for a call — you may acknowledge it, but do NOT include any booking or call link."
        : "\n\nIMPORTANT: do NOT invite them to a call or meeting and do NOT include a booking or call link — the call-invite switch is off.");
      if (callViolation(draft, asked)) draft = stripCallInvites(draft, asked) ?? "";
    }
  }
  if (draft && input.note?.trim()) {
    const gaps = await noteGaps(client, input.note.trim(), draft, input.inviteCall ? link : null).catch(() => null);
    if (gaps) {
      const rewrite = `\n\nYour earlier draft was:\n"""\n${draft}\n"""\nIt did not follow the note: ${gaps}\nRewrite it so every point of the note is there and nothing is added. Keep the rest.${input.inviteCall ? ` Keep the closing strategy-call invite with its link (${link}) — it is required, not an addition.` : ""}`;
      const fixed = await ask(rewrite);
      if (fixed && !(!input.inviteCall && callViolation(fixed, clientAskedForCall(input.thread)))) draft = fixed;
      // Owner, 12/06/2026 (Denise Size): the "nothing is added" rewrite cut
      // the invite the switch asked for — put it back the same way.
      if (input.inviteCall && draft) draft = await withCallLink(draft, rewrite);
    }
  }
  return { draft, model: MODEL };
}

/* Checks a draft against the team's note: lists the points it dropped or
   watered down and anything it made up. null = the draft follows the note.
   `callLink` = the call switch is ON: the closing invite with that link is
   required, so it is never reported as something the message added. */
async function noteGaps(client: Anthropic, note: string, draft: string, callLink: string | null = null): Promise<string | null> {
  const callOk = callLink
    ? ` The team ALSO switched ON a strategy-call invite for this message: ONE short closing invite to book a strategy call, with the link ${callLink}, is REQUIRED — it is NOT something the message adds, so never list it or its link as a problem and never ask to remove it.`
    : "";
  const msg = await client.messages.create({
    model: MODEL,
    max_tokens: 400,
    messages: [{
      role: "user",
      content: `A team member wrote this note for a text message to a client:\n"""\n${note}\n"""\n\nThe drafted message:\n"""\n${draft}\n"""\n\nList every point of the note the message drops, weakens or changes, and anything the message adds that the note did not say (a date, time frame, amount, promise). Lines in the note that are instructions about style (e.g. "affirm what she says") count as points too.${callOk} Reply with ONLY JSON: {"problems": ["..."]} — an empty list if the message follows the note.`,
    }],
  });
  const text = msg.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("");
  const problems = (JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { problems?: unknown }).problems;
  return Array.isArray(problems) && problems.length ? problems.map(String).join("; ") : null;
}

/* One entry point for every reply the dashboard writes — the AI tab's draft
   button, the AI chat's draft tool and the Agent cards — so they all read
   the same dated conversation, the same knowledge base and team notes, and
   the same person's real voice (the logged-in teammate, else Nicolas).
   Since 2026-10-01 it also learns: what we know about this client, and how
   the team rewrote past drafts before sending (see reply-learning.ts). */
export type VoiceInfo = { name: string; matched: boolean; samplesUsed: number; learnedFrom: number; knowsClient: boolean };

export async function draftReplyFor(opts: {
  acct: PmuAccount;
  conversationId: string;
  contactName: string;
  contactId?: string | null;
  voiceEmail?: string | null;
  instructions?: string;
  thread?: ThreadMessage[];
  inviteCall?: boolean;
  source?: "draft" | "agent" | "chat";
  revise?: boolean;
  // The agent's propose route already spends most of its 60 s on triage —
  // there a first-time client memory is built in the background instead.
  waitForMemory?: boolean;
}): Promise<DraftResult & { thread: ThreadMessage[]; voice: VoiceInfo }> {
  const svc = createServiceClient();
  const roster = await getRoster(opts.acct);
  const { user, isSelf } = resolveVoiceUser(roster, opts.voiceEmail);
  const agentName = user?.name || (opts.voiceEmail ? opts.voiceEmail.split("@")[0] : "our team");
  const nameByUserId = new Map(roster.map((u) => [u.id, u.name]));
  const [thread, voiceSamples, notesRow, memory] = await Promise.all([
    opts.thread ? Promise.resolve(opts.thread) : getThread(opts.acct, opts.conversationId, { labelMedia: true }),
    user ? getVoiceSamples(opts.acct, user.id) : Promise.resolve<string[]>([]),
    svc.from("reply_ai_notes").select("content").eq("id", 1).single(),
    getClientMemory(opts.conversationId).catch(() => null),
  ]);

  // Learning is best-effort: a failure here must never block a draft.
  const lastId = thread[thread.length - 1]?.id ?? null;
  const refresh = () => refreshClientMemory({
    conversationId: opts.conversationId, contactId: opts.contactId, contactName: opts.contactName,
    thread, previous: memory, nameByUserId,
  });
  const within = <T,>(p: Promise<T>, ms: number) =>
    Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]).catch(() => null);
  let known: ClientMemory | null = memory;
  if (!memory && thread.length && opts.waitForMemory !== false) {
    const first = refresh().catch(() => null);
    waitUntil(first); // finishes for next time even if this draft stops waiting
    known = await within(first, 15_000); // first time for this client — worth the wait
  } else if (!memory ? thread.length > 0 : !!lastId && memory.last_message_id !== lastId) {
    waitUntil(refresh().catch(() => null)); // new messages since — refresh for next time
  }
  await within(matchSentReplies(opts.conversationId, thread), 5_000); // pair the last draft with what was sent
  const learned = (await within(getLearnedExamples(user?.id ?? null, opts.conversationId), 5_000)) ?? { examples: [], pairs: 0 };

  // 🔁 Win-back people (any entry point — draft button, AI chat, Agent
  // cards): who she is, the ONE approved offer, and where the flow stands.
  // The flow rule only for someone we actually texted the opener to and who
  // is still a prospect — won/lost, current clients and opt-outs, and the
  // hundreds of sheet rows never texted, keep the normal no-pitch drafting
  // (with who-she-is context only).
  const wbRow = opts.contactId ? await getWinbackForContact(opts.contactId).catch(() => null) : null;
  const prospect = !!wbRow && !wbRow.outcome && !["current_client", "opted_out"].includes(wbRow.stopped_reason ?? "");
  const ctx = prospect ? winbackContext(wbRow!, thread) : null;
  const winback = ctx?.inFlow ? ctx : undefined;
  const instructions = wbRow ? winbackInstructions(wbRow) : undefined;
  const demoBlast = !winback && inDemoBlast(thread);

  const { draft, model } = await generateDraft({
    thread,
    contactName: opts.contactName,
    agentName,
    voiceSamples,
    instructions,
    note: opts.instructions?.trim() || undefined,
    winback,
    demoBlast,
    standingNotes: notesRow.data?.content ?? "",
    nameByUserId,
    inviteCall: !!opts.inviteCall,
    clientMemory: known?.facts ? withoutSecrets(known.facts) : undefined, // rows saved before the filter too
    revise: !!opts.revise,
    learned: learned.examples,
  });
  // Everything it wrote was a call invite (cut above) — say so, don't send nothing.
  if (!draft.trim()) throw new Error("The AI kept writing a call invite — try again");
  await within(recordDraft({
    conversationId: opts.conversationId, contactId: opts.contactId, contactName: opts.contactName,
    voiceUserId: user?.id ?? null, voiceName: agentName, source: opts.source ?? "draft", draft,
    inviteCall: !!opts.inviteCall, voiceIsSelf: isSelf, draftedBy: opts.voiceEmail ?? null,
  }), 3_000);
  return {
    draft, model, thread,
    voice: {
      name: agentName, matched: isSelf, samplesUsed: voiceSamples.length,
      learnedFrom: learned.examples.length, knowsClient: !!known?.facts && !/nothing notable/i.test(known.facts),
    },
  };
}
