import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { isCoachAlert, loadClientStatusOf, loadCoachIndex, offboardedCheck, pausedCheck } from "@/lib/coach-alerts";

/* Client problems the assigned Client Success Coach must fix (owner,
   11/08/2026): "🚦 Leads but not Live" — ads bring leads but the client's
   status is not Live (Kobasic Brows: Offboarded) — and "welcome texts NOT
   sent" when a client reaches First Cycle without logins. They used to live
   only on the admin Alerts tab, so the coach never saw them. Same rows, same
   self-closing rules; this only shows a coach the ones for HER clients
   (alert meta.csm = the "Assigned" coach name, matched to the login's email
   name, e.g. "Viridiana" ↔ viridiana@…). Admins get every open one.
   11/25/2026 owner: also "📵 daily text limit reached" — the client's
   account can't text anyone until the limit is raised or resets.
   12/01/2026 owner: also "📵 texts not arriving" — a client's phone number is
   wrong or dead (src/lib/bad-number.ts). */

export type CoachAlert = { id: string; type: string; title: string; detail: string | null; created_at: string; csm: string | null; link: string | null };

export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin" && auth.role !== "editor") return NextResponse.json({ alerts: [] });
  /* 12/04/2026 owner: also "too many declined" and "answer her" alerts go to
     the coach; the owner sees all of them on the Alerts tab under "Coaches",
     not in this pop-up ("should only alert the client success coaches, not
     me"). Older alerts carry no coach name — lib/coach-alerts looks it up. */
  if (auth.role === "admin") return NextResponse.json({ alerts: [] });
  const svc = createServiceClient();
  const { data, error } = await svc.from("alerts").select("id, type, title, detail, created_at, source_key, meta")
    .eq("status", "open").order("created_at", { ascending: false }).limit(400);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const me = (auth.email ?? "").split("@")[0].toLowerCase().replace(/[^a-z]/g, "");
  if (!me) return NextResponse.json({ alerts: [] });
  const [who, statusOf] = await Promise.all([loadCoachIndex(svc), loadClientStatusOf(svc)]);
  const [isPaused, isOff] = [pausedCheck(statusOf), offboardedCheck(statusOf)];
  const alerts: CoachAlert[] = (data ?? [])
    /* Owner (12/09/2026): "please remove them - the Facebook ad problem" from
       the coaches' pop-up. Coaches read ad problems on the Performance tab. */
    .filter((a) => isCoachAlert(a) && a.type !== "ad_problem" && a.type !== "low_open_times" && !isPaused(a) && !isOff(a))
    .map((a) => {
      const m = (a.meta ?? {}) as Record<string, unknown>;
      return { id: a.id, type: a.type, title: a.title, detail: a.detail, created_at: a.created_at, csm: who(a).coach, link: typeof m.link === "string" ? m.link : null };
    })
    .filter((a) => (a.csm ?? "").toLowerCase().replace(/[^a-z]/g, "") === me);
  return NextResponse.json({ alerts });
}
