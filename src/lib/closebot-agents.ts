/* Sales tab "AI agents" list (owner 12/23/2026, INBOX #107: "which CloseBot agents I have
   right now"). View only. Names read live from CloseBot on 12/23/2026 (13 agents, the 2
   folders "B2B – artists" and "B2C – studio leads", Yeni's own agent at home). Last real
   chats from Chloe's check 12/23 (team report #103); demo merge by Front Desk 12/23 (#108).
   Update this list when an agent is added, renamed or merged. */

export type Agent = {
  name: string; // exactly as in CloseBot
  group: "b2b" | "b2c";
  use: "on" | "waiting" | "off" | "protected";
  does: string; // one plain line
  who: string; // which board stages / who is sent to it
  last: string; // last real chat (not a test), or why none
};

export const AGENTS_CHECKED = "12/23/2026";

export const AGENTS: Agent[] = [
  { name: "Follow-up reply → discovery call", group: "b2b", use: "waiting", does: "Answers artists who reply to our follow-up texts and books a discovery call.", who: "New Leads, Hot Leads, Short term follow-up, Call held no demo, Cancelled discovery call.", last: "On, no real reply yet (only tests)." },
  { name: "Discovery no-show → rebook", group: "b2b", use: "on", does: "Answers artists who missed their discovery call and books it again.", who: "Missed discovery call (people who entered since 12/17).", last: "12/22" },
  { name: "Demo no-show or cancelled → rebook", group: "b2b", use: "on", does: "Answers artists who missed or cancelled their demo and books it again with Diego.", who: "Missed demo, Cancelled demo (cancelled: people who entered since 12/23).", last: "12/14 · two demo agents became this one on 12/23" },
  { name: "PPA Closer", group: "b2b", use: "on", does: "Offers pay per appointment and books a Quick Start Call.", who: "Artists the team puts in the pay-per-appointment offer by hand (from Showed didn't sign, Didn't sign follow-up, No money now).", last: "12/22" },
  { name: "Quick Start no-show → rebook", group: "b2b", use: "waiting", does: "Books a missed Quick Start Call again.", who: "Quick Start no-show (on the client board).", last: "On since 12/22, no chat yet." },
  { name: "Instagram/Facebook → discovery call", group: "b2b", use: "on", does: "Answers Instagram and Facebook messages and books a discovery call.", who: "Instagram and Facebook messages to our page (not a board stage).", last: "12/12" },
  { name: "Discovery cancelled → rebook (not used)", group: "b2b", use: "off", does: "Was for artists who cancelled their discovery call.", who: "Nobody is sent to it now (Follow-up reply → discovery call answers them).", last: "12/16" },
  { name: "Demo cancelled → rebook (not used)", group: "b2b", use: "off", does: "Was for artists who cancelled their demo.", who: "Nobody since 12/23 (moved into Demo no-show or cancelled → rebook).", last: "12/14" },
  { name: "1️⃣ PMU Flow - Main AI", group: "b2c", use: "on", does: "Answers the studios' leads and books their appointment with a deposit.", who: "95 studios.", last: "12/23 (today)" },
  { name: "1️⃣ PMU Flow - \"Can't wait to slay 😍\" (Copy) (test account only)", group: "b2c", use: "off", does: "A test copy of the main AI.", who: "Only our Demo (V3) test account, no real studio.", last: "12/19 (test chats)" },
  { name: "2️⃣ PMU Flow - \"Can't wait to slay 😍\" (Not Share Price) (not used)", group: "b2c", use: "off", does: "Old version that does not say the price.", who: "0 studios.", last: "12/13" },
  { name: "1️⃣ PMU Flow - \"Thanks for the picute! 🤩״. (not used)", group: "b2c", use: "off", does: "Old version for photo replies.", who: "0 studios (moved to the main AI on 12/05).", last: "12/05" },
  { name: "Permanent Make Up By Yeni", group: "b2c", use: "protected", does: "Yeni's own studio AI. We never change it.", who: "Yeni's studio only.", last: "Not checked (we do not touch it)." },
];
