import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { GRAPH, manageToken, switchAd, switchCampaign, switchOn, switchTokens, SWITCH_LOG, type Target } from "@/lib/fb-campaign-switch";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* Performance tab → Campaigns → on/off switch (src/lib/fb-campaign-switch.ts).
   Admins only. GET: is the switch on + the last changes. POST: switch one campaign. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ on: false, allowed: false });
  const svc = createServiceClient();
  /* ?check=1 — READ ONLY: what the switch key may do and which of our ad accounts it sees. Never returns the key. */
  if (req.nextUrl.searchParams.get("check") === "1") {
    if (!switchOn()) return NextResponse.json({ on: false });
    const get = async (path: string) => {
      const r = await fetch(`${GRAPH}/${path}`, { headers: { Authorization: `Bearer ${manageToken()}` }, cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { data?: Record<string, unknown>[]; error?: { message?: string } };
      return { ok: r.ok, data: j.data ?? [], error: j.error?.message ?? null };
    };
    const perms = await get("me/permissions");
    /* Which Facebook helper user owns this key (name only). */
    const meRes = await fetch(`${GRAPH}/me?fields=name`, { headers: { Authorization: `Bearer ${manageToken()}` }, cache: "no-store" });
    const me = (await meRes.json().catch(() => ({}))) as { name?: string };
    const seen: Record<string, unknown>[] = [];
    let accErr: string | null = null;
    for (let path: string | null = "me/adaccounts?fields=account_id,name,user_tasks&limit=500"; path && seen.length < 5000; ) {
      const r = await fetch(path.startsWith("http") ? path : `${GRAPH}/${path}`, { headers: { Authorization: `Bearer ${manageToken()}` }, cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { data?: Record<string, unknown>[]; paging?: { next?: string }; error?: { message?: string } };
      if (!r.ok) { accErr = j.error?.message ?? `HTTP ${r.status}`; break; }
      seen.push(...(j.data ?? []));
      path = j.paging?.next ?? null;
    }
    const seenIds = new Set(seen.map((a) => String(a.account_id ?? "")));
    /* "Manage campaigns" on an ad account = task ADVERTISE (MANAGE = full admin). Read from Facebook, nothing is changed. */
    const canChange = new Set(seen.filter((a) => Array.isArray(a.user_tasks) && (a.user_tasks as unknown[]).some((t) => t === "ADVERTISE" || t === "MANAGE")).map((a) => String(a.account_id ?? "")));
    /* Second helper keys (#92): which ad accounts each one sees that the main key does NOT, and whether it may switch them. Names only. */
    const extraKeys: Record<string, unknown>[] = [];
    for (const k of switchTokens().slice(1)) {
      const H = { Authorization: `Bearer ${k}` };
      const who = (await (await fetch(`${GRAPH}/me?fields=name`, { headers: H, cache: "no-store" })).json().catch(() => ({}))) as { name?: string; error?: { message?: string } };
      const xs: Record<string, unknown>[] = [];
      let err: string | null = who.error?.message ?? null;
      for (let path: string | null = "me/adaccounts?fields=account_id,name,user_tasks&limit=500"; path && !err && xs.length < 5000; ) {
        const r = await fetch(path.startsWith("http") ? path : `${GRAPH}/${path}`, { headers: H, cache: "no-store" });
        const j = (await r.json().catch(() => ({}))) as { data?: Record<string, unknown>[]; paging?: { next?: string }; error?: { message?: string } };
        if (!r.ok) { err = j.error?.message ?? `HTTP ${r.status}`; break; }
        xs.push(...(j.data ?? []));
        path = j.paging?.next ?? null;
      }
      extraKeys.push({
        keyOwner: who.name ?? null, error: err, accountsSeen: xs.length,
        onlyThisKey: xs.filter((a) => !seenIds.has(String(a.account_id ?? ""))).map((a) => ({
          name: a.name, canChange: Array.isArray(a.user_tasks) ? (a.user_tasks as unknown[]).some((t) => t === "ADVERTISE" || t === "MANAGE") : null,
        })),
      });
    }
    const { data: ours } = await svc.from("meta_ad_accounts").select("account_id, name, account_status");
    const missing = (ours ?? []).filter((a) => !seenIds.has(String(a.account_id)));
    return NextResponse.json({
      on: true,
      keyOwner: me.name ?? null,
      extraKeys,
      permissions: perms.data.filter((p) => p.status === "granted").map((p) => p.permission),
      permissionsError: perms.error,
      accountsSeen: seen.length, accountsError: accErr,
      ours: ours?.length ?? 0, oursSeen: (ours?.length ?? 0) - missing.length,
      missing: missing.map((a) => ({ name: a.name, status: a.account_status })),
      /* If Facebook sends no task list for an account we can't tell → counted here, not as "cannot change". */
      tasksUnknown: seen.filter((a) => !Array.isArray(a.user_tasks)).length,
      oursCanChange: (ours ?? []).filter((a) => canChange.has(String(a.account_id))).length,
      cannotChange: (ours ?? []).filter((a) => seenIds.has(String(a.account_id)) && !canChange.has(String(a.account_id)) && Array.isArray(seen.find((x) => String(x.account_id) === String(a.account_id))?.user_tasks))
        .map((a) => ({ name: a.name, status: a.account_status })).sort((x, y) => String(x.name).localeCompare(String(y.name))),
    });
  }
  const { data } = await svc.from(SWITCH_LOG).select("created_at, kind, who, client, campaign_name, ad_name, from_status, to_status, result, read_back, error").order("created_at", { ascending: false }).limit(30);
  return NextResponse.json({ on: switchOn(), allowed: true, log: data ?? [] });
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ ok: false, error: "Only the owner and admins can switch campaigns and ads." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { kind?: unknown; adId?: unknown; sheetRow?: unknown; campaignId?: unknown; accountId?: unknown; to?: unknown; client?: unknown };
  const to = b.to === "ACTIVE" || b.to === "PAUSED" ? (b.to as Target) : null;
  if (!to) return NextResponse.json({ ok: false, error: "Only on or off is allowed." }, { status: 400 });
  /* A single ad (Task 71 add-on): the client is looked up on the server from its Performance row. */
  if (b.kind === "ad") {
    const r = await switchAd(createServiceClient(), { adId: String(b.adId ?? ""), sheetRow: Number(b.sheetRow), to, who: auth.email ?? auth.userId });
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  const res = await switchCampaign(createServiceClient(), {
    campaignId: String(b.campaignId ?? ""), accountId: String(b.accountId ?? ""), to,
    client: String(b.client ?? "").slice(0, 200), who: auth.email ?? auth.userId,
    ...(b.sheetRow != null ? { sheetRow: Number(b.sheetRow) } : {}),
  });
  return NextResponse.json(res, { status: res.ok ? 200 : 409 });
}
