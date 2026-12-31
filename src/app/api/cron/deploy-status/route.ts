import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { fileAlert } from "@/lib/alerts";

/* Live-site update alarm (owner 12/31/2026, INBOX 426): a failed LIVE build
   must reach the team as an Alerts box, not only an email.
   Called by the GitHub job .github/workflows/live-build-alarm.yml on every
   Vercel deployment status of the REAL site (Production – owais1).
   failure / error → one red box "Live site update failed" (one per day of
   failures, never twice while open). success → every open box closes.
   POST, key = CRON_SECRET. Database only: sends nothing, changes no site. */

const TYPE = "live_build_failed";
const REAL = /^Production – pmu-main-dashboard-by-owais1$/;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const b = (await req.json().catch(() => ({}))) as { state?: string; environment?: string; sha?: string; url?: string; at?: string };
  const state = String(b.state ?? "").toLowerCase();
  const env = String(b.environment ?? "");
  if (!REAL.test(env)) return NextResponse.json({ skipped: `not the live site (${env || "no environment"})` });
  const svc = createServiceClient();
  const sha = String(b.sha ?? "").slice(0, 7);
  if (state === "success") {
    const { data } = await svc.from("alerts").update({ status: "resolved", resolved_by: `system (live site updated fine, ${sha})`, resolved_at: new Date().toISOString() })
      .eq("type", TYPE).eq("status", "open").select("id");
    return NextResponse.json({ closed: (data ?? []).length });
  }
  if (state !== "failure" && state !== "error") return NextResponse.json({ skipped: `state ${state || "?"}` });
  const filed = await fileAlert(svc, {
    type: TYPE, severity: "high",
    title: "Live site update failed — the dashboard and booking pages still run the last good version",
    detail: `The newest change (${sha || "?"}) did not go live: the live build failed. Nothing is down; the site keeps the last good version until a new build passes.\n\nWhat to do: the teammate who merged the last change fixes the build and merges again. This box closes by itself when a live build passes.`,
    source_key: `live_build:${new Date().toISOString().slice(0, 10)}`,
    meta: { sha: b.sha ?? null, url: b.url ?? null, at: b.at ?? null },
  });
  return NextResponse.json({ filed });
}
