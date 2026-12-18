-- 12/18/2026 (owner via Max, Task: missed-call leak): the AI-back-on job may
-- now also write "missed_call_on" — the phone's own missed-call text switched
-- the AI off; the AI was switched back on with no text sent.
alter table public.ai_back_on_people drop constraint if exists ai_back_on_people_status_check;
alter table public.ai_back_on_people add constraint ai_back_on_people_status_check
  check (status in ('sent', 'failed', 'model_no', 'missed_call_on'));
