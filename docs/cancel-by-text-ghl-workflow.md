# GHL workflow spec: "CC - Client Asked to Cancel/Move -> Notify Artist"

For leak fix 4 ("she cancels or moves by text, reminders keep coming"). The
dashboard's hourly job (`src/lib/cancel-by-text.ts`) does the reading and the
deciding. This GHL workflow only sends the artist ONE text. Build it on the
**Demo** account first, test it, then add it to the ONE fleet batch and the
snapshot refresh.

## What the dashboard does before the workflow fires

1. A client with a confirmed booking texts the studio. The model reads it.
2. On a clear cancel or move (or "the time you have is wrong"), the job:
   - gives the contact an owner if she has none (`ensureContactOwner`), because
     this workflow texts the **contact owner**;
   - stops her old reminders when it is safe (see below);
   - adds the tag **`client-change-request`** to the contact (if the tag is
     still on her from an earlier time, it takes it off and puts it back, so
     the trigger fires again).
3. One tag per booking only, even if she texts the same thing 3 times. (If
   the first text only told the artist and a later one stops the reminders
   for the same booking, the artist is not texted a second time.)
4. Before adding the tag, the job checks that the studio has a **published**
   workflow with exactly the name below. If not, it adds no tag and changes
   no contact owner, and the Alerts-tab card says "the artist was NOT
   texted" (the reminders are still stopped when it is safe). So the name
   must match exactly.

The artist gets this text whether or not the reminders were stopped (same day,
under 2 hours left, or bookings on 2 different days = text only). The job
never changes the appointment. The artist does that.

## The workflow

| Part | Setting |
|---|---|
| Name | `CC - Client Asked to Cancel/Move -> Notify Artist` |
| Trigger | **Contact Tag** → Tag Added → `client-change-request` |
| Allow re-entry | **ON** (a client can have a second booking later) |
| Step 1 | **Wait** → Time window: every day, 8:00 AM – 8:00 PM (the studio's time zone). Leaves at once inside the window. |
| Step 2 | **Send Internal Notification** → type SMS → **To: Contact owner (assigned user)** → From: the studio's own number (account default) |
| Step 3 | **Remove Contact Tag** → `client-change-request` |

**Text (Step 2) — owner-approved, copy exactly:**

```
Heads up: {{contact.name}} wants to cancel or move her appointment. Please update her booking in your calendar.
```

Same pattern as the existing `CC - One-Box Booking -> Notify Artist`
workflow (tag in → internal SMS to contact owner → tag out).

## Where it goes

- Every studio in the fleet batch **except**: the 15 studios in
  `app_settings.address_check_skip` (13 keep-out + Alluring + Yeni), and the
  studios in `app_settings.cancel_by_text_skip` (Archery Brow Bar and Tonni
  Petty: reminders off on purpose; the SQL seeds both ids). Owner to confirm
  Tonni: since 11/26 she is included in other fleet changes, but her
  reminders are off by request, so there is nothing for this job to stop.
- Then refresh the snapshot (default ticks only — unticking = remove).

## Demo test (owner OK + the owner's test contact first)

Never text a one-word "Cancel" from a real phone: GHL treats it as STOP and
turns on Do Not Disturb.

The test run passes its own mode, so the shared switch is never touched
(it stays `"watch"` for the pilot studios the whole time):
`runCancelByText(svc, { only: [{ locationId: <Demo>, contactId: <test contact> }], includeDemo: true, mode: "act" })`.
`mode` is only honored together with `only`; the hourly cron always uses the
shared switch.

1. Make a confirmed booking 3 days out for the test contact. Text
   "I need to cancel my appointment". Run the job for the Demo (the call
   above). Check: she is out of the CC workflow (Execution log), ONE artist
   text arrives, no 48 h / 24 h / 2 h reminder follows.
2. Move the booking in GHL: a new confirmation and new reminders must come.
   (Proves she can re-enter after the API removal.)
3. Two copies of one booking on the same day, then a cancel text: neither copy
   sends a reminder. (Shows what the removal does with 2 active runs.)
4. Text "can I cancel if it rains?": no stop, no artist text.
5. Text the same cancel 3 times: only 1 artist text.
6. With the test contact on Do Not Disturb: the internal text to the artist
   still arrives (to check: DND is the client's, not the artist's).

Clean up the test bookings after.

## Switch order

1. Apply `supabase/cancel-by-text.sql` (table + switch OFF + skip list with
   Archery Brow Bar + Tonni Petty).
2. Run the offline accuracy test with a model key
   (`scripts/cancel-by-text-eval.mts`); pass = ≥ 92 of 96 real cases flagged and
   ≤ 2 false stops on the 89 not-cancel chats.
3. Dry run on live data: `/api/cron/cancel-by-text?dry=1&hours=24` (cron secret).
4. Watch-only pilot, 1 week, 5 studios (`"mode": "watch"`, `"studios": [...]`):
   Alerts-tab cards only, check every card by hand in GHL.
5. Build + test this workflow on Demo (test runs with `mode: "act"` +
   `only`, see above — the shared switch stays `"watch"`), then the fleet
   batch. Check that every pilot studio has it published before step 6 (the
   dry run lists `notifyWorkflow` per case).
6. Only now the shared switch: `"mode": "act"`. Pilot cards from watch mode
   don't block this: the first act on the same booking still stops the
   reminders, and closes the old watch card.
