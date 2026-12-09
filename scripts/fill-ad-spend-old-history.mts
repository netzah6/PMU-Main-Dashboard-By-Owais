/* One-time fill of ad_spend_old_history (see supabase/ad-spend-old-history.sql
   and src/lib/ad-cpl.ts). Reads the sheet's all-time number per client from
   performance_overview and Facebook's saved numbers, and saves the part only
   the sheet has.

   Dry run (prints, writes nothing):
     npx tsx --tsconfig ./tsconfig.json scripts/fill-ad-spend-old-history.mts 2026-12-08
   Write (only when the table is still empty):
     npx tsx --tsconfig ./tsconfig.json scripts/fill-ad-spend-old-history.mts 2026-12-08 --write

   The date = the last day the sheet's all-time tab covers (the day before its
   last refresh). Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
   (from .env.local in the current folder, or the environment). */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { computeOldHistory, type CplInput } from "@/lib/ad-cpl";

const through = process.argv[2];
const write = process.argv.includes("--write");
if (!/^\d{4}-\d{2}-\d{2}$/.test(through ?? "")) { console.error("Give the sheet's last day, e.g. 2026-12-08"); process.exit(1); }

const env: Record<string, string | undefined> = { ...process.env };
if (fs.existsSync(".env.local")) for (const l of fs.readFileSync(".env.local", "utf8").split("\n")) {
  if (!l.includes("=") || l.startsWith("#")) continue;
  env[l.slice(0, l.indexOf("=")).trim()] ??= l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
}
const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!);

async function all<T>(table: string, cols: string, order: string[], from?: [string, string]): Promise<T[]> {
  const out: T[] = [];
  for (let f = 0; ; f += 1000) {
    let q = svc.from(table).select(cols);
    if (from) q = q.gte(from[0], from[1]);
    for (const o of order) q = q.order(o);
    const { data, error } = await q.range(f, f + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

const since = new Date(Date.now() - 33 * 86400_000).toISOString().slice(0, 10);
const [rows, accounts, days, campaigns, lifetime, pats] = await Promise.all([
  all<CplInput["rows"][number]>("performance_overview", "sheet_row, acct_key, ad_account_name, spent_all", ["sheet_row"]),
  all<CplInput["accounts"][number]>("meta_ad_accounts", "account_id, name, checked_at, lifetime_through", ["account_id"]),
  all<CplInput["days"][number]>("meta_ad_daily", "account_id, campaign_id, day, spend, leads", ["ad_id", "day"], ["day", since]),
  all<CplInput["campaigns"][number]>("meta_ad_status", "campaign_id, account_id, campaign_name, campaign_status", ["ad_id"]),
  all<NonNullable<CplInput["lifetime"]>[number]>("meta_campaign_lifetime", "campaign_id, account_id, campaign_name, spend", ["campaign_id"]),
  all<{ pattern: string | null }>("tracked_campaigns", "pattern", ["pattern"]),
]);
const { rows: out, skipped } = computeOldHistory({
  rows, accounts, campaigns, overrides: [], daysFrom: since,
  days: days.map((d) => ({ ...d, spend: Number(d.spend ?? 0), leads: d.leads == null ? null : Number(d.leads) })),
  lifetime: lifetime.map((l) => ({ ...l, spend: Number(l.spend ?? 0) })),
  patterns: pats.map((p) => String(p.pattern ?? "")),
}, through);

const money = (n: number) => `$${n.toFixed(2)}`;
const noFb = out.filter((r) => r.fb_total == null), kept = out.filter((r) => r.fb_total != null && r.extra > 0);
console.log(`Sheet through ${through}. ${out.length} families: ${noFb.length} with no Facebook account (whole sheet total saved, ${money(noFb.reduce((s, r) => s + r.extra, 0))}), ${kept.length} with old history Facebook no longer gives, ${out.length - noFb.length - kept.length} fully on Facebook (0 saved).`);
for (const r of kept.sort((a, b) => b.extra - a.extra)) console.log(`  ${r.fam}: sheet ${money(r.sheet_total)}, Facebook ${money(r.fb_total!)}, saved ${money(r.extra)}`);
for (const s of skipped) console.log(`  LEFT OUT ${s.fam}: ${s.why}`);

if (!write) { console.log("Dry run: nothing written. Add --write to save."); process.exit(0); }
const { count, error: cErr } = await svc.from("ad_spend_old_history").select("fam", { count: "exact", head: true });
if (cErr) throw new Error(`ad_spend_old_history: ${cErr.message} (run supabase/ad-spend-old-history.sql first)`);
if (count) { console.error(`ad_spend_old_history already has ${count} rows: this fill runs once. Nothing written.`); process.exit(1); }
const { error } = await svc.from("ad_spend_old_history").insert(out);
if (error) throw new Error(error.message);
console.log(`Saved ${out.length} rows.`);
