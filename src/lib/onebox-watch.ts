/* Where artists stop on the new artist page (owner 01/01/2027, INBOX 467):
   visitors → survey → which call → video → how far they watched → booked. */
export const VIDEO_SEC = 823; // quick-start-v12.mp4, 13:43
export const OPEN_SEC = 540;  // the call times open at 9:00

export type WatchRow = {
  created_at: string; path: string | null; survey_at: string | null; video_at: string | null;
  play_at: string | null; max_sec: number; booked_at: string | null;
};
const STEPS = ["view", "survey", "video", "play", "sec", "booked"] as const;
export type WatchIn = { slug: string; visitorId: string; step: (typeof STEPS)[number]; path: "quick" | "discovery" | null; sec: number; skip: boolean };

/** Only known steps and plain numbers get in; anything else is dropped. */
export function cleanWatch(b: unknown): WatchIn | null {
  if (!b || typeof b !== "object") return null;
  const o = b as Record<string, unknown>;
  const slug = String(o.slug ?? ""), visitorId = String(o.visitorId ?? "");
  const step = STEPS.find((s) => s === o.step);
  if (!step || !/^[a-z0-9-]{1,100}$/.test(slug) || !/^[A-Za-z0-9-]{8,64}$/.test(visitorId)) return null;
  const sec = Math.floor(Number(o.sec));
  return {
    slug, visitorId, step,
    path: o.path === "quick" || o.path === "discovery" ? o.path : null,
    sec: sec > 0 && sec <= 3600 ? sec : 0,
    skip: o.skip === 1,
  };
}

export type WatchSummary = {
  since: string | null; visitors: number; survey: number;
  quick: { total: number; video: number; play: number; p25: number; p50: number; open: number; p75: number; booked: number };
  discovery: { total: number; booked: number };
  /** minutes[m] = how many of the people who pressed play were still watching at minute m */
  minutes: number[];
};

export function watchSummary(rows: WatchRow[]): WatchSummary {
  const q = rows.filter((r) => r.path === "quick"), d = rows.filter((r) => r.path === "discovery");
  const played = q.filter((r) => r.play_at);
  const at = (sec: number) => played.filter((r) => r.max_sec >= sec).length;
  return {
    since: rows.reduce<string | null>((m, r) => (!m || r.created_at < m ? r.created_at : m), null),
    visitors: rows.length,
    survey: q.length + d.length,
    quick: {
      total: q.length, video: q.filter((r) => r.video_at).length, play: played.length,
      p25: at(VIDEO_SEC * 0.25), p50: at(VIDEO_SEC * 0.5), open: at(OPEN_SEC), p75: at(VIDEO_SEC * 0.75),
      booked: q.filter((r) => r.booked_at).length,
    },
    discovery: { total: d.length, booked: d.filter((r) => r.booked_at).length },
    minutes: Array.from({ length: Math.floor(VIDEO_SEC / 60) + 1 }, (_, m) => at(m * 60)),
  };
}
