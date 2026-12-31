import type { SupabaseClient } from "@supabase/supabase-js";
import type { Draft, Run } from "@/lib/sales-outreach-track";

/* Where "Send texts" keeps its data: rows in app_settings. Each row has ONE writer, so
   counting people, saving words or pressing Stop can never undo what the sender wrote
   (that would text the same person twice).
     sales_outreach            the draft            ← the screen
     sales_outreach_run:<id>   one send + tracking  ← the sender (holds the lock)
     sales_outreach_stop:<id>  Stop was pressed     ← the screen
     sales_outreach_lock       only one sender      */
const DRAFT = "sales_outreach", RUN = "sales_outreach_run:", STOP = "sales_outreach_stop:", LOCK = "sales_outreach_lock";
export type Stop = { at: string; by: string };
export interface Store {
  draft(): Promise<Draft>;
  saveDraft(d: Draft): Promise<void>;
  runs(which: "sending" | "recent" | { trackDue: string; sentAfter: string }): Promise<Run[]>;
  run(id: string): Promise<Run | null>;
  saveRun(r: Run): Promise<void>;
  stopped(id: string): Promise<Stop | null>;
  stop(id: string, s: Stop): Promise<void>;
  lock(ms: number): Promise<boolean>;
  unlock(): Promise<void>;
}

export function dbStore(svc: SupabaseClient): Store {
  const t = () => svc.from("app_settings");
  const bad = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  const put = async (key: string, value: unknown) => bad((await t().upsert({ key, value, updated_at: new Date().toISOString() })).error);
  const get = async <T,>(key: string): Promise<T | null> => { const { data, error } = await t().select("value").eq("key", key).maybeSingle(); bad(error); return (data?.value as T) ?? null; };
  const withStop = async (r: Run): Promise<Run> => {
    if (r.status !== "sending") return r;
    const s = await get<Stop>(STOP + r.id);
    return s ? { ...r, status: "stopped", stoppedAt: s.at, stoppedBy: s.by } : r;
  };
  return {
    draft: async () => (await get<{ draft: Draft }>(DRAFT))?.draft ?? { stageIds: [], contactIds: [], steps: [] },
    saveDraft: (draft) => put(DRAFT, { draft }),
    async runs(which) {
      let q = t().select("value").like("key", `${RUN}%`).order("key", { ascending: false }).limit(20);
      if (which === "sending") q = q.eq("value->>status", "sending");
      else if (which !== "recent") q = q.lt("value->>trackedAt", which.trackDue).gt("value->>lastSendAt", which.sentAfter);
      const { data, error } = await q; bad(error);
      return Promise.all((data ?? []).map((r) => withStop(r.value as Run)));
    },
    run: async (id) => { const r = await get<Run>(RUN + id); return r && withStop(r); },
    saveRun: (r) => put(RUN + r.id, r),
    stopped: (id) => get<Stop>(STOP + id),
    stop: (id, s) => put(STOP + id, s),
    async lock(ms) {
      bad((await t().upsert({ key: LOCK, value: { until: 0 }, updated_at: new Date().toISOString() }, { onConflict: "key", ignoreDuplicates: true })).error);
      const { data, error } = await t().update({ value: { until: Date.now() + ms }, updated_at: new Date().toISOString() }).eq("key", LOCK).lt("value->until", Date.now()).select("key");
      bad(error); return (data ?? []).length === 1;
    },
    unlock: () => put(LOCK, { until: 0 }),
  };
}

/** For tests: nothing is saved anywhere. */
export function memStore(init: { draft?: Draft; runs?: Run[] } = {}): Store {
  const c = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  let draft: Draft = init.draft ?? { stageIds: [], contactIds: [], steps: [] }, until = 0;
  const runs = new Map((init.runs ?? []).map((r) => [r.id, c(r)])), stops = new Map<string, Stop>();
  const ws = (r: Run): Run => { const s = stops.get(r.id); return c(s && r.status === "sending" ? { ...r, status: "stopped", stoppedAt: s.at, stoppedBy: s.by } : r); };
  return {
    draft: async () => c(draft), saveDraft: async (d) => { draft = c(d); },
    runs: async (w) => [...runs.values()].filter((r) => (w === "recent" ? true : w === "sending" ? r.status === "sending" : r.trackedAt < w.trackDue && r.lastSendAt > w.sentAfter)).map(ws),
    run: async (id) => { const r = runs.get(id); return r ? ws(r) : null; },
    saveRun: async (r) => { runs.set(r.id, c(r)); },
    stopped: async (id) => stops.get(id) ?? null, stop: async (id, s) => { stops.set(id, s); },
    lock: async (ms) => { if (until > Date.now()) return false; until = Date.now() + ms; return true; }, unlock: async () => { until = 0; },
  };
}
