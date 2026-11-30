-- 11/30/2026 (owner approved the AI answer list go-live): the hourly job that
-- keeps every studio's "CC - PMU Knowledge (AI)" custom value (the AI answer
-- box) rendered from the studio's own values. See src/lib/knowledge-box.ts
-- and docs/knowledge-box.md. No table — the switch only. Ships OFF: the cron
-- (/api/cron/knowledge-box, every hour at :19) writes nothing until enabled is
-- a real true. ?dry=1 lists what a run would change.
--
-- Optional: "skip": ["<locationId>", ...] keeps a studio out without a deploy.
insert into public.app_settings (key, value, updated_at)
values ('knowledge_box_sync', '{"enabled": false, "skip": []}'::jsonb, now())
on conflict (key) do nothing;
