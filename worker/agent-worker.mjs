#!/usr/bin/env node
// PMU AI agent — browser worker for the Mac Mini.
//
// Every 30 s it asks the dashboard for the next APPROVED task, then has
// Claude Code do it in a real Chrome (Playwright MCP, its own signed-in
// profile) on the same GoHighLevel screens a teammate uses, screenshots the
// result, and reports back. The dashboard then texts the owner.
//
//   node agent-worker.mjs login   → opens the worker's Chrome to sign in to GHL + Gmail once (then Cmd+Q)
//   node agent-worker.mjs once    → do at most one task, then exit (testing)
//   node agent-worker.mjs         → run forever (launchd keeps it alive)
//
// Config: ~/.pmu-agent/.env  (DASHBOARD_URL, AGENT_WORKER_SECRET)

import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOME = join(homedir(), ".pmu-agent");
const PROFILE = join(HOME, "chrome-profile");
const RUNS = join(HOME, "runs");
const TASK_TIMEOUT_MS = 45 * 60_000; // the dashboard re-queues after 50 min (batched setup cards, 10/21/2026)
const POLL_MS = 30_000;
mkdirSync(RUNS, { recursive: true });

const env = {};
const envFile = join(HOME, ".env");
if (existsSync(envFile)) for (const l of readFileSync(envFile, "utf8").split("\n")) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}
const BASE = (env.DASHBOARD_URL || "https://pmu-main-dashboard-by-owais1.vercel.app").replace(/\/$/, "");
const SECRET = env.AGENT_WORKER_SECRET;
const CLAUDE = env.CLAUDE_BIN || "claude";
/* Long Claude sign-in (owner, 12/08/2026: "I need the Mac Mini to work 24/7").
   The normal `claude auth login` sign-in ran out on 11/10 and 12/08 and every
   task died in 2 seconds. `claude setup-token` gives a ~1-year token; put it
   in ~/.pmu-agent/.env as CLAUDE_CODE_OAUTH_TOKEN=... and every Claude run
   below uses it. No line in the file = the old behaviour (the stored login). */
const CLAUDE_ENV = env.CLAUDE_CODE_OAUTH_TOKEN ? { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN } : process.env;
const SIGNED_OUT_RE = /failed to authenticate|reached its time limit|not logged in|please run \/login|invalid api key|oauth token (has )?expired|authentication_error/i;
let claudeSignedOut = false; // set by a task that died on the sign-in; the loop then stops taking tasks until a tiny test run works again
/* Usage limit (owner rule 12/10/2026: "as soon as it happens, just switch to
   the Opus"). 12/18–12/20 every task died in seconds with "You're out of
   usage credits. Switch to another model…" and ~50 pool checks were lost.
   Now a run that hits the limit is run again at once on FALLBACK_MODEL; the
   Mini stays on it for 6 h, then tries the normal model again. Out of
   credits on the fallback too → stop taking tasks (like a sign-out), ping
   "no_credits" (Alerts box + one owner text), re-test every 10 min. */
const OUT_OF_CREDITS_RE = /out of usage credits|switch to another model|hit your [\w\s.-]{0,30}limit|usage limit reached/i;
const FALLBACK_MODEL = env.CLAUDE_FALLBACK_MODEL || "opus";
const OVERRIDE_HOURS = 6;
let modelOverride = env.CLAUDE_MODEL || null;
let overrideSince = 0;
let claudeNoCredits = false;
let lastCreditTest = 0;
const modelArgs = () => (modelOverride ? ["--model", modelOverride] : []);
function claudeWorks() {
  const r = spawnSync(CLAUDE, ["-p", "Reply with the single word ok", "--max-turns", "1", ...modelArgs()], { encoding: "utf8", timeout: 90_000, env: CLAUDE_ENV });
  const text = `${r.stdout}\n${r.stderr}`;
  return r.status === 0 && !SIGNED_OUT_RE.test(text) && !OUT_OF_CREDITS_RE.test(text);
}
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ── One Chrome profile, one cookie key (10/20/2026) ──────────────────────────
// GoHighLevel + Gmail sign-ins vanished "every few days". Root cause: Playwright
// launches Chrome with --use-mock-keychain (a fixed cookie-encryption key),
// while `agent-worker.mjs login` and any hand-opened Chrome encrypt with the
// real macOS Keychain key. On startup Chrome deletes every cookie it cannot
// decrypt, so each switch between the two wiped the whole jar (reproduced on a
// scratch profile: real→mock 1→0 cookies, mock→real 1→0, real→real 1→1). Now:
//  • the worker's Chrome keeps the default (real Keychain) key — see
//    PW_IGNORE_DEFAULT_ARGS — and the login command launches the very same
//    binary with the very same flags, so what a human signs in is what the
//    worker finds;
//  • a Chrome that someone left open on the profile no longer blocks every task
//    for hours: a fresh one (login in progress) makes the worker wait, an old
//    stray one is asked to quit (SIGTERM = Chrome's normal "session ended"
//    shutdown, never a kill);
//  • Chrome-level Google sign-in is switched off in the profile (web Gmail still
//    works), so Chrome's account reconcilor can never log the mailbox out.
const WORKER_VERSION = 17; // self-update refuses to downgrade below this
const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LOGIN_LOCK = join(HOME, "login.lock");
// --profile-directory=Default: without it Chrome may open the "Who's using
// Chrome?" profile picker instead of a window, and the task sits on that
// picker until the 45-min kill (Mac Mini, 10/26/2026: every task from 1 PM on).
const CHROME_ARGS = ["--lang=en-US", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--password-store=basic", "--profile-directory=Default"];
// Dropped from Playwright's defaults: --use-mock-keychain (the cookie-key
// mismatch above) and --enable-automation (Google blocks sign-in on browsers
// that advertise automation; the agent's own sign-in recovery needs it off).
const PW_IGNORE_DEFAULT_ARGS = ["--use-mock-keychain", "--enable-automation"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// pid of the Chrome that currently owns the profile (Chrome's SingletonLock is a
// symlink to "<host>-<pid>"), or 0 when the profile is free.
function chromePidOnProfile() {
  try {
    const pid = Number(readlinkSync(join(PROFILE, "SingletonLock")).split("-").pop());
    if (!pid) return 0;
    const cmd = spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout || "";
    return cmd.includes("Google Chrome") && cmd.includes(PROFILE) ? pid : 0;
  } catch { return 0; }
}
function processAgeMs(pid) {
  const et = (spawnSync("ps", ["-o", "etime=", "-p", String(pid)], { encoding: "utf8" }).stdout || "").trim(); // [[dd-]hh:]mm:ss
  if (!et) return 0;
  const [days, hms] = et.includes("-") ? et.split("-") : ["0", et];
  const parts = hms.split(":").map(Number); while (parts.length < 3) parts.unshift(0);
  return (((Number(days) * 24 + parts[0]) * 60 + parts[1]) * 60 + parts[2]) * 1000;
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
async function waitForExit(pid, ms) {
  const until = Date.now() + ms;
  while (alive(pid)) { if (Date.now() > until) return false; await sleep(500); }
  return true;
}
function loginInProgress() {
  try { return Date.now() - statSync(LOGIN_LOCK).mtimeMs < 2 * 60 * 60_000; } catch { return false; } // a lock older than 2 h is stale
}
// True when a task may start. Never claims a task while a human may be signing
// in; quits a forgotten Chrome instead of failing tasks for hours (10/17 lost a
// whole day to "Browser is already in use").
async function profileReady() {
  const pid = chromePidOnProfile();
  if (!pid) { hardenProfile(); return true; }
  if (loginInProgress() || processAgeMs(pid) < 10 * 60_000) {
    log(`waiting: Chrome pid ${pid} has the worker profile open (sign-in in progress?) — quit it with Cmd+Q when done`);
    return false;
  }
  log(`stray Chrome pid ${pid} holds the worker profile — asking it to quit`);
  try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
  if (!(await waitForExit(pid, 20_000))) { log(`Chrome pid ${pid} did not quit — tasks wait`); return false; }
  hardenProfile();
  return true;
}
// Only touched while no Chrome has the profile open. Turns Chrome-level Google
// sign-in off (signin.allowed_on_next_startup — Chrome copies it into
// signin.allowed on its next start), clears the "didn't shut down correctly"
// restore bubble, and keeps the profile folder private (cookies live in it).
function hardenProfile() {
  try { chmodSync(PROFILE, 0o700); } catch { /* fine */ }
  const prefFile = join(PROFILE, "Default", "Preferences");
  if (!existsSync(prefFile)) return;
  try {
    const p = JSON.parse(readFileSync(prefFile, "utf8"));
    const changes = [];
    p.signin ??= {};
    if (p.signin.allowed_on_next_startup !== false) { p.signin.allowed_on_next_startup = false; changes.push("Chrome sign-in off"); }
    p.profile ??= {};
    if (p.profile.exit_type && p.profile.exit_type !== "Normal") { changes.push(`exit_type ${p.profile.exit_type} → Normal`); p.profile.exit_type = "Normal"; }
    if (changes.length) { writeFileSync(prefFile + ".tmp", JSON.stringify(p)); renameSync(prefFile + ".tmp", prefFile); log("profile:", changes.join(", ")); }
  } catch (e) { log("profile hardening skipped —", e.message); }
  // Profile picker off at the Chrome level too (Local State), so a hand-opened
  // Chrome on the Mini can never switch it back on for the worker's launches.
  const stateFile = join(PROFILE, "Local State");
  if (!existsSync(stateFile)) return;
  try {
    const st = JSON.parse(readFileSync(stateFile, "utf8"));
    st.profile ??= {};
    if (st.profile.show_picker_on_startup !== false || st.profile.picker_availability_on_startup !== 1 || st.profile.last_used !== "Default") {
      st.profile.show_picker_on_startup = false; st.profile.picker_availability_on_startup = 1; st.profile.last_used = "Default";
      writeFileSync(stateFile + ".tmp", JSON.stringify(st)); renameSync(stateFile + ".tmp", stateFile); log("profile: picker off, Default profile");
    }
  } catch (e) { log("Local State hardening skipped —", e.message); }
}

// ── Self-healing (10/19/2026) ────────────────────────────────────────────────
// The worker sat alive-but-stuck for 16 h (no claim, no exit), so launchd's
// KeepAlive never kicked in. Rules now: every dashboard call has a hard
// timeout; a task that outlives its budget is SIGKILLed; and a watchdog
// exits the process when nothing has succeeded for a while — launchd then
// restarts it within seconds. While a task runs, a ping keeps the
// dashboard's "Mac Mini" pill green.
const API_TIMEOUT_MS = 30_000;
const IDLE_EXIT_MS = 15 * 60_000;   // no successful dashboard call for 15 min → restart
const TASK_HARD_MS = TASK_TIMEOUT_MS + 5 * 60_000; // task still alive 5 min past its budget → restart
let lastOk = Date.now();
let taskStartedAt = 0;

async function api(path, body) {
  const r = await fetch(`${BASE}/api/agent/worker/${path}`, {
    method: "POST", headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${j.error ?? ""}`);
  lastOk = Date.now();
  return j;
}

// ── Self-update (owner, 10/19/2026: "no manual work on the Mini") ───────────
// Once an hour, while idle, fetch the worker script from the dashboard repo's
// main branch; if it changed and parses, swap it in and exit — launchd
// restarts the new one within seconds. Nobody has to touch the Mini again.
const SELF_URL = env.WORKER_UPDATE_URL || "https://raw.githubusercontent.com/netzah6/PMU-Main-Dashboard-By-Owais/main/worker/agent-worker.mjs";
const SELF_PATH = fileURLToPath(import.meta.url);
let lastUpdateCheck = 0;
let warnedOldRemote = false;
async function selfUpdate() {
  if (Date.now() - lastUpdateCheck < 60 * 60_000) return;
  lastUpdateCheck = Date.now();
  try {
    const r = await fetch(SELF_URL, { signal: AbortSignal.timeout(20_000), headers: { "cache-control": "no-cache" } });
    if (!r.ok) return;
    const next = await r.text();
    const me = readFileSync(SELF_PATH, "utf8");
    if (next === me || next.length < 4000 || !next.includes("agent-worker") || !next.includes("selfUpdate")) return;
    const remoteVersion = Number((next.match(/WORKER_VERSION = (\d+)/) || [])[1] || 0);
    if (remoteVersion < WORKER_VERSION) {
      if (!warnedOldRemote) log(`self-update: repo copy is v${remoteVersion || "?"}, this Mini runs v${WORKER_VERSION} — keeping local until worker/agent-worker.mjs on main is updated`);
      warnedOldRemote = true; return;
    }
    const tmp = join(HOME, "agent-worker.next.mjs");
    writeFileSync(tmp, next);
    if (spawnSync(process.execPath, ["--check", tmp]).status !== 0) { log("self-update: new script failed syntax check — kept current"); return; }
    renameSync(tmp, SELF_PATH);
    log("self-update: new worker installed — restarting");
    setTimeout(() => process.exit(0), 200); // launchd KeepAlive restarts it
  } catch (e) { log("self-update: skipped —", e.message); }
}

function die(reason) {
  log(`watchdog: ${reason} — exiting so launchd restarts the worker`);
  setTimeout(() => process.exit(1), 200);
}
setInterval(() => {
  if (taskStartedAt && Date.now() - taskStartedAt > TASK_HARD_MS) die("task ran past its hard limit");
  if (!taskStartedAt && Date.now() - lastOk > IDLE_EXIT_MS) die("no successful dashboard call in 15 min");
}, 60_000).unref();
process.on("unhandledRejection", (e) => die(`unhandled rejection: ${e instanceof Error ? e.message : e}`));
process.on("uncaughtException", (e) => die(`uncaught exception: ${e instanceof Error ? e.message : e}`));

// The weekly CloseBot check (location "closebot") is not a GoHighLevel task:
// read-only, in CloseBot, and the page itself sends the data (10/24/2026).
function closebotPrompt(t) {
  return `You are the PMU Bookings On Demand agency's back-office assistant. The dashboard scheduled the READ-ONLY CloseBot check below. Do it with the browser tools, then report.

THE TASK — do these, in order:
${t.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}

RULES (never break these):
- Read only: never click Save, Publish, Connect, Disconnect, Delete, Uninstall or any switch in CloseBot, and never send any message.
- SIGN-IN RECOVERY (owner, 11/10/2026 — do this yourself, do not stop; same words as src/lib/closebot-signin.ts): if CloseBot shows its sign-in page, Chrome fills the email and password boxes from its saved password — click the email/password Sign In button (signing in is allowed). Never use "Sign in with Google" (it hangs) and never type or make up a password. If the email or password box is empty, status "needs_teammate", summary "Mac Mini: no saved CloseBot password". If CloseBot then asks for a code or still shows the sign-in page, status "needs_teammate", summary "Mac Mini is not signed in to CloseBot". After signing in, open the page you needed again and carry on.
- If you hit a CAPTCHA: stop, status "needs_teammate", summary "Mac Mini hit a CAPTCHA on CloseBot".

When finished, reply with ONLY this JSON (no other text):
{"status":"done" | "failed" | "needs_teammate","summary":"<the CLOSEBOT: line the function returned, or why not>","steps":["<short line per thing you did>"],"screenshots":[{"file":"after-1.png","name":"CloseBot Sources"}],"files":[]}`;
}

// "Later" leads check-back (location "closebot-later", owner yes 12/11/2026):
// the page itself checks each lead in CloseBot and books the owner-approved
// text; the agent only runs the function and reports its line.
function laterPrompt(t) {
  return `You are the PMU Bookings On Demand agency's back-office assistant. The dashboard sent the nightly "later leads" list below. The owner approved the check-back texts word for word. A fixed function does all the work in CloseBot; your job is only to run it and report.

THE TASK — do these, in order:
${t.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}

RULES (never break these):
- Run the function exactly as given, unchanged. Never click Save, Publish, Connect, Delete or any switch in CloseBot, never type or send any message yourself, never change the function's list or words.
- SIGN-IN RECOVERY (owner, 11/10/2026): if CloseBot shows its sign-in page, Chrome fills the email and password boxes from its saved password — click the email/password Sign In button. Never use "Sign in with Google" and never type or make up a password. If the boxes are empty or CloseBot asks for a code, status "needs_teammate", summary "Mac Mini is not signed in to CloseBot".
- If you hit a CAPTCHA: stop, status "needs_teammate", summary "Mac Mini hit a CAPTCHA on CloseBot".

When finished, reply with ONLY this JSON (no other text):
{"status":"done" | "failed" | "needs_teammate","summary":"<the LATER: line the function returned, or why not>","steps":["<short line per thing you did>"],"screenshots":[],"files":[]}`;
}

// Daily Instagram engagement (location "instagram", 10/30/2026): the agency's
// own account visits a few clients like a person would. The dashboard reads
// the "ig" object of the report.
function instagramPrompt(t) {
  let meta = {};
  try { meta = JSON.parse(t.notes?.match(/\{.*\}/s)?.[0] ?? "{}"); } catch { /* plain notes */ }
  return `You are the social media assistant of PMU Bookings On Demand. You are using Instagram in this Chrome, signed in as our agency account @pmubookings.ondemand. Today you visit a few of our CLIENTS (permanent-makeup artists) to engage with their content, like a real person scrolling the app would.

TODAY'S RUN — in order:
${t.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}

HOW TO ACT (Instagram must never think this is a bot — losing this account is the worst outcome):
- Go slowly. Between every action (open profile, open story, like, follow, open post, comment) wait a random 4–12 seconds (browser_wait_for with a time). Let stories and reels play a few seconds before doing anything.
- Visit each client by opening https://www.instagram.com/<username>/ . To watch stories, click their profile picture when it has a colored ring. To like a post, open the newest post or reel (first tile in the grid; skip a pinned post if there is a newer unpinned one) and click the heart ONCE — if the heart is already red, leave it.
- Follow: if the profile button says "Follow" or "Follow Back", click it once. If it says "Following" or "Requested", we already follow — never click it (that would unfollow).
- Note whether they follow us: the profile shows "Follows you" next to the name, or the button says "Follow Back".
- Comment ideas: read the post's caption and look at the photo. Write ONE short, warm, specific comment in the voice of a PMU marketing agency that is a fan of the artist — 4 to 14 words, at most one emoji, about THIS post (the brows, the healed result, the before/after, the client's glow…). Never mention our company, bookings, leads, ads or any sales pitch. Never write ANY name: no business name, no nickname (like "Vegas brows"), no person name, no city or place. The artist may read it as the wrong studio. Talk only about the work you see. Never use hashtags. Never repeat the same comment for two clients.
${meta.approveComments === false ? "- Comments: POST your comment on the newest post (type it in the comment box, press Enter once)." : "- Comments: do NOT post your own comment idea — only report it (it goes to the owner for approval). Post ONLY the exact comments the run above marks as APPROVED, exactly as written, on the post it names."}
- Never send a direct message, never reply to a story with text, never unfollow, never like more than one post per client, never touch comments that are already there, never change any setting.
- Private account you don't follow: just request to follow (if the plan says follow) and move on. Profile not found: note it and move on.
- FIND lines (looking up a former client's account): search, open at most 3 profiles, never follow / like / message them. Report each under "finds".

STOP RULES:
- If Instagram shows a login page: type nothing, stop, status "needs_teammate", summary "Mac Mini is not signed in to Instagram".
- If Instagram shows "Try Again Later", "Action Blocked", "We restrict certain activity", "suspicious activity", a CAPTCHA, a phone/email confirmation or ANY warning: stop immediately, do nothing more, status "needs_teammate", summary starting with "IG_BLOCKED:" and what it said, and set "blocked": true.

PROOF: take ONE screenshot after following/liking for the first client (after-1.png) and one of the home feed at the end (after-2.png).

When finished, reply with ONLY this JSON (no other text):
{"status":"done" | "failed" | "needs_teammate","summary":"<one plain sentence>","steps":["@username: followed · watched 3 stories · liked https://… · comment idea …"],"screenshots":[{"file":"after-1.png","name":"Instagram: <what it shows>"}],"files":[],"ig":{"blocked":false,"clients":[{"username":"<handle>","followed":true,"follows_us":true|false|null,"story_viewed":true,"story_liked":true,"liked_url":"https://www.instagram.com/p/…/ or null","posted":["<approved action ids you posted>"],"comment_posted":null,"draft":{"post_url":"https://www.instagram.com/p/…/","context":"<what the post shows, 10 words>","text":"<your comment idea>"},"last_post_days":3,"error":null}],"finds":[{"owner_name":"<exactly as in the FIND line>","handle":"<handle or null>","why":"<why it matches, or what you searched>"}]}}
("followed" = we follow them at the end of the visit, also when we already did. "comment_posted" = {"post_url","text"} only when you posted your own comment.)`;
}

// Studio Instagram pictures (location "instagram-feed", owner 12/27/2026):
// our picture reader is refused by some studios; the signed-in agency account
// READS their grid. Read only — the dashboard builds the page feed from the
// "ig" object of the report (lib/ig-mini-feed.ts).
function instagramFeedPrompt(t) {
  const READ_JS = `() => { const out=[]; for (const a of document.querySelectorAll('main a[href*="/p/"], main a[href*="/reel/"]')) { const img=a.querySelector('img'); if (!img) continue; out.push({url:a.getAttribute('href'), img:img.currentSrc||img.src, alt:(img.alt||'').slice(0,300)}); if (out.length>=24) break; } const pi=document.querySelector('header img[alt*="profile picture" i]'); const txt=document.body.innerText; const hd=document.querySelector('header'); const cnt=(k)=>{ const a=document.querySelector('header a[href$="/'+k+'/"]'); const sp=a&&a.querySelector('span[title]'); return sp ? sp.getAttribute('title') : null; }; return {profile_pic: pi ? (pi.currentSrc||pi.src) : null, header_text: hd ? hd.innerText.slice(0,800) : null, followers_title: cnt('followers'), following_title: cnt('following'), posts: out, private: /This account is private/i.test(txt), not_found: /isn.t available|page could not be found/i.test(txt), we_follow: /\\bFollowing\\b/.test(txt) ? true : /\\bFollow\\b/.test(txt) ? false : null}; }`;
  return `You are the social media assistant of PMU Bookings On Demand. You are using Instagram in this Chrome, signed in as our agency account @pmubookings.ondemand. Today you only LOOK at a few of our clients' Instagram profiles and copy what their picture grid shows. You change nothing.

TODAY'S RUN — in order:
${t.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}

READ (for each profile): after the grid shows, run browser_evaluate with exactly this function and keep its result for that username:
${READ_JS}

HOW TO ACT (Instagram must never think this is a bot — losing this account is the worst outcome):
- Go slowly: wait a random 4–12 seconds (browser_wait_for with a time) before and after each profile.
- READ ONLY. Never click Follow, Follow Back, Message, the heart, a story, a post or any button on these profiles. Never request to follow. Never type anything.
- A private account we don't follow shows no grid: just report it as private. Profile not found: report not_found.

STOP RULES:
- If Instagram shows a login page: type nothing, stop, status "needs_teammate", summary "Mac Mini is not signed in to Instagram".
- If Instagram shows "Try Again Later", "Action Blocked", "We restrict certain activity", "suspicious activity", a CAPTCHA, a phone/email confirmation or ANY warning: stop immediately, do nothing more, status "needs_teammate", summary starting with "IG_BLOCKED:" and what it said, and set "blocked": true.

PROOF: one screenshot of the first profile's grid (grid-1.png).

When finished, reply with ONLY this JSON (no other text):
{"status":"done" | "failed" | "needs_teammate","summary":"<one plain sentence>","steps":["@username: read 24 posts"],"screenshots":[{"file":"grid-1.png","name":"Instagram: <whose grid>"}],"files":[],"ig":{"blocked":false,"feeds":[{"username":"<handle>","profile_pic":"<link as read or null>","header_text":"<as read or null>","followers_title":"<as read or null>","following_title":"<as read or null>","private":false,"we_follow":true|false|null,"not_found":false,"error":null,"posts":[{"url":"/<handle>/p/<code>/","img":"<the picture link exactly as read>","alt":"<text>"}]}]}}`;
}

function promptFor(t) {
  if (t.location_id === "instagram-feed") return instagramFeedPrompt(t);
  if (t.location_id === "closebot") return closebotPrompt(t);
  if (t.location_id === "closebot-later") return laterPrompt(t);
  if (t.location_id === "instagram") return instagramPrompt(t);
  return `You are the PMU Bookings On Demand agency's back-office assistant. A manager APPROVED the task below. Do it in GoHighLevel using the browser tools, exactly like a careful teammate would, then report.

CLIENT: ${t.contact_name}${t.business_name ? ` (${t.business_name})` : ""}
SUB-ACCOUNT (location id): ${t.location_id}
Start here: https://app.gohighlevel.com/v2/location/${t.location_id}/dashboard

WHAT THE CLIENT ASKED / WHO ASKED:
"""
${t.client_message}
"""

THE APPROVED TASK — do these, in order:
${t.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}
${t.notes && !t.steps.includes(t.notes) ? `\nNotes: ${t.notes}\n` : ""}
RULES (never break these):
- Work ONLY inside sub-account ${t.location_id}. If the page shows a different account, switch to it or stop.${t.steps.some((s) => s.includes("app.closebot.com")) ? `\n- This task also works in app.closebot.com, for this one client only (the setup run's CloseBot step, owner 11/04/2026). Never change another client's source or the agent's prompt.` : ""}
- Do only what the task says. Never delete anything unless the task explicitly says to delete it.
- NEVER send any message, email, text, or review request to anyone — with ONE exception: a message to GoHighLevel's own support chat when THE APPROVED TASK above explicitly tells you to send it (CNAM removal). Never touch billing, payment methods, or the agency settings.
- If the task is to produce a document (an export, a list, a report), save it in the current folder as .xlsx or .csv (or .pdf) and list it under "files" in your final JSON — the team downloads it from the dashboard and sends it themselves.
- SIGN-IN RECOVERY (owner, 10/19/2026 — do this yourself, do not stop): if GoHighLevel shows its login page, sign in with the saved credentials (Chrome pre-fills them; if the email field is empty use the account this Chrome's Gmail is signed in as — never invent a password; if there is no saved password, status "needs_teammate", summary "Mac Mini: no saved GoHighLevel password"). If it then asks to "Verify Security Code", open a NEW tab at https://mail.google.com/mail/u/0/#search/in%3Aanywhere+%22security+code%22 (this Chrome is signed in to the agent's mailbox; the code email usually lands in SPAM, which in:anywhere covers), open the NEWEST email from GoHighLevel / LeadConnector / HighLevel (sent within the last few minutes), read the 6-digit code, go back to the GoHighLevel tab, enter it, tick "trust this device / remember" if offered, and continue the task. If no code email appears after reloading the search 3 times a minute apart, status "needs_teammate", summary "Mac Mini: GoHighLevel security code never arrived". Never type the code anywhere except the GoHighLevel verification box.
- If you hit a CAPTCHA: stop, change nothing, status "needs_teammate", summary "Mac Mini hit a CAPTCHA on GoHighLevel".
- ALREADY DONE = DONE (owner 10/21/2026): if what the task asks for is already true on the screen (a switch already in the wanted state, a value already set, a thing already created), change nothing, take the proof screenshot and report status "done" with "already …" in the summary. Never report needs_teammate for a goal that is already met.
- If the task is unclear, risky, or the screen doesn't match what you expect: change nothing, status "needs_teammate", and explain why in one sentence.
- Calendars: GoHighLevel sets availability per staff member (calendar → Availability → the staff member → Weekly hours / Custom schedule). After saving, reload the page and confirm the new values are really there.

PROOF (required):
- Before changing anything, take a screenshot of the relevant settings screen and save it with filename "before-1.png".
- After saving, reload the page, check the change stuck, and take screenshot(s) "after-1.png" (and "after-2.png" etc. if needed) clearly showing the result.

When finished, reply with ONLY this JSON (no other text):
{"status":"done" | "failed" | "needs_teammate","summary":"<one plain sentence: what you did or why not>","steps":["<short line per thing you did, with before → after values>"],"screenshots":[{"file":"before-1.png","name":"Before: <what it shows>"},{"file":"after-1.png","name":"After: <what it shows>"}],"files":[{"file":"<name>.xlsx","name":"<what it is>"}]}   ("files" only when the task produced a document; else [])`;
}

function runClaude(prompt, dir) {
  // Browser always in English (US): GHL screens came up in Spanish, which
  // cost the agent turns reading every screen (10/16/2026). Same CHROME_ARGS
  // 200 turns (was 120): a snapshot load on Clean New Account 79 ran out of
  // turns while waiting for GHL to apply it (10/21/2026). The 20-min timeout
  // below is still the hard stop.
  // as the login command, and the real-Keychain cookie key (see top of file).
  const pwFile = join(dir, "playwright.json");
  writeFileSync(pwFile, JSON.stringify({ browser: { launchOptions: { args: CHROME_ARGS, ignoreDefaultArgs: PW_IGNORE_DEFAULT_ARGS }, contextOptions: { locale: "en-US" } } }));
  const mcp = { mcpServers: { playwright: { command: "npx", args: ["-y", "@playwright/mcp@0.0.83", "--config", pwFile, "--browser", "chrome", "--user-data-dir", PROFILE, "--output-dir", dir, "--viewport-size", "1440x900"], env: { LANG: "en_US.UTF-8", LANGUAGE: "en_US" } } } };
  const mcpFile = join(dir, "mcp.json");
  writeFileSync(mcpFile, JSON.stringify(mcp));
  return new Promise((resolve) => {
    const child = spawn(CLAUDE, ["-p", prompt, "--mcp-config", mcpFile, "--strict-mcp-config", "--allowedTools", "mcp__playwright", "--output-format", "json", "--max-turns", "400", ...modelArgs()], { cwd: dir, stdio: ["ignore", "pipe", "pipe"], env: CLAUDE_ENV });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      // Claude + the Playwright MCP sometimes ignore SIGTERM; a minute later
      // force it, so "close" always fires and the task is reported.
      setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } }, 60_000).unref();
    }, TASK_TIMEOUT_MS);
    child.on("close", async (code) => {
      clearTimeout(timer); writeFileSync(join(dir, "claude-output.json"), out || err);
      await chromeGone(); // the MCP leaves Chrome to shut itself down; never start the next task on top of it
      resolve({ code, out, err });
    });
  });
}
// Wait (≤60 s) for the task's Chrome to leave the profile; nudge it with SIGTERM
// after 20 s. Chrome commits cookies every 30 s and on a normal quit, so a task
// that signed in minutes ago has long been saved by now.
async function chromeGone() {
  const pid = chromePidOnProfile();
  if (!pid) return;
  if (await waitForExit(pid, 20_000)) return;
  log(`Chrome pid ${pid} still open after the task — asking it to quit`);
  try { process.kill(pid, "SIGTERM"); } catch { /* gone */ }
  if (!(await waitForExit(pid, 40_000))) log(`Chrome pid ${pid} did not quit; the next poll will retry`);
}

// Errors that are Anthropic's side being busy, not the task failing.
const TRANSIENT_RE = /overloaded_error|overloaded|rate_limit_error|"type":"api_error"|\b529\b|internal server error|temporarily unavailable/i;

function resultText(out) {
  try { const j = JSON.parse(out); return String(j.result ?? ""); } catch { return out; }
}
// Why a run ended with no text: Claude's JSON says so (error_max_turns,
// error_during_execution …) — "exit 0" alone told us nothing (10/26/2026).
function runEnding(out) {
  try { const j = JSON.parse(out); return [j.subtype, j.is_error ? "is_error" : "", j.num_turns != null ? `${j.num_turns} turns` : ""].filter(Boolean).join(", "); } catch { return ""; }
}
// The report is the LAST balanced {...} with a "status" key in Claude's final
// text. (The old greedy first-{ … last-} match broke whenever the text held any
// other brace — 10/21/2026, a 12-minute funnel test lost its report that way.)
function parseReport(out) {
  const text = resultText(out).replace(/```(?:json)?/g, "");
  let best = null;
  for (let i = text.indexOf("{"); i >= 0; i = text.indexOf("{", i + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let k = i; k < text.length; k++) {
      const ch = text[k];
      if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") { depth--; if (depth === 0) { try { const j = JSON.parse(text.slice(i, k + 1)); if (j && typeof j === "object" && "status" in j) best = j; } catch { /* not JSON */ } break; } }
    }
  }
  return best;
}

async function doTask(t) {
  const dir = join(RUNS, `${new Date().toISOString().replace(/[:.]/g, "-")}-${t.id.slice(0, 8)}`);
  mkdirSync(dir, { recursive: true });
  log(`task ${t.id} — ${t.contact_name}: ${t.summary}`);
  taskStartedAt = Date.now();
  // Heartbeat while Claude works, so the dashboard knows the Mini is alive
  // mid-task (the claim ping only happens between tasks).
  const ping = setInterval(() => { api("ping", { host: hostname(), task: t.id }).catch(() => {}); }, 60_000);
  let code, out, err;
  let rep = null;
  try {
    /* Anthropic's API sometimes answers "Overloaded" / 529 / 500 for a few
       minutes (Maika Nails And Spa, 10/29/2026: steps 21–23 failed on it and
       the whole setup stopped). Such a run died before doing anything, so
       wait and run the task again — 2, then 5, then 10 minutes — instead of
       failing it. Only for runs that ended early, so the retries stay well
       inside the dashboard's 50-minute stale limit. */
    const WAITS = [2, 5, 10];
    // Back to the normal model after OVERRIDE_HOURS on the fallback.
    if (modelOverride && !env.CLAUDE_MODEL && Date.now() - overrideSince > OVERRIDE_HOURS * 3600_000) { log(`model: back to the default after ${OVERRIDE_HOURS} h on ${modelOverride}`); modelOverride = null; }
    let switched = false;
    for (let attempt = 0; ; attempt++) {
      const startedAt = Date.now();
      ({ code, out, err } = await runClaude(promptFor(t), dir));
      rep = parseReport(out);
      if (!rep && !switched && modelOverride !== FALLBACK_MODEL && OUT_OF_CREDITS_RE.test(`${resultText(out)}\n${err}`)) {
        log(`task ${t.id}: usage limit on ${modelOverride || "the default model"} — running it again on ${FALLBACK_MODEL}`);
        modelOverride = FALLBACK_MODEL; overrideSince = Date.now(); switched = true; attempt--;
        continue;
      }
      const ranMin = (Date.now() - startedAt) / 60_000;
      const totalMin = (Date.now() - taskStartedAt) / 60_000;
      if (rep || attempt >= WAITS.length || !TRANSIENT_RE.test(`${resultText(out)}\n${err}`) || ranMin > 10 || totalMin + WAITS[attempt] > 30) break;
      log(`task ${t.id}: Anthropic API busy (${(resultText(out) || err).match(TRANSIENT_RE)?.[0]}) — trying again in ${WAITS[attempt]} min`);
      await new Promise((r) => setTimeout(r, WAITS[attempt] * 60_000));
    }
  }
  finally { clearInterval(ping); taskStartedAt = 0; }
  // Claude Code signed out / lost its session on the Mini: the owner must
  // re-sign in by hand, so say that instead of a vague "did not finish".
  const needsSignIn = !rep && (SIGNED_OUT_RE.test(`${resultText(out)}\n${err}`) || /not logged in|please run \/login|authentication|invalid api key|unauthorized|oauth token/i.test(err || out));
  if (needsSignIn) claudeSignedOut = true;
  const noCredits = !rep && !needsSignIn && OUT_OF_CREDITS_RE.test(`${resultText(out)}\n${err}`);
  if (noCredits) { claudeNoCredits = true; lastCreditTest = Date.now(); }
  const status = needsSignIn || noCredits ? "needs_teammate" : ["done", "failed", "needs_teammate"].includes(rep?.status) ? rep.status : "failed";
  const summary = needsSignIn
    ? "The Mac Mini's Claude sign-in ran out — on the Mini, in Terminal: claude auth login → sign in → then press Try again"
    : noCredits ? `The Mac Mini's Claude usage is used up (also on ${modelOverride || FALLBACK_MODEL}) — add usage at claude.ai → Settings → Usage, or wait for the reset; then press Try again`
    : rep?.summary || (code === null ? "Timed out after 45 minutes — check the account by hand" : `The browser run ended without a report — last words: ${(resultText(out).trim() || err.trim()).slice(-400).trim() || runEnding(out) || `exit ${code}`}`);

  // Upload the screenshots it named, else any image it saved.
  const named = Array.isArray(rep?.screenshots) ? rep.screenshots : [];
  const images = readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f));
  const list = named.length ? named.filter((s) => images.includes(s.file)) : images.sort().map((f) => ({ file: f, name: f.replace(/\.(png|jpe?g)$/i, "") }));
  const screenshots = [];
  for (const s of list.slice(0, 10)) {
    try {
      const { url } = await api("upload", { id: t.id, name: s.name, base64: readFileSync(join(dir, s.file)).toString("base64") });
      screenshots.push({ name: s.name, url });
    } catch (e) { log("upload failed", s.file, e.message); }
  }
  // Documents the task produced (named in the report, else any xlsx/csv/pdf it saved).
  const docFiles = readdirSync(dir).filter((f) => /\.(xlsx|csv|pdf|docx|txt)$/i.test(f));
  const namedDocs = Array.isArray(rep?.files) ? rep.files.filter((f) => docFiles.includes(f.file)) : [];
  const docList = namedDocs.length ? namedDocs : docFiles.map((f) => ({ file: f, name: f }));
  const files = [];
  for (const f of docList.slice(0, 10)) {
    try {
      const { url, bytes } = await api("upload", { id: t.id, kind: "file", name: f.file, base64: readFileSync(join(dir, f.file)).toString("base64") });
      files.push({ name: f.name || f.file, url, bytes });
    } catch (e) { log("file upload failed", f.file, e.message); }
  }
  await api("finish", { id: t.id, status, summary, steps: Array.isArray(rep?.steps) ? rep.steps : [], screenshots, files, ...(rep?.ig && typeof rep.ig === "object" ? { data: rep.ig } : {}) });
  log(`task ${t.id} → ${status} (${screenshots.length} screenshots, ${files.length} files)`);
}

// ── Saved-login health (owner, 11/20/2026) ───────────────────────────────────
// On 11/19–20 the worker's Chrome lost its CloseBot AND GoHighLevel sign-ins
// and saved passwords overnight; nobody knew until the daily check failed.
// Every hour, while no Chrome has the profile open, read (never decrypt) the
// profile's saved-password and cookie lists and report only COUNTS per site,
// plus whether the Keychain item Chrome encrypts them with still exists, the
// Mac's boot time and the Chrome version. The dashboard alerts the same day a
// count drops to 0. Passwords, usernames and cookie values are never read.
const LOGIN_SITES = { closebot: /closebot\.com/i, ghl: /(gohighlevel|leadconnectorhq|msgsndr)\.com/i, gmail: /(google|gmail)\.com/i };
let lastLoginHealth = 0;
function sqliteRows(file, sql) {
  if (!existsSync(file)) return null;
  const tmp = join(HOME, `health-${Date.now()}.db`);
  try {
    writeFileSync(tmp, readFileSync(file)); // copy: never touch Chrome's own file
    const r = spawnSync("/usr/bin/sqlite3", ["-readonly", tmp, sql], { encoding: "utf8", timeout: 20_000 });
    return r.status === 0 ? (r.stdout || "").split("\n").filter(Boolean) : null;
  } catch { return null; } finally { try { unlinkSync(tmp); } catch { /* fine */ } }
}
function countBySite(hosts) {
  const out = {};
  for (const [k, re] of Object.entries(LOGIN_SITES)) out[k] = hosts ? hosts.filter((h) => re.test(h)).length : null;
  return out;
}
function loginHealth() {
  const pw = sqliteRows(join(PROFILE, "Default", "Login Data"), "select signon_realm from logins where blacklisted_by_user = 0 and length(password_value) > 0;");
  const ck = sqliteRows(join(PROFILE, "Default", "Cookies"), "select host_key from cookies;");
  const kc = spawnSync("/usr/bin/security", ["find-generic-password", "-s", "Chrome Safe Storage"], { encoding: "utf8", timeout: 10_000 });
  const boot = Number(((spawnSync("/usr/sbin/sysctl", ["-n", "kern.boottime"], { encoding: "utf8" }).stdout || "").match(/sec = (\d+)/) || [])[1] || 0);
  const chrome = (spawnSync("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", "/Applications/Google Chrome.app/Contents/Info.plist"], { encoding: "utf8" }).stdout || "").trim();
  return {
    at: new Date().toISOString(),
    passwords: countBySite(pw),
    cookies: countBySite(ck),
    keychainItem: kc.status === 0,
    bootAt: boot ? new Date(boot * 1000).toISOString() : null,
    chrome: chrome || null,
  };
}

async function loop(once) {
  if (!SECRET) { console.error(`Missing AGENT_WORKER_SECRET in ${envFile}`); process.exit(1); }
  log(`worker on ${hostname()} → ${BASE}`);
  let firstClaim = true;
  for (;;) {
    try {
      await selfUpdate(); // idle only: never mid-task
      if (!(await profileReady())) {
        await api("ping", { host: hostname() }); // still alive, just waiting for Chrome to be quit
        if (once) { log("profile busy"); return; }
      } else {
        // Hourly saved-login report, only while the profile is free (no Chrome open).
        if (Date.now() - lastLoginHealth > 60 * 60_000) {
          lastLoginHealth = Date.now();
          try { await api("ping", { host: hostname(), logins: loginHealth() }); } catch (e) { log("login health: skipped —", e.message); }
        }
        // Claude signed out: do not take (and burn) tasks. Test every poll with a
        // tiny run; tell the dashboard, which texts the owner once.
        if (claudeSignedOut) {
          if (claudeWorks()) { claudeSignedOut = false; log("Claude sign-in works again"); await api("ping", { host: hostname(), claude: "ok" }); }
          else { await api("ping", { host: hostname(), claude: "signed_out" }); if (once) { log("Claude is signed out"); return; } await new Promise((r) => setTimeout(r, POLL_MS)); continue; }
        }
        // Out of usage on every model: take no task (it would be burned); re-test every 10 min.
        if (claudeNoCredits) {
          if (Date.now() - lastCreditTest < 10 * 60_000) { if (once) return; await new Promise((r) => setTimeout(r, POLL_MS)); continue; }
          lastCreditTest = Date.now();
          if (claudeWorks()) { claudeNoCredits = false; log("Claude usage works again"); await api("ping", { host: hostname(), claude: "ok" }); }
          else { await api("ping", { host: hostname(), claude: "no_credits" }); if (once) { log("Claude usage is used up"); return; } await new Promise((r) => setTimeout(r, POLL_MS)); continue; }
        }
        // First claim after a (re)start: hand back any task the previous
        // process left "running" (watchdog / self-update / crash) right away.
        const { task } = await api("claim", { host: hostname(), ...(firstClaim ? { recover: true } : {}) });
        firstClaim = false;
        if (task) await doTask(task);
        else if (once) { log("no task waiting"); return; }
        if (once && task) return;
      }
    } catch (e) { log("error:", e.message); if (once) return; }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

if (process.argv[2] === "login") {
  // The worker's own Chrome: same binary, same profile, same flags (real macOS
  // Keychain key), so the worker reads exactly the cookies you create here.
  // login.lock keeps the worker from starting a task under your window.
  mkdirSync(PROFILE, { recursive: true });
  const finish = () => { try { unlinkSync(LOGIN_LOCK); } catch { /* gone */ } console.log("Chrome quit — the worker will pick up tasks again within a minute."); };
  const existing = chromePidOnProfile();
  if (existing) {
    writeFileSync(LOGIN_LOCK, String(existing));
    console.log(`A Chrome window (pid ${existing}) already has the worker's profile open. Sign in THERE, then quit it with Cmd+Q.`);
    waitForExit(existing, 2 * 60 * 60_000).then(finish);
  } else {
    writeFileSync(LOGIN_LOCK, String(process.pid));
    const chrome = spawn(CHROME_BIN, [`--user-data-dir=${PROFILE}`, ...CHROME_ARGS, "https://app.gohighlevel.com/", "https://mail.google.com/", "https://app.closebot.com/", "https://www.instagram.com/"], { stdio: "ignore" });
    console.log([
      "Chrome opened with the worker's profile (four tabs).",
      "  1. GoHighLevel tab: sign in as the agent; if it asks for a security code, read it from the Gmail tab; tick \"remember/trust this device\" if offered.",
      "  2. Gmail tab: make sure the agent's mailbox is signed in (the worker reads future security codes there).",
      "  3. CloseBot tab: sign in with email + password (NOT Google) and click Save when Chrome offers to save the password — the worker signs itself back in with it.",
      "  4. Instagram tab: sign in as @pmubookings.ondemand, tick \"Save login info\" (the daily Instagram engagement uses it).",
      "  5. Wait about a minute, then QUIT Chrome with Cmd+Q (not just the red button). Leave this window until it says done.",
    ].join("\n"));
    chrome.on("exit", finish);
  }
} else {
  loop(process.argv[2] === "once");
}
