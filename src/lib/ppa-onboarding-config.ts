/* Pay-per-appointment onboarding on our own pages (owner, 12/10/2026).
   Same look, words and videos as the GHL funnel
   pmu-bookings.com/onboarding-pay-per-appointment-step-1…9 (checked 12/10),
   with one change of order: 1–7 same, 8 = NEW price video, 9 = book the
   launch call, 10 = Tracey + Martha interviews.

   One personal link per client = her contact in the agency GHL account:
     book.pmu-care.com/welcome/<contactId>/<step>
   The GHL form (step 3) and the GHL launch-call calendar (step 9) are the
   SAME GHL widgets as today, so every GHL workflow that listens to them keeps
   working. */

export const AGENCY_LOCATION = "SfpNMJ5YU9lBkxss47lK";
export const LAUNCH_CALENDAR_ID = "cxvzMMBnJvcp0LK6CYsy"; // "Nicolas (CEO) - Launch Call"
export const ONBOARDING_SURVEY_ID = "hMCY7Qg9cdEUCQMJXdAZ"; // "onboarding survey - pay per appointment"
export const TOTAL_STEPS = 10;

const GHL_MEDIA = "https://storage.googleapis.com/msgsndr/SfpNMJ5YU9lBkxss47lK/media";
/* The new price video (8 min, captions burned in) lives in OUR storage
   (Supabase bucket onboarding-videos, supabase/ppa-onboarding.sql). */
const OWN_MEDIA = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://rtmiakhhohhfaqghieri.supabase.co"}/storage/v1/object/public/onboarding-videos`;

export type VideoKey = "expect" | "scope" | "asap" | "getting" | "expectations" | "excuses" | "price" | "tracey" | "martha";
export type Video = { key: VideoKey; label: string; src?: string; wistia?: string; poster?: string };

export const VIDEOS: Record<VideoKey, Video> = {
  expect:       { key: "expect",       label: "What to expect",        src: `${GHL_MEDIA}/67337c3817f51a240e97195b.mp4` },
  scope:        { key: "scope",        label: "Scope of service",      src: `${GHL_MEDIA}/67337d1ed8a395c188b5bece.mp4` },
  asap:         { key: "asap",         label: "Watch ASAP",            src: `${GHL_MEDIA}/67337da1ff00a34b1d7810df.mp4` },
  getting:      { key: "getting",      label: "What you get",          src: `${GHL_MEDIA}/6733d6c5a6ec7acf9aab316e.mp4` },
  expectations: { key: "expectations", label: "Right expectations",    src: `${GHL_MEDIA}/6733d7524f72d88b751420bf.mp4` },
  excuses:      { key: "excuses",      label: "Overcome excuses",      src: `${GHL_MEDIA}/6733d817353d38366ca133af.mp4` },
  price:        { key: "price",        label: "Price video",           src: process.env.NEXT_PUBLIC_PRICE_VIDEO_URL || `${OWN_MEDIA}/pricing-multiplies-profits.mp4`, poster: "/welcome/price-poster.jpg" },
  tracey:       { key: "tracey",       label: "Tracey interview",      wistia: "qck4njzapx", poster: "/welcome/interview-tracey.jpg" },
  martha:       { key: "martha",       label: "Martha interview",      wistia: "b5fi6btwv8", poster: "/welcome/interview-martha.jpg" },
};
export const VIDEO_ORDER: VideoKey[] = ["expect", "scope", "asap", "getting", "expectations", "excuses", "price", "tracey", "martha"];
export const INTERVIEWS: VideoKey[] = ["tracey", "martha"];
export const WATCHED_PCT = 90;

export type StepDef = { n: number; short: string; videos: VideoKey[] };
export const STEPS: StepDef[] = [
  { n: 1, short: "What to expect", videos: ["expect"] },
  { n: 2, short: "Sign scope of service", videos: ["scope"] },
  { n: 3, short: "Onboarding form", videos: [] },
  { n: 4, short: "Watch ASAP video", videos: ["asap"] },
  { n: 5, short: "What you are getting", videos: ["getting"] },
  { n: 6, short: "Right expectations", videos: ["expectations"] },
  { n: 7, short: "Overcome the excuses", videos: ["excuses"] },
  { n: 8, short: "Price video", videos: ["price"] },
  { n: 9, short: "Book launch call", videos: [] },
  { n: 10, short: "Tracey + Martha interviews", videos: ["tracey", "martha"] },
];

export type StepMark = { opened?: string; done?: string };
export type VideoMark = { pct: number; at: string };
export type Row = {
  contact_id: string; name: string | null; email: string | null; phone: string | null; is_test: boolean;
  first_seen_at: string; last_seen_at: string; visits: number;
  steps: Record<string, StepMark>; videos: Partial<Record<VideoKey, VideoMark>>;
  launch_call_at: string | null; launch_booked_at: string | null; launch_checked_at: string | null;
  reminder_sent_at: string | null; coach_note_at: string | null;
};

/* A GHL contact id: letters and digits only. Anything else is not a link we sent. */
export const isContactId = (s: string) => /^[A-Za-z0-9]{15,40}$/.test(s);

/* Has she opened/finished each step; how much of each video. */
export function summary(r: Pick<Row, "steps" | "videos">) {
  const done = STEPS.filter((s) => r.steps?.[String(s.n)]?.done).length;
  const furthest = STEPS.reduce((m, s) => (r.steps?.[String(s.n)]?.opened ? s.n : m), 0);
  const pct = (k: VideoKey) => Math.round(r.videos?.[k]?.pct ?? 0);
  const interviewsWatched = INTERVIEWS.every((k) => pct(k) >= WATCHED_PCT);
  return { done, furthest, pct, interviewsWatched };
}

export function welcomeLink(contactId: string, step = 1): string {
  return `https://book.pmu-care.com/welcome/${contactId}/${step}`;
}
