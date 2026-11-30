# The AI answer box — "CC - PMU Knowledge (AI)"

Owner approved the answer list (11/29/2026) and the go-live (11/30/2026).

## What it is

- One GHL custom value per studio: name `CC - PMU Knowledge (AI)`, key `cc__pmu_knowledge_ai`.
- The shared CloseBot Global Prompt (slay, picute, NSP) only adds the chip
  `{{custom_values.cc__pmu_knowledge_ai}}`. All the answer rules live in the box.
- A chip INSIDE a custom value does not resolve. So each box has the studio's
  own facts written in: artist first name, studio name, fee, brows prices
  (had-PMU price), lips / eyeliner prices, offer, hours, first touch-up time
  and price, how long results last, areas, address.

## Where the text comes from

- Template: `src/lib/knowledge-box-template.ts` (the Demo v6 box, read live 11/30).
- Renderer: `src/lib/knowledge-box-render.ts`. A line-for-line port of the
  rollout generator (`_wbdata/kb/rollout_1130/build_values.py`). On the 11/30
  data it gives the same text as the 86 prepared files, byte for byte.
- Empty or unclear values use the owner-approved fallbacks (for example "she
  gets its price at her first visit", "2-3 years", no hours -> "openings change
  week to week"). It never writes a `{{...}}`, an `[artist name]` marker, or a
  snapshot placeholder (❓ 🫴 📍 🧳 👩, "V3 ONLY", "UNRESOLVED").
- Prices (`parsePrice` in the renderer; fee, brows, had-PMU, lips, eyeliner,
  touch-up). A value becomes ONE dollar amount or nothing:
  - Thousands separators and cents are understood: `$1,200`, `1,200.00` and
    `$1200` all become `$1,200`; `$297.00` becomes `$297`.
  - Words around one clear price are fine, as before: `$399 includes 2 visits
    5 weeks apart` gives `$399` (small counts like 2 and 5 are not prices).
  - Anything unclear prints NO number: two different prices (`$297 / $447`,
    `$297-$347`, `$297 until 12/31`), letters touching the number (`4OO`,
    `$1.2k`), words that change what the number means (`per`, `each`,
    `from`, `starting`, `off`, `$299+`...), an unclear way of writing it
    (`1.200`, `12,00`), or a number under $10 or over $9,999. That line uses
    its fallback wording (consultation / first visit / "the fee"), and the
    studio's job result lists a `warnings` line (also saved in
    `knowledge_box_sync_last.priceWarnings`). Fix the value in GHL; the next
    run writes the price.
- Studio overrides: `KB_OVERRIDES` in `src/lib/knowledge-box.ts`. Today there
  is one: The Look Spa's two touch-up lines stay neutral ("Your artist will
  share your touch-up details at your first visit.") until the owner decides.
  Its price says "$399 includes 2 visits", but the owner's rule is "touch-up
  not included".

To change an answer for every studio: edit the template (the owner approves
the words first). The next hourly run rewrites every box. Never edit a box by
hand in GHL, because the next run puts the rendered text back. Fix the
studio's values instead.

## Who gets a box (the hourly job)

`/api/cron/knowledge-box`, every hour at minute 19 (`19 * * * *` in
`vercel.json`; it was daily at 13:19 UTC until 11/30/2026). A price, offer,
hours or touch-up edit in GHL reaches the AI within about an hour. A run reads
each studio (2 GHL reads) and writes only a box whose text changed; an
unchanged box is never rewritten. The scope comes from the last CloseBot
check (`app_settings closebot_sources`, cron `closebot-check` 11:00 UTC).

- In scope: every studio whose CloseBot source is connected, with a job flow
  switched on for slay, picute or NSP in the last daily CloseBot check
  (`app_settings closebot_sources`). Any version or status counts, because the
  shared prompt reads the box wherever the agent answers. A studio on NSP gets
  the no-prices wording.
- Never: Demo (V3), whose box is the template's home and is kept by hand for
  tests. Also never Yeni (her own bot) or the agency account.
- The keep-out list `app_settings address_check_skip` is respected, EXCEPT
  Alluring. Owner, 11/30/2026: "let's keep alluring the same as everyone".
- `app_settings knowledge_box_sync.skip` can hold extra location ids.

What one run does for each studio: it reads the location and its custom
values live, then renders the box.
- No box: create it.
- The box has a different text: update it.
- Same text: nothing.

Every write is read back and must match exactly. A studio is not written when:
- its text is unsafe;
- fewer than 10 custom values came back (a bad read);
- it has two boxes;
- its box has a different key.

Each of these files an Alerts-tab card ("AI answer box"). The card closes
itself once the box is written. One card per studio: while it is open, the
hourly runs add no new card; after it closes, the same studio gets a new card
only if it fails again 3 days or more later (`resurfaceAfterDays: 3`, see
`fileAlert` in `src/lib/alerts.ts`). A muted card stays quiet.

- Switch: `app_settings knowledge_box_sync {enabled:false}`
  (`supabase/knowledge-box-sync.sql`). Only a real `true` turns it on.
- Dry run: `?dry=1` with the cron secret (or an admin login). It writes
  nothing. For each studio it shows create, update (with the changed lines),
  same or blocked, plus who is left out and why. Add `&only=<id>[,<id>]` to
  check only some studios. With `only`, `&text=1` also returns the text.
- Last real run: `app_settings knowledge_box_sync_last`.

## New studios (setup run)

Step `ai_knowledge` (n 49, section H, hidden unless it fails or is amber;
V3 like the CloseBot step):

- It runs after "Check values & go live" (`funnel_live`). That means the
  custom values were filled from the client's record and checked.
- It writes the box with the same renderer (slay wording, because new studios
  go on slay) and reads it back exactly. Amber = some values were empty, so
  the box uses the fallback wording (or a price value was unclear, see
  Prices above). Once the team fixes those values, the hourly job updates the
  box by itself.
- "Connect to CloseBot" (`closebot_connect`) waits for this step. The AI is
  never switched on for a studio whose box is missing or not its own.

## The setup snapshot and Demo's box

The setup snapshot is built from the Demo account. Demo's box is the raw
template, with Demo's own facts in it (for example the line "- Hours: Tuesday
to Saturday, 10 AM to 6 PM") and the `[artist name]` markers.

**Rule: the setup snapshot must never carry Demo's box.** Before any refresh
of the setup snapshot, do one of these:

1. Back up Demo's `CC - PMU Knowledge (AI)` value (Settings -> Custom Values
   in Demo), empty it, refresh the snapshot, then put the backed-up text back
   and read it back (it must match the backup exactly).
2. Or leave that custom value out of the snapshot's custom values.

Why: a snapshot is also loaded OVER live studios (with "overwrite"). That
replaces the live studio's box with Demo's text, so the AI there would quote
Demo's hours and placeholders until the job rewrites it.

What still protects a lead if Demo's box slips into a snapshot anyway:

1. New studios: the setup step `ai_knowledge` always overwrites the box with
   the studio's own render. Its note says "replaced the Demo copy the snapshot
   brought" when it saw one (detected by the template's line "Put the real
   names in place of [artist name] and [studio name]"). CloseBot is connected
   only after that step has finished.
2. Live studios: the job never writes Demo, and it rewrites any in-scope
   studio whose box differs from its render (a Demo copy always differs). So a
   snapshot loaded over a live studio is repaired by the next hourly run (with
   the switch on). To repair it at once, right after the load run the job for
   that studio with the cron secret:
   `/api/cron/knowledge-box?only=<locationId>`.
