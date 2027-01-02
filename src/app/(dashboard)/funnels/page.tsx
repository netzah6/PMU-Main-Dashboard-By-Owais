"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WatchBox } from "@/components/funnels/WatchBox";
import { FeeWordEndedRow, ReplyEndedRow, LaterLeadsCard, MoreActiveTestCards, PickEndedRow, PriceTestCard, RebookEndedRow, SoonEndedRow, TimesTestCard, TrustBoxTestCard, WinbackPilotCard, type LaterTest, type Pilot, type PriceTest, type Split, type TimesTest, type TrustTest, type WinbackPilot } from "@/components/funnels/MoreTestCards";
import { useUser } from "@/lib/hooks/useUser";
import { Loader2, RefreshCw, Plus, ExternalLink, Stethoscope, Check, X, Search, Trash2, Info } from "lucide-react";
import { SERVICE_OPTIONS } from "@/lib/onboarding-steps";
import { TyExtraEditor } from "@/components/funnels/TyExtraEditor";
import type { TyExtra } from "@/lib/ty-extra";
import { cn } from "@/lib/utils";
import { versionStyle } from "@/lib/version-style";
import type { StatsWindow } from "@/lib/onebox-insights";

// Funnels — the one-box funnels hosted on Vercel: which client has one,
// its live URL, health, leads and bookings. Content itself is edited in
// each sub-account's GHL custom values; this tab manages existence,
// status and the per-client extras (Fanbasis block, widget, pixel).

type LeadRow = {
  id: number; name: string; phone: string; at: string;
  stage: "lead_only" | "picked_no_deposit" | "paid_no_slot" | "paid_booked" | "paid_followup";
  slot: string | null; variant: string | null;
};

const STAGE_META: Record<LeadRow["stage"], { label: string; cls: string }> = {
  lead_only: { label: "Lead — stopped at booking", cls: "bg-[#f1f5f9] text-[#475569] border-[#e2e8f0]" },
  picked_no_deposit: { label: "Picked a time — no deposit", cls: "bg-[#fff3e6] text-[#c2410c] border-[#fdba74]" },
  paid_no_slot: { label: "PAID — booking failed, call them", cls: "bg-[#fee2e2] text-[#b91c1c] border-[#fca5a5]" },
  paid_booked: { label: "Paid & booked", cls: "bg-[#e7f6ec] text-[#15803d] border-[#bfe3cd]" },
  paid_followup: { label: "Paid via AI follow-up", cls: "bg-[#ede9fe] text-[#6d28d9] border-[#c4b5fd]" },
};

type AbVariant = {
  vkey: string; label: string; kind: string; target: string | null; weight: number;
  overrides?: string[];
  deposits: number | null; aiDeposits: number | null;
  visitors: number; leads: number | null; picked: number | null;
  leadRate: number | null; pickRate: number | null; spend: number | null; costPerBooking: number | null;
  /* B2B profit view: booked calls → showed → closed, from the sales pipeline. */
  outcomes?: {
    calls: number; showed: number; demo?: number; closed: number; closedNames: string[];
    direct?: number;
    people?: { leads: B2BPerson[]; calls: B2BPerson[]; showed: B2BPerson[]; demo?: B2BPerson[]; closed: B2BPerson[] };
  } | null;
};
type B2BPerson = { n: string; d?: string; old?: boolean };
type AbResult = {
  experiment: { id: number; name: string; status: string; startedAt: string; endedAt?: string | null } | null;
  spendWindow: string | null;
  spendOwner?: string | null;
  variants: AbVariant[];
};

type Funnel = {
  slug: string; locationId: string; clientName: string; status: string;
  cvSyncedAt: string | null; frozenAt: string | null; url: string;
  hasCalendar: boolean; hasFanbasis: boolean; hasWidget: boolean; hasPixel: boolean; pixelId?: string;
  oldFunnelUrl: string;
  adRedirect: "" | "yes" | "no";
  /** "Instagram on her page?" — saved, or worked out from the link (lib/ig-choice). */
  igChoice?: "yes" | "no";
  igChoiceSaved?: boolean;
  redirectVerifiedAt: string | null;
  /** Last "Run checks" result, kept on the funnel so the marks show on the box. */
  lastCheck: { at: string; ok: boolean; checks: HealthCheck[] } | null;
  cv: Record<string, string>;
  visitors: number;
  leads: number;
  paid: number; booked: number; lastLeadAt: string | null;
  abStatus: string | null;
  template: string;
  tyExtra?: TyExtra | null;
  /* B2B funnels only (null on client funnels): the settings the B2B page
     actually runs on, from extras.b2b — see the admin API's b2bSummary. */
  b2b: {
    variant: "std" | "pps"; tag: string; calendarId: string; pixelIds: string[];
    answerKeys: string[]; unmappedKeys: string[];
  } | null;
  /* B2B only: calls booked (people), how many of them under $500, and the $20 a day answers. */
  calls?: { total: number; quick: number; budgetYes: number; budgetNo: number; inForm: boolean } | null;
  /* The client's program from the Clients Master sheet — the same row the
     Clients tab edits, so both tabs always show (and change) one truth. */
  program: { version: string; sheetRow: number; ownerName: string; matches: number; via: "exact" | "prefix"; status?: string } | null;
  /* What the splitter routes by: the NEWEST running experiment — or, with
     none running, the newest paused one that still has an original-funnel
     side (so sending traffic back is a resume, not a re-setup). null =
     this client has never had a test against the original. */
  traffic: {
    expId: number; status: "running" | "paused";
    variants: { vkey: string; label: string; kind: string; weight: number; target: string | null }[];
  } | null;
};

/* The card chip's one-line truth. With no RUNNING experiment the splitter
   forwards every visitor straight to the one-box funnel, whatever old
   paused tests exist — so anything but "running" reads 100% → One-box. */
function trafficSummary(t: Funnel["traffic"]): string {
  if (!t || t.status !== "running") return "100% → One-box";
  const active = t.variants.filter((v) => v.weight > 0);
  if (!active.length) return "no traffic weights";
  const total = active.reduce((s, v) => s + v.weight, 0);
  if (active.length === 1) return `100% → ${active[0].label}`;
  return active.map((v) => `${Math.round((v.weight / total) * 100)}% ${v.label}`).join(" · ");
}
/* The engine's standard six survey questions in the dashboard-editable
   format — inserted into the editor so a client-specific tweak starts
   from the real thing instead of a blank box. */
const DEFAULT_SURVEY_TEMPLATE = [
  "Which Area(s) Would You Like Treated? | Lips; Eyebrows",
  "Have You Ever Had Permanent Makeup Before? | Yes; No",
  "What Age Group Are You In? | 18-24; 24-30; 30-36; 36-42; 42-54; 54-65; 65+",
  "Our Address is {address}. Is This commutable for you? | Yes; No",
  "On A Scale From 1-10 How Serious Are You About Getting This Treatment? | 0-2; 3-6; 7-9; 10 I Want This Treatment!",
  "Would you like a FREE Aftercare Kit? | Yes; No",
].join("\n");

/* Survey rows for the Start Setup manager. A "// " prefix in the stored
   value marks a question that is toggled OFF (the engine skips it). */
type SurveyRow = { text: string; opts: string; off: boolean };
function parseSurvey(raw: string): SurveyRow[] {
  return raw.split(/\r?\n/).map((line) => {
    const off = /^\s*\/\//.test(line);
    const body = line.replace(/^\s*\/\/\s?/, "");
    const bar = body.indexOf("|");
    if (bar < 0) return null;
    const text = body.slice(0, bar).trim();
    const opts = body.slice(bar + 1).trim();
    return text && opts ? { text, opts, off } : null;
  }).filter((r): r is SurveyRow => r !== null);
}
function serializeSurvey(rows: SurveyRow[]): string {
  return rows
    .filter((r) => r.text.trim() && r.opts.trim())
    .map((r) => (r.off ? "// " : "") + r.text.trim() + " | " + r.opts.trim())
    .join("\n");
}

/* manual = can't be machine-checked here (e.g. a Meta event a GHL workflow
   sends) — shown neutral, never green. */
type HealthCheck = { name: string; ok: boolean; note: string; manual?: boolean; pending?: boolean; soft?: boolean };

/* Card-list grouping: the agency's own B2B/PPS funnels first (Netzah
   checks their split test daily, 2026-10-06), then V3, V2.3, V1, the
   demo, and anything the sheet can't match. */
/* Our own pages (owner 01/02/2027, INBOX 503): two separate cards, the normal
   artist page first, then the "pay us after you get clients" page. */
const B2B_ORDER: Record<string, number> = { "pmu-bookings": 0, ppa: 1, pps: 2 };
const B2B_STAGE: Partial<Record<LeadRow["stage"], string>> = { picked_no_deposit: "Picked a time, not booked", paid_booked: "Call booked", paid_no_slot: "Call booked" };
const B2B_KIND: Record<string, string> = { "pmu-bookings": "Normal artist page", ppa: "Pay us only after you get clients", pps: "Old test page" };
function programRank(f: Funnel): number {
  if (f.template === "b2b") return -1;
  if (f.slug === "demo-v3") return 6;
  if (!f.program) return 5;
  if (f.program.version === "(V3)") return 0;
  if (f.program.version === "(V2.3)") return 1;
  if (f.program.version === "(V1)") return 2;
  return 4;
}
function programSection(f: Funnel): string {
  if (f.template === "b2b") return "";
  if (f.slug === "demo-v3") return "DEMO";
  if (!f.program) return "NOT MATCHED TO THE CLIENTS SHEET";
  if (f.program.version === "(V3)") return "V3 CLIENTS";
  if (f.program.version === "(V2.3)") return "V2.3 CLIENTS";
  if (f.program.version === "(V1)") return "V1 CLIENTS";
  return `${f.program.version || "NO VERSION"} CLIENTS`;
}

/* Every V3 / V2.3 / V1 mark on this tab wears the Clients-tab palette, so a
   program reads the same colour everywhere (owner, 2026-09-26) — this is just
   the canonical versionStyle() as an inline-style object. */
/* Selected/unselected styling for a program chip row. The fill is the Clients
   tab's own colour for that program, but V1's canonical colour IS a pale grey —
   so a selected V1 chip filled with it read as DISABLED next to white siblings.
   The ring makes "picked" legible independently of the palette, and the text is
   darkened when the fill is the grey fallback. */
function vsChipStyle(version: string, selected: boolean): React.CSSProperties {
  const vs = versionStyle(version);
  if (!selected) return { borderColor: vs.border };
  const GREY_FALLBACK_TEXT = "#64748b";
  return {
    ...vsStyle(version),
    color: vs.text === GREY_FALLBACK_TEXT ? "#334155" : vs.text,
    boxShadow: `0 0 0 2px ${vs.border}`,
    fontWeight: 700,
  };
}
function vsStyle(version: string): React.CSSProperties {
  const vs = versionStyle(version);
  return { background: vs.bg, color: vs.text, borderColor: vs.border };
}

/* One optimizer flag: the problem, the evidence, the proposed fix — and
   whatever the human decided about it. */
type Insight = {
  id: number; slug: string; clientName: string; kind: string; status: string;
  problem: string; why: string; solution: string;
  deny_reason: string | null; user_suggestion: string | null;
  decided_at: string | null; created_at: string;
};

/* Click-to-copy pill for SOP values — the exact string, one click. */
/* Which program needs a Start Setup field. V1 = survey → thank-you only
   (no booking, no deposit, no AI follow-up), so everything that feeds the
   booking/deposit pages or the AI script is V3-only. Shown as a tag on each
   field, and V3-only fields dim when the client's program is V1. */
/* What a client MUST have before the program can become V3: the values
   the booking page, the deposit step and the AI script cannot run without.
   Photos, years, touch-up, other locations and notes stay optional. */
const V3_REQUIRED: [key: string, label: string][] = [
  ["deposit", "Deposit amount"],
  ["calendarId", "Calendar ID"],
  ["fanbasisProductId", "Commas product ID"],
  ["fanbasisHookUrl", "\"FanBasis to GHL workflow\" URL"],
  ["offer", "Offer"], // REQ_RULES marks offer "v23" = required from V2.3 up, V3 included
  ["depositFunnelUrl", "Deposit funnel URL"],
  ["ownerName", "Owner's name"],
  ["originalPrice", "Original price — new brows"],
  ["discountedPrice", "Discounted price — new brows"],
  ["services", "Permanent makeup services"],
  ["businessHours", "Business hours"],
];
function v3Missing(cv: Record<string, string>): [string, string][] {
  return V3_REQUIRED.filter(([k]) => !(cv[k] ?? "").trim());
}
/* What a V2.3 switch needs — the REQ_RULES "v23" tier (booking + deposit
   work, but none of the V3-only AI-script fields). */
const V23_REQUIRED: [key: string, label: string][] = [
  ["deposit", "Deposit amount"],
  ["calendarId", "Calendar ID"],
  ["fanbasisProductId", "Commas product ID"],
  ["fanbasisHookUrl", "\"FanBasis to GHL workflow\" URL"],
  ["offer", "Offer"],
];
function v23Missing(cv: Record<string, string>): [string, string][] {
  return V23_REQUIRED.filter(([k]) => !(cv[k] ?? "").trim());
}

function ProgTag({ v3only, clientIsV1 }: { v3only: boolean; clientIsV1: boolean }) {
  return v3only ? (
    <span className={cn("ml-1 text-[9px] font-bold rounded px-1 py-px border align-middle",
      clientIsV1 ? "border-[#e4ebf2] text-[#97a5b8] line-through" : "border-[#1d4ed8] text-white bg-[#1d4ed8]")}
      title={clientIsV1 ? "Not needed for a V1 client" : "Needed for V3 (booking page, deposit or the AI)"}>V3</span>
  ) : (
    <span className="ml-1 text-[9px] font-bold rounded px-1 py-px border border-[#bfe3cd] text-[#15803d] bg-[#e7f6ec] align-middle"
      title="Needed for every program (V1 and V3)">V1 + V3</span>
  );
}

/* Which Step-1 fields are REQUIRED, by the account's program (owner spec,
   2026-09-24): "always" = every client, "v23" = V2.3 and V3, "v3" = V3 only.
   Anything absent (widgets, GMB, touch-up price, notes, photos, …) is
   optional — photos and empty optionals are pulled from the sub-account
   automatically. firstTouchup, resultsLast and depositFunnelUrl get V3 defaults at save
   time (see the Step-3 handler). */
const REQ_RULES: Record<string, "always" | "v23" | "v3"> = {
  biz: "always", address: "always", phone: "always", fbLink: "always",
  deposit: "v23", fanbasisProductId: "v23", fanbasisHookUrl: "v23", calendarId: "v23", offer: "v23",
  ownerName: "v3", originalPrice: "v3", discountedPrice: "v3", igLink: "v3",
  services: "v3", yearsInBusiness: "v3", businessHours: "v3",
};
function reqFor(version: string, k: string): boolean {
  const rule = REQ_RULES[k];
  if (!rule) return false;
  const v3 = /v3/i.test(version);         // "V3"/"(V3)" — never matches "V2.3"
  const v23 = v3 || /v2\.3/i.test(version);
  return rule === "always" || (rule === "v23" && v23) || (rule === "v3" && v3);
}
/* Red star on required fields — the form itself IS the old GHL form now. */
function Must({ on }: { on: boolean }) {
  return on ? <span className="text-[#e11d48] font-bold" title="Required for this account's program"> *</span> : null;
}

/* Photo slot of the full setup form: upload to the dashboard's public
   bucket (same endpoint as the Onboarding tab) or paste a URL; the URL is
   what goes into the GHL custom value the funnel renders. */
/* Before/after slots also take a VIDEO (owner, 11/03/2026). The clip goes
   straight to storage (signed URL — too big for our API), and a still frame
   is grabbed here in the browser as its poster. The field then holds
   "<video url>#poster=<jpg url>": the booking page loads only that small
   picture and streams the video after a tap, so page speed is unchanged. */
const VIDEO_RE = /\.(mp4|mov|m4v|webm)(\?|#|$)/i;
const VIDEO_MAX_MB = 50; // Supabase project-wide file limit: 49 MB uploads, 51 MB is refused (tested 11/03/2026)
const SHRINK_OVER_MB = 10;
const VIDEO_EXT_RE = /\.(mp4|mov|m4v|webm|3gp|avi|hevc)$/i;
async function videoPoster(file: File): Promise<Blob | null> {
  const src = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = src;
    await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error("unreadable")); window.setTimeout(() => rej(new Error("timeout")), 8000); });
    v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
    await new Promise<void>((res) => { v.onseeked = () => res(); window.setTimeout(res, 4000); });
    if (!v.videoWidth) return null;
    const w = Math.min(720, v.videoWidth), h = Math.round((v.videoHeight * w) / v.videoWidth);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d")?.drawImage(v, 0, 0, w, h);
    return await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.8));
  } catch { return null; } finally { URL.revokeObjectURL(src); }
}
/* Raw PUT to the signed upload URL so the button can show a % — a phone
   clip can take a minute and a silent spinner looked broken (owner 11/03). */
function putWithProgress(url: string, file: File, onPct: (n: number) => void): Promise<void> {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.setRequestHeader("Content-Type", file.type || "video/mp4");
    x.upload.onprogress = (e) => { if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => (x.status < 300 ? res() : rej(new Error(`storage said ${x.status}: ${x.responseText.slice(0, 120)}`)));
    x.onerror = () => rej(new Error("network error while uploading"));
    x.send(file);
  });
}

/* Status and errors show right under the field: the page toast sits at the
   top, out of view while the team is down in the photos — a failed video
   upload looked like "nothing happened" (owner, 11/03/2026). */
function ImageField({ value, onChange, onToast, allowVideo = false }: { value: string; onChange: (url: string) => void; onToast: (m: string) => void; allowVideo?: boolean }) {
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const postImage = async (file: Blob, name: string): Promise<string> => {
    const fd = new FormData();
    fd.append("file", file, name);
    const res = await fetch("/api/onboarding/upload", { method: "POST", body: fd });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Upload failed");
    return json.url;
  };
  const pick = async (file: File | null) => {
    if (!file) return;
    setUploading(true); setErr(""); setStatus("Starting…");
    try {
      const isVid = file.type.startsWith("video/") || VIDEO_EXT_RE.test(file.name);
      if (isVid && !allowVideo) throw new Error("this slot takes pictures only");
      if (isVid) {
        /* Small MP4s go up as they are; anything bigger, or a phone .mov,
           is shrunk here first. If that fails, a file under the limit still
           goes up as it is. */
        let clip = file;
        if (file.size > SHRINK_OVER_MB * 1024 * 1024 || !/\.mp4$/i.test(file.name)) {
          setStatus("Making the video smaller 0% — keep this tab open");
          try {
            const { shrinkVideo } = await import("@/lib/shrink-video");
            clip = await shrinkVideo(file, (n) => setStatus(`Making the video smaller ${n}% — keep this tab open`));
          } catch (e) {
            if (file.size > VIDEO_MAX_MB * 1024 * 1024) throw new Error(`couldn't shrink this video (${String(e).replace("Error: ", "")}) — trim it or export a smaller MP4`);
          }
        }
        const mb = clip.size / 1024 / 1024;
        if (mb > VIDEO_MAX_MB) throw new Error(`video is still ${Math.round(mb)} MB after shrinking — max ${VIDEO_MAX_MB} MB; trim it first`);
        setStatus("Reading video…");
        const poster = await videoPoster(clip);
        const posterUrl = poster ? await postImage(poster, "poster.jpg") : "";
        const r = await fetch("/api/onboarding/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ video: true, name: clip.name }) });
        const j = (await r.json()) as { signedUrl?: string; url?: string; error?: string };
        if (!r.ok || !j.signedUrl || !j.url) throw new Error(j.error ?? "Could not start the upload");
        setStatus(`Uploading video 0% (${Math.round(mb)} MB)`);
        await putWithProgress(j.signedUrl, clip, (n) => setStatus(`Uploading video ${n}% (${Math.round(mb)} MB)`));
        onChange(posterUrl ? `${j.url}#poster=${posterUrl}` : j.url);
        if (!poster) setErr("Uploaded, but this browser couldn't grab a cover picture — the page will show the video's first frame instead. Exporting as MP4 fixes it.");
      } else {
        setStatus("Uploading…");
        onChange(await postImage(file, file.name));
      }
    } catch (e) {
      const m = String(e).replace("Error: ", "");
      setErr(`Upload failed: ${m}`);
      onToast(`Upload failed: ${m}`);
    } finally { setUploading(false); setStatus(""); }
  };
  const isVideo = VIDEO_RE.test(value);
  const thumb = isVideo ? (value.split("#poster=")[1] ?? "") : value;
  return (
    <div className="grid gap-0.5">
    <div className="flex items-center gap-1.5">
      {thumb ? (
        <span className="relative shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={thumb} alt="" className="w-9 h-9 rounded-lg object-cover border border-[#e4ebf2]" />
          {isVideo && <span className="absolute inset-0 flex items-center justify-center text-white text-[11px] drop-shadow">&#9654;</span>}
        </span>
      ) : isVideo ? <span className="shrink-0 w-9 h-9 rounded-lg bg-black text-white text-[11px] flex items-center justify-center">&#9654;</span> : null}
      <input type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder={allowVideo ? "Upload a picture or video, or paste a URL" : "Upload or paste an image URL"}
        className="flex-1 min-w-0 border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
      <label className={cn("shrink-0 px-2.5 py-2 rounded-lg text-xs font-semibold cursor-pointer border",
        uploading ? "opacity-50 pointer-events-none border-[#e4ebf2] text-[#8595a8]" : "border-[#bfe6e2] text-[#0b7f7f] hover:bg-[#f0fbfa]")}>
        {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin inline" /> : "Upload"}
        <input type="file" accept={allowVideo ? "image/*,video/*,.mov,.mp4,.m4v,.webm" : "image/*"} className="hidden" onChange={(e) => { void pick(e.target.files?.[0] ?? null); e.target.value = ""; }} />
      </label>
      {value && (
        <button type="button" onClick={() => onChange("")} title="Remove" className="shrink-0 p-1.5 rounded text-[#94a3b8] hover:text-[#e11d48]"><Trash2 className="w-3.5 h-3.5" /></button>
      )}
    </div>
    {status && <span className="text-[10px] text-[#0b7f7f]">{status}</span>}
    {err && <span className="text-[10px] text-[#b91c1c]">{err}</span>}
    </div>
  );
}

/* The chip itself flashes green "Copied ✓" for a moment, so the copy is
   confirmed right where the click happened (user, 2026-09-19). */
function CopyChip({ text, label, onCopied }: { text: string; label?: string; onCopied: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      title={`Copy: ${text}`}
      onClick={(e) => {
        e.preventDefault();
        void navigator.clipboard.writeText(text).then(() => {
          onCopied();
          setDone(true);
          window.setTimeout(() => setDone(false), 1400);
        });
      }}
      className={cn("inline-flex items-center gap-1 align-middle font-mono text-[11px] border rounded-md px-1.5 py-0.5 cursor-copy max-w-[300px] transition-colors duration-200",
        done ? "bg-[#e7f6ec] text-[#15803d] border-[#86d3a3] scale-105" : "bg-[#f0f6f6] text-[#0b7285] border-[#bfe3e3] hover:bg-[#e2f1f1]")}>
      <span className="truncate">{done ? "Copied ✓" : (label ?? text)}</span>
      {done ? (
        <Check className="w-3 h-3 shrink-0" />
      ) : (
        <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
      )}
    </button>
  );
}

// The ad's real URL, derived from the renamed page's URL: same address
// minus the -ab-ghl (or legacy -old) suffix. Shown verbatim in the SOP so
// the redirect gets created on exactly the right path.
function adUrlFromRenamed(u: string): string {
  try {
    const x = new URL(u.trim());
    return x.origin + x.pathname.replace(/(-ab-ghl|-old)\/?$/, "");
  } catch { return ""; }
}

function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function Dot({ ok, label }: { ok: boolean; label: string }) {
  /* Compact: a green check shows only the icon (hover for the name) —
     healthy is the norm and doesn't need to shout. A failing check keeps
     its label visible so problems still jump out. */
  if (ok) return (
    <span title={label} className="inline-flex items-center rounded-full border px-1 py-0.5 bg-[#e7f6ec] text-[#15803d] border-[#bfe3cd]">
      <Check className="w-3 h-3" />
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium rounded-full border px-2 py-0.5 bg-[#fef2f2] text-[#b91c1c] border-[#fca5a5]">
      <X className="w-3 h-3" />{label}
    </span>
  );
}

/* The agency B2B test's own table — its funnel has no deposits, so the
   columns follow ITS process: visitors → leads → booked calls → showed →
   closed (rebuilt from scratch, owner 2026-10-06). */
function B2BSplitTable({ rows, ab }: { rows: Funnel[]; ab: Record<string, AbResult> }) {
  /* One open drill-down at a time: "<slug>:<vkey>:<metric>". */
  const [openList, setOpenList] = useState<string | null>(null);
  const metricBtn = (key: string, count: number | null | undefined, people: B2BPerson[] | undefined, extra?: string) => {
    if (count == null) return <span className="text-[10px] text-[#97a5b8]">—</span>;
    if (!people?.length) return <span className={extra}>{count}</span>;
    const isOpen = openList === key;
    return (
      <button onClick={() => setOpenList(isOpen ? null : key)}
        title="Click to see exactly who"
        className={cn("underline decoration-dotted underline-offset-2 hover:text-[#0e9c9c]", extra, isOpen && "text-[#0e9c9c] font-semibold")}>
        {count}
      </button>
    );
  };
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-[#697a91]">
          <tr className="text-left">
            <th className="py-1 pr-3 font-medium">Variant</th>
            <th className="py-1 pr-3 font-medium">Visitors</th>
            <th className="py-1 pr-3 font-medium">Leads</th>
            <th className="py-1 pr-3 font-medium">Scheduled a call</th>
            <th className="py-1 pr-3 font-medium" title="Out of every 100 people who opened the page, how many booked a call (Discovery or Quick Start)">Calls per 100 visitors</th>
            <th className="py-1 pr-3 font-medium">Showed (discovery)</th>
            <th className="py-1 pr-3 font-medium">Had the demo</th>
            <th className="py-1 pr-3 font-medium">Closed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => {
            const d = ab[f.slug];
            if (!d?.variants) {
              return (
                <tr key={f.slug} className="border-t border-[#eef2f6]">
                  <td className="py-1.5 pr-3 text-[#97a5b8]" colSpan={8}>loading…</td>
                </tr>
              );
            }
            return d.variants.map((v) => {
              const P = v.outcomes?.people;
              const k = (m: string) => `${f.slug}:${v.vkey}:${m}`;
              const openKey = openList?.startsWith(`${f.slug}:${v.vkey}:`) ? openList.split(":")[2] : null;
              const openPeople = openKey === "leads" ? P?.leads : openKey === "calls" ? P?.calls : openKey === "showed" ? P?.showed : openKey === "demo" ? P?.demo : openKey === "closed" ? P?.closed : undefined;
              const label = openKey === "leads" ? "Leads" : openKey === "calls" ? "Scheduled a call" : openKey === "showed" ? "Showed (discovery)" : openKey === "demo" ? "Had the demo" : "Closed";
              const O = v.outcomes;
              /* Each step's % is of the step before it, so the row reads
                 left to right as one funnel. */
              const rate = (n: number | null | undefined, of: number | null | undefined) =>
                n != null && of ? <span className="ml-1 text-[10px] text-[#97a5b8]">{Math.round((n / of) * 1000) / 10}%</span> : null;
              return (
              <Fragment key={f.slug + v.vkey}>
              <tr className="border-t border-[#eef2f6]">
                <td className="py-1.5 pr-3 font-medium text-[#1c2b3a]">{v.label}</td>
                <td className="py-1.5 pr-3">{v.visitors}</td>
                <td className="py-1.5 pr-3">{v.leads != null ? <>{metricBtn(k("leads"), v.leads, P?.leads)}{rate(v.leads, v.visitors)}</> : <span className="text-[10px] text-[#97a5b8]">in GHL</span>}
                  {O?.direct ? <span className="ml-1 text-[10px] text-[#97a5b8]" title="Came to the one-box without the test link (typed address, bookmark, old message) — real leads, but not counted on either side of the test.">+{O.direct} direct</span> : null}</td>
                <td className="py-1.5 pr-3">{metricBtn(k("calls"), O?.calls, P?.calls)}{rate(O?.calls, v.leads)}</td>
                <td className="py-1.5 pr-3 font-semibold">{O?.calls != null && v.visitors ? Math.round((O.calls / v.visitors) * 1000) / 10 : "—"}</td>
                <td className="py-1.5 pr-3">{metricBtn(k("showed"), O?.showed, P?.showed)}{rate(O?.showed, O?.calls)}</td>
                <td className="py-1.5 pr-3">{metricBtn(k("demo"), O?.demo, P?.demo)}{rate(O?.demo, O?.showed)}</td>
                <td className="py-1.5 pr-3">{metricBtn(k("closed"), O?.closed, P?.closed, "font-semibold text-[#15803d]")}{rate(O?.closed, O?.demo)}</td>
              </tr>
              {openPeople && (
                <tr className="border-t border-[#f4f7fa] bg-[#f8fdfc]">
                  <td colSpan={8} className="py-2 px-3">
                    <div className="text-[11px] text-[#1c2b3a]">
                      <b>{label} — {v.label}</b> ({openPeople.length})
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                        {openPeople.map((p, i) => (
                          <span key={i} className="whitespace-nowrap">
                            {p.n || "(no name)"}
                            {p.d && <span className="text-[#97a5b8]"> · {p.d}</span>}
                            {p.old && <span className="ml-1 text-[10px] rounded-full border border-[#fdba74] bg-[#fff3e6] text-[#c2410c] px-1.5">older lead</span>}
                          </span>
                        ))}
                      </div>
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
              );
            });
          })}
        </tbody>
      </table>
      {/* The note describes the test, so it waits for the test's numbers —
          while loading there is nothing to say which kind of test it is. */}
      {!rows.some((f) => ab[f.slug]?.variants) ? null : rows.some((f) => ab[f.slug]?.variants?.some((v) => v.kind === "external")) ? (
        <p className="mt-2 text-[10px] text-[#697a91]">
          Original = your GoHighLevel funnel (visitors counted by our traffic splitter; leads and booked calls read
          from GHL itself — contacts and calendar appointments). The other side = the one-box funnel. Closed = became
          a paying client in the sales pipeline.
        </p>
      ) : (
        <p className="mt-2 text-[10px] text-[#697a91]">
          Both sides are the one-box funnel — only what this test changes is different. Calls, demos and closes are
          read from the sales pipeline in GHL. Closed = became a paying client. Click a number to see who.
        </p>
      )}
    </div>
  );
}

/* Shared results table for the split-test overview boxes — the all-clients
   B2C box and the agency's B2B box render the same columns, so the totals
   stay comparable with each card's own Split panel. */
function SplitOverviewTable({ rows, ab, showTotals, footnote }: {
  rows: Funnel[];
  ab: Record<string, AbResult>;
  showTotals: boolean;
  footnote?: string;
}) {
  const tot: Record<string, { vis: number; leads: number; picked: number; dep: number; aiDep: number; spend: number }> = {};
  if (showTotals) {
    for (const f of rows) {
      for (const v of ab[f.slug]?.variants ?? []) {
        const k = v.kind === "external" ? "All Original funnels" : "All One-Box funnels";
        const t = (tot[k] ??= { vis: 0, leads: 0, picked: 0, dep: 0, aiDep: 0, spend: 0 });
        t.vis += v.visitors ?? 0; t.leads += v.leads ?? 0;
        t.picked += v.picked ?? 0; t.dep += v.deposits ?? 0;
        t.aiDep += v.aiDeposits ?? 0; t.spend += v.spend ?? 0;
      }
    }
  }
  return (
    <div className="mt-3">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-[#697a91]">
            <tr className="text-left">
              <th className="py-1 pr-3 font-medium">Client</th>
              <th className="py-1 pr-3 font-medium">Variant</th>
              <th className="py-1 pr-3 font-medium">Visitors</th>
              <th className="py-1 pr-3 font-medium">Leads</th>
              <th className="py-1 pr-3 font-medium">Lead rate</th>
              <th className="py-1 pr-3 font-medium">Picked time</th>
              <th className="py-1 pr-3 font-medium">Deposits</th>
              <th className="py-1 pr-3 font-medium">AI deposits</th>
              <th className="py-1 pr-3 font-medium">Pick rate</th>
              <th className="py-1 pr-3 font-medium">Spend</th>
              <th className="py-1 pr-3 font-medium">Cost / booking</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => {
              const d = ab[f.slug];
              if (!d?.variants) {
                return (
                  <tr key={f.slug} className="border-t border-[#eef2f6]">
                    <td className="py-1.5 pr-3 font-medium text-[#1c2b3a]">{f.clientName || f.slug}</td>
                    <td className="py-1.5 pr-3 text-[#97a5b8]" colSpan={10}>loading…</td>
                  </tr>
                );
              }
              const best = d.variants
                .filter((x) => x.costPerBooking != null)
                .sort((a, b) => (a.costPerBooking! - b.costPerBooking!))[0];
              return d.variants.map((v, i) => (
                <tr key={f.slug + v.vkey} className={i === 0 ? "border-t-2 border-[#e0e7f0]" : "border-t border-[#f4f7fa]"}>
                  <td className="py-1.5 pr-3 font-medium text-[#1c2b3a]">{i === 0 ? (f.clientName || f.slug) : ""}</td>
                  <td className="py-1.5 pr-3">
                    {v.label}
                    {best && best.vkey === v.vkey && d.variants.filter((x) => x.costPerBooking != null).length > 1 && (
                      <span className="ml-1.5 text-[10px] font-semibold text-[#15803d]">best</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3">{v.visitors}</td>
                  <td className="py-1.5 pr-3">{v.leads != null ? v.leads : <span className="text-[10px] text-[#97a5b8]">in GHL</span>}</td>
                  <td className="py-1.5 pr-3">{v.leadRate != null ? `${v.leadRate}%` : "—"}</td>
                  <td className="py-1.5 pr-3">{v.picked ?? "—"}</td>
                  <td className="py-1.5 pr-3">{v.deposits != null ? v.deposits : <span className="text-[10px] text-[#97a5b8]">—</span>}</td>
                  <td className="py-1.5 pr-3 text-[#7c3aed] font-medium">{v.aiDeposits != null ? v.aiDeposits : "—"}</td>
                  <td className="py-1.5 pr-3">{v.pickRate != null ? `${v.pickRate}%` : "—"}</td>
                  <td className="py-1.5 pr-3">{v.spend != null ? `$${v.spend}` : "—"}</td>
                  <td className="py-1.5 pr-3 font-semibold text-[#1c2b3a]">{v.costPerBooking != null ? `$${v.costPerBooking}` : "—"}</td>
                </tr>
              ));
            })}
            {Object.entries(tot).map(([label, t]) => (
              <tr key={label} className="border-t-2 border-[#d8b4fe] bg-[#faf7ff] font-semibold text-[#1c2b3a]">
                <td className="py-1.5 pr-3" colSpan={2}>{label}</td>
                <td className="py-1.5 pr-3">{t.vis}</td>
                <td className="py-1.5 pr-3">{t.leads}</td>
                <td className="py-1.5 pr-3">{t.vis ? `${((t.leads / t.vis) * 100).toFixed(1)}%` : "—"}</td>
                <td className="py-1.5 pr-3">{t.picked}</td>
                <td className="py-1.5 pr-3">{t.dep}</td>
                <td className="py-1.5 pr-3 text-[#7c3aed]">{t.aiDep}</td>
                <td className="py-1.5 pr-3">{t.vis ? `${((t.picked / t.vis) * 100).toFixed(1)}%` : "—"}</td>
                <td className="py-1.5 pr-3">{t.spend ? `$${t.spend.toFixed(2)}` : "—"}</td>
                <td className="py-1.5 pr-3">{t.spend && t.picked ? `$${(t.spend / t.picked).toFixed(2)}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footnote && <p className="mt-2 text-[10px] text-[#697a91]">{footnote}</p>}
    </div>
  );
}

/* Fleet-wide deposit-line test (engine v89): the one A/B that runs on
   EVERY funnel at once — the wording of the reassurance line above the
   payment box. Read straight off onebox_leads.answers.deprow; the fair
   comparison is pay-through (picked a time -> paid), since the line only
   exists on the deposit step. */
function DeprowTestCard({ bare }: { bare?: boolean } = {}) {
  type Side = { leads: number; picked: number; paid: number };
  const [d, setD] = useState<{ since: string; until?: string; ended?: boolean; winner?: "a" | "b"; a: Side; b: Side } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    fetch("/api/onebox/deprow").then(async (r) => { const j = await r.json(); if (r.ok) setD(j); }).catch(() => {});
  }, []);
  if (!d) return null;
  const pct = (s: Side) => (s.picked > 0 ? Math.round((s.paid / s.picked) * 1000) / 10 : null);
  const enough = d.a.picked >= 40 && d.b.picked >= 40;
  const pa = pct(d.a), pb = pct(d.b);
  /* Ended tests show the locked side, not a live leader — the owner reads
     winners on deposits, and this one closed as a tie with B kept. */
  const leader = d.ended ? (d.winner ?? null) : enough && pa !== null && pb !== null && pa !== pb ? (pa > pb ? "a" : "b") : null;
  const SIDES: { k: "a" | "b"; name: string; text: string }[] = [
    { k: "a", name: "A — original", text: "\u2714 Refunded in full or applied to your service — you\u2019re 100% covered" },
    { k: "b", name: "B — secure green", text: "\ud83d\udd12 Secure checkout \u00b7 100% refundable \u00b7 \uf8ff Pay & Cash App accepted — tap \u201cMore\u201d (green box; mobile only, desktop keeps the original words)" },
  ];
  return (
    <div className={bare ? "border-t border-[#f0f4f8] first:border-t-0" : "mb-4 border border-[#e4ebf2] rounded-xl bg-white"}>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-2 px-4 py-2.5 text-left">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 Deposit-line test — all funnels, 50/50</span>
        <span className="text-xs text-[#697a91]">
          {d.ended ? "ENDED · " : "since "}{new Date(d.since).toLocaleDateString()}{d.until && ` – ${new Date(d.until).toLocaleDateString()}`}
        </span>
        <span className={cn("ml-auto text-xs font-semibold", leader ? "text-[#15803d]" : "text-[#697a91]")}>
          {d.ended ? `Tie on deposits (A ${d.a.paid} · B ${d.b.paid}) — ${String(d.winner ?? "b").toUpperCase()} locked on every V2.3/V3 funnel`
            : leader ? `${leader.toUpperCase()} is ahead — ${leader === "a" ? pa : pb}% vs ${leader === "a" ? pb : pa}% pay-through`
            : `A ${d.a.paid}/${d.a.picked} paid \u00b7 B ${d.b.paid}/${d.b.picked} paid \u00b7 too early to call`}
        </span>
        <span className="text-[#697a91] text-xs">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="px-4 pb-3">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[#697a91]">
              <th className="py-1 font-medium">Side</th><th className="py-1 font-medium">Leads</th>
              <th className="py-1 font-medium">Picked a time</th><th className="py-1 font-medium">Paid deposit</th>
              <th className="py-1 font-medium">Pay-through</th>
            </tr></thead>
            <tbody>
              {SIDES.map((v) => {
                const sd = d[v.k]; const p = pct(sd);
                return (
                  <tr key={v.k} className={cn("border-t border-[#f0f4f8]", leader === v.k && "bg-[#f0faf3]")}>
                    <td className="py-1.5 pr-2"><b className="text-[#1c2b3a]">{v.name}</b><div className="text-[#8595a8] max-w-[420px]">{v.text}</div></td>
                    <td className="py-1.5">{sd.leads}</td><td className="py-1.5">{sd.picked}</td><td className="py-1.5">{sd.paid}</td>
                    <td className="py-1.5 font-semibold">{p === null ? "—" : `${p}%`}{leader === v.k && " 🏆"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1.5 text-[11px] text-[#8595a8]">
            {d.ended
              ? "Final numbers, frozen at the lock. Judged on deposits: 134 vs 128 over ~27k visitors a side is a tie — proving a 5% edge would take ~50× the traffic — so B (secure green) was kept as the default on every V2.3/V3 funnel (engine v94)."
              : "Every visitor is stuck to one side (per browser), on every funnel at once. Pay-through = of the people who picked a time, how many paid — the line only appears on the deposit step, so that’s the number it can move. Wait for at least ~40 picks per side before trusting a winner."}
          </p>
        </div>
      )}
    </div>
  );
}

/* Fleet-wide "Call Us Today" bar test (engine v91): a = phone bar shown
   (trust), b = hidden (quiz higher on the first screen). The bar lives on
   the FIRST screen, so the completion comparison is the a-vs-b LEAD
   COUNTS themselves — the coin is a fair 50/50 at page load, so a skew
   in completed surveys IS the effect. Pay-through shown too. */

/* A/B pair #2 (engine v93): slot scarcity + survey length, parallel coins
   starting Oct 13 — one shared card, same read as the other test cards. */

/* 📨 Client info-form submissions awaiting approval (owner, 2026-10-09):
   nothing a client submits touches the funnel until Approve. Photos render
   as thumbnails; values show next to their CV names. */
function IntakeReviewCards() {
  type Sub = { id: number; created_at: string; slug: string; client_name: string | null; fields: { labels?: string[]; cvs?: Record<string, string> } };
  const [rows, setRows] = useState<Sub[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const load = () => { fetch("/api/intake-review").then(async (r) => { const j = await r.json(); if (r.ok) setRows(j.rows); }).catch(() => {}); };
  useEffect(load, []);
  const decide = async (id: number, action: "approve" | "reject") => {
    setBusyId(`${id}:${action}`);
    try {
      const r = await fetch("/api/intake-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action }) });
      const j = await r.json();
      if (!r.ok) window.alert(j?.error || "Failed");
      load();
    } finally { setBusyId(null); }
  };
  if (!rows?.length) return null;
  const isImgList = (v: string) => v.split(",").every((u) => /^https?:\/\/.+\.(jpe?g|png|webp|heic)(\?|$)/i.test(u.trim()) || /storage\/v1\/object\/public/.test(u));
  return (<>
    {rows.map((s) => (
      <div key={s.id} className="mb-4 border border-[#e9d5ff] rounded-xl bg-[#faf5ff] px-4 py-3">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-sm font-semibold text-[#6b21a8]">📨 {s.client_name ?? s.slug} filled their info form</span>
          <span className="text-xs text-[#8595a8]">{new Date(s.created_at).toLocaleString()}</span>
          <div className="flex-1" />
          <button onClick={() => void decide(s.id, "approve")} disabled={!!busyId}
            className="text-xs bg-[#15803d] text-white rounded-lg px-3 py-1 hover:bg-[#136a33] disabled:opacity-50 inline-flex items-center gap-1">
            {busyId === `${s.id}:approve` ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Approve → apply to funnel
          </button>
          <button onClick={() => void decide(s.id, "reject")} disabled={!!busyId}
            className="text-xs border border-[#fca5a5] text-[#b91c1c] rounded-lg px-3 py-1 hover:bg-[#fef2f2] disabled:opacity-50 inline-flex items-center gap-1">
            {busyId === `${s.id}:reject` ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Reject
          </button>
        </div>
        <div className="grid sm:grid-cols-2 gap-1.5">
          {Object.entries(s.fields?.cvs ?? {}).map(([cv, val]) => (
            <div key={cv} className="bg-white border border-[#eee3fb] rounded-lg px-2.5 py-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#8595a8]">{cv.replace(/^CC - |^OB - /, "")}</div>
              {isImgList(val) ? (
                <div className="flex gap-1.5 mt-1 flex-wrap">
                  {val.split(",").map((u) => u.trim()).filter(Boolean).map((u) => (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img key={u} src={u} alt="submitted" className="w-16 h-16 object-cover rounded-md border border-[#eee3fb]" />
                  ))}
                </div>
              ) : (
                <div className="text-xs text-[#1c2b3a] break-words">{val}</div>
              )}
            </div>
          ))}
        </div>
      </div>
    ))}
  </>);
}

/* All B2C A/B tests behind ONE collapsed row (owner, 10/18/2026: "a
   dropdown with the active and the ended tests, so they don't open on my
   screen"). Active = the fleet coins + per-client page tests; ended tests
   share one box, each still expandable for its final numbers. */
/* One shared read of /api/onebox/abtests2 for the header counts and both
   card lists. The header reads at page load and again each time the
   dropdown opens; the cards mount on open and read in the same commit (child
   effects run first), so both get the same answer. Kept 30 s only, and a
   failed read is dropped at once, so the next open asks again. */
let abtests2Req: { at: number; p: Promise<Abtests2 | null> } | null = null;
type Abtests2 = { dep?: { since?: string; endedAt?: string | null }; comp?: { ended?: string; a: { sent: number }; b: { sent: number } }; words?: unknown; soon?: { endedAt?: string } | { error: string }; still?: unknown; reply?: unknown; pick?: unknown; email?: unknown; rebook?: unknown; lfu?: unknown; price?: unknown; trust?: unknown; later?: unknown; winback?: unknown; times?: unknown } & Record<string, unknown>;
function loadAbtests2(): Promise<Abtests2 | null> {
  if (abtests2Req && Date.now() - abtests2Req.at < 30_000) return abtests2Req.p;
  const p = fetch("/api/onebox/abtests2")
    .then(async (r) => { const j = await r.json(); return r.ok ? (j as Abtests2) : null; })
    .catch(() => null);
  abtests2Req = { at: Date.now(), p };
  void p.then((v) => { if (!v && abtests2Req?.p === p) abtests2Req = null; });
  return p;
}
/* One rule for "ended" / "running", used by the header and both lists, so
   the count always matches what the lists show (owner 12/03/2026: "why does
   it show 2 tests active if we ended them?"). */
function abState(x: Pick<Abtests2, "dep" | "comp" | "words" | "soon" | "still" | "reply" | "pick" | "email" | "rebook" | "lfu" | "price" | "trust" | "later" | "winback" | "times">) {
  const depEnded = !!(x.dep?.since && x.dep.endedAt);
  const compEnded = !!(x.comp?.ended && x.comp.a.sent + x.comp.b.sent > 0);
  /* "Next available times" ended 12/07/2026: its row sits in the Ended box.
     A failed read still shows its "not available" card under Active. */
  const soonEnded = !!(x.soon && !("error" in x.soon) && x.soon.endedAt);
  /* "Finish your booking" text ended 12/11/2026 (text won, now for everyone). */
  const pickEnded = !!(x.pick && typeof x.pick === "object" && !("error" in (x.pick as object)) && (x.pick as { endedAt?: string }).endedAt);
  /* Your-time-has-passed text switched off 12/19/2026 (row in the Ended box). */
  const rebookEnded = !!(x.rebook && typeof x.rebook === "object" && !("error" in (x.rebook as object)) && (x.rebook as { endedAt?: string }).endedAt);
  /* Price on the booking page ended by the owner 01/01/2027 (price shown kept). */
  const priceEnded = !!(x.price && typeof x.price === "object" && !("error" in (x.price as object)) && !(x.price as { on?: boolean }).on && (x.price as { endedAt?: string | null }).endedAt && (x.price as { kept?: string | null }).kept === "p");
  /* First reply test ended by the owner 01/01/2027 (old reply kept). */
  const replyEnded = !!(x.reply && typeof x.reply === "object" && !("error" in (x.reply as object)) && (x.reply as { endedAt?: string }).endedAt);
  const on = (v: unknown) => (v && typeof v === "object" && !("error" in (v as object)) ? 1 : 0);
  return {
    priceEnded,
    replyEnded,
    depEnded,
    compEnded,
    soonEnded,
    pickEnded,
    rebookEnded,
    running: (x.words ? 1 : 0) + (x.soon && !soonEnded ? 1 : 0) + (x.still ? 1 : 0) + (x.reply && !replyEnded ? 1 : 0) + (x.pick && !pickEnded ? 1 : 0) + (x.email ? 1 : 0) + (x.rebook && !rebookEnded ? 1 : 0) + ((x.later as { on?: boolean } | undefined)?.on ? 1 : 0) + ((x.winback as { studiosOn?: number } | undefined)?.studiosOn ? 1 : 0) + on(x.times) + (x.lfu ? 1 : 0) + ((x.price as { on?: boolean } | undefined)?.on ? 1 : 0) + ((x.trust as { on?: boolean } | undefined)?.on ? 1 : 0) + (x.dep && !depEnded ? 1 : 0) + (x.comp && !compEnded ? 1 : 0),
    ended: (depEnded ? 1 : 0) + (compEnded ? 1 : 0) + (soonEnded ? 1 : 0) + (pickEnded ? 1 : 0) + (rebookEnded ? 1 : 0) + (replyEnded ? 1 : 0) + (priceEnded ? 1 : 0) + 1 /* deposit vs reservation fee word, 12/20 */,
  };
}

function B2cTestsDropdown({ active, ended, endedCount, clientTests }: { active: React.ReactNode; ended: React.ReactNode; endedCount: number; clientTests: number }) {
  const [open, setOpen] = useState(false);
  // undefined = still reading, null = the read failed (opening the list tries again).
  const [t, setT] = useState<Abtests2 | null | undefined>(undefined);
  useEffect(() => { void loadAbtests2().then(setT); }, [open]);
  /* endedCount = the 6 page tests that ended before 11/22 (scarcity,
     Instagram grid, shorter survey, calendar urgency, deposit-ask wording,
     phone bar); the AI tests add themselves from their own end dates. */
  const s = t ? abState(t) : null;
  return (
    <div className="mb-4 border border-[#e4ebf2] rounded-xl bg-white">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-2 px-4 py-2.5 text-left">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 B2C A/B tests</span>
        <span className="text-xs text-[#697a91]">
          {s ? `${s.running} fleet${clientTests > 0 ? ` + ${clientTests} client` : ""} active · ${endedCount + s.ended} ended` : t === null ? "numbers not available right now — open to try again" : "…"}
        </span>
        <span className="ml-auto text-[#697a91] text-xs">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="px-4 pb-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#15803d] mt-1 mb-2">Active</div>
          {active}
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#697a91] mt-3 mb-2">Ended</div>
          <div className="border border-[#e4ebf2] rounded-xl bg-[#fbfcfd]">{ended}</div>
        </div>
      )}
    </div>
  );
}

/* All B2B (agency funnel) A/B tests behind ONE collapsed row, right under
   the B2C one (owner, 12/01/2026: "build the box in the Funnels main tab so
   I can track the numbers from there, like the B2C A/B tests"). Active =
   the running test, read when the box opens. Ended tests stay listed and
   each reads its final numbers on click — every read asks GHL about each
   lead, so they never all load at once. Replaces the old box that sat at
   the bottom of the B2B section. */
type B2bTest = { id: number; name: string; status: string; startedAt: string; endedAt: string | null; visitors: number };
const usDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" }) : "";
function B2bTestsDropdown({ funnels }: { funnels: Funnel[] }) {
  const [open, setOpen] = useState(false);
  const [tests, setTests] = useState<Record<string, B2bTest[]> | null>(null);
  /* A failed list read must never look like "no test running". */
  const [listErr, setListErr] = useState(false);
  /* Results per test, keyed "<slug>:<id>"; "error" = could not read. */
  const [results, setResults] = useState<Record<string, AbResult | "error">>({});
  const [openEnded, setOpenEnded] = useState<Set<string>>(new Set());
  /* One read per test at a time: each read asks GHL about every lead, so a
     second click while one is running waits for it instead of doubling the
     load (and a slow old answer can't overwrite a newer one). */
  const inFlight = useRef<Set<string>>(new Set());
  const slugs = funnels.map((f) => f.slug).join(",");
  const load = useCallback(async (slug: string, id: number) => {
    const key = `${slug}:${id}`;
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    setResults((m) => { const n = { ...m }; delete n[key]; return n; });
    try {
      const r = await fetch(`/api/onebox/ab?slug=${encodeURIComponent(slug)}&exp=${id}`);
      const j = (await r.json()) as AbResult;
      setResults((m) => ({ ...m, [key]: r.ok && j.experiment?.id === id ? j : "error" }));
    } catch { setResults((m) => ({ ...m, [key]: "error" })); }
    finally { inFlight.current.delete(key); }
  }, []);
  /* The list of tests (cheap, database only) is read on load and again on
     every open, so a test started or stopped since is shown right; then the
     running test's numbers are read fresh. */
  const refresh = useCallback(async (withNumbers: boolean) => {
    const pairs = await Promise.all(slugs.split(",").filter(Boolean).map(async (slug) => {
      try {
        const r = await fetch(`/api/onebox/ab?slug=${encodeURIComponent(slug)}&list=1`);
        const j = await r.json();
        return r.ok && Array.isArray(j.experiments) ? ([slug, j.experiments as B2bTest[]] as const) : null;
      } catch { return null; }
    }));
    const ok = pairs.filter((x): x is readonly [string, B2bTest[]] => x !== null);
    setListErr(ok.length < pairs.length);
    if (ok.length < pairs.length) return;
    const next = Object.fromEntries(ok);
    setTests(next);
    if (withNumbers) for (const [slug, ts] of ok) for (const t of ts) if (t.status === "running") void load(slug, t.id);
  }, [slugs, load]);
  useEffect(() => { void refresh(false); }, [refresh]);
  const all = funnels.flatMap((f) => (tests?.[f.slug] ?? []).map((t) => ({ f, t })));
  const active = all.filter(({ t }) => t.status === "running");
  const ended = all.filter(({ t }) => t.status !== "running");
  const many = funnels.length > 1;
  const body = (f: Funnel, t: B2bTest) => {
    const res = results[`${f.slug}:${t.id}`];
    if (res === "error") return (
      <div className="mt-2 text-[11px] text-[#b42318]">
        Could not read the numbers. <button onClick={() => void load(f.slug, t.id)} className="underline">Try again</button>
      </div>
    );
    return <B2BSplitTable rows={[f]} ab={res ? { [f.slug]: res } : {}} />;
  };
  return (
    <div className="mb-4 border border-[#9fd8d4] rounded-xl bg-white">
      <button onClick={() => { const o = !open; setOpen(o); if (o) void refresh(true); }} className="w-full flex items-center gap-2 px-4 py-2.5 text-left">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 B2B A/B tests</span>
        <span className="text-xs text-[#697a91]">
          {tests ? `${active.length} active · ${ended.length} ended` : listErr ? "could not read" : "…"}
        </span>
        <span className="ml-auto text-[#697a91] text-xs">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="px-4 pb-3">
          {listErr && (
            <div className="mt-1 mb-2 text-[11px] text-[#b42318]">
              Could not read the list of tests{tests ? " — showing the last one read" : ""}.{" "}
              <button onClick={() => void refresh(true)} className="underline">Try again</button>
            </div>
          )}
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#15803d] mt-1 mb-2">Active</div>
          {!tests ? (
            listErr ? null : <div className="text-xs text-[#697a91]"><Loader2 className="w-3.5 h-3.5 animate-spin inline" /></div>
          ) : active.length === 0 ? (
            <div className="text-xs text-[#697a91]">No B2B test is running right now.</div>
          ) : active.map(({ f, t }) => (
            <div key={`${f.slug}:${t.id}`} className="mb-3 border border-[#e4ebf2] rounded-xl p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="w-2 h-2 rounded-full bg-[#0e9c9c] animate-pulse" />
                <span className="font-medium text-[#1c2b3a]">{t.name}</span>
                {many && <span className="text-[#697a91]">· {f.clientName || f.slug}</span>}
                <span className="text-[#697a91]">· since {usDate(t.startedAt)}</span>
              </div>
              {body(f, t)}
            </div>
          ))}
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#697a91] mt-3 mb-2">Ended</div>
          {!tests ? null : ended.length === 0 ? (
            <div className="text-xs text-[#697a91]">No ended B2B tests yet.</div>
          ) : (
            <div className="border border-[#e4ebf2] rounded-xl bg-[#fbfcfd]">
              {ended.map(({ f, t }, i) => {
                const key = `${f.slug}:${t.id}`;
                const isOpen = openEnded.has(key);
                return (
                  <div key={key} className={cn("px-3 py-2", i > 0 && "border-t border-[#eef2f6]")}>
                    <button
                      onClick={() => {
                        setOpenEnded((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
                        if (!isOpen && !results[key]) void load(f.slug, t.id);
                      }}
                      className="w-full flex flex-wrap items-center gap-2 text-xs text-left">
                      <span className="font-medium text-[#1c2b3a]">{t.name}</span>
                      {many && <span className="text-[#697a91]">· {f.clientName || f.slug}</span>}
                      <span className="text-[#697a91]">· {usDate(t.startedAt)} – {usDate(t.endedAt)}</span>
                      <span className="ml-auto text-[#697a91]">{isOpen ? "▲" : "▼"}</span>
                    </button>
                    {isOpen && (
                      <>
                        {body(f, t)}
                        <p className="mt-1 text-[10px] text-[#697a91]">
                          Visitors and leads count only between the test&apos;s start and end. Calls, demos and closes
                          from those leads count even when they happened later.
                        </p>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* The two text tests of the pay-step study (12/06/2026), as sent by
   /api/onebox/abtests2 (src/lib/still-sms.ts, src/lib/time-reply.ts). */
type StillBox = { enrolled: number; pending: number; decided: number; sent: number; paid: number; clicked: number; matured: { decided: number; paid: number }; paidPct: number | null };
type ReplyBox = { tagged: number; answered: number; counted: number; paid: number; gotNewText: number; clicked: number; matured: { counted: number; paid: number }; paidPct: number | null };

function Ab2TestCards({ show = "active" }: { show?: "active" | "ended" } = {}) {
  type Side = { leads: number; picked: number; paid: number };
  type Pair = { a: Side; b: Side; since?: string; visitorsPerArm?: number };
  type DepSide = { picked: number; pagePaid: number; reached: number; paid: number };
  type CompSide = { sent: number; replied: number; happy: number; putdown: number; booked: number; paid: number };
  type WordsSide = { leads: number; mature: number; booked: number; paid: number; paidSoFar: number };
  type Words = { since: string; a: WordsSide; b: WordsSide; studios: number; checked: number; wrong: number; noPhone: number; lopsided: { side: "A" | "B"; n: number; of: number } | null; gap: { diff: number; lo: number; hi: number } | null };
  const [d, setD] = useState<{ since: string; started: boolean; visitorsPerArm?: number; scar?: Pair; shortq?: Pair & { until?: string }; offer?: Pair & { c?: Side; funnels?: number; until?: string }; igw?: Pair & { funnels?: number; until?: string }; dep?: { a: DepSide; b: DepSide; since: string; funnels?: number; endedAt?: string | null }; comp?: { a: CompSide; b: CompSide; since: string; fifty?: string; seventy?: string; fiftyAgain?: string; ended?: string; accounts?: number; checked: number; wrong: number; round1?: { a: CompSide; b: CompSide; since: string; until: string } }; words?: Words | { error: string }; soon?: (Pair & { since: string; endedAt?: string }) | { error: string }; pick?: Split | { error: string }; email?: Split | { error: string }; rebook?: Split | { error: string }; lfu?: Pilot | { error: string }; price?: PriceTest | { error: string }; trust?: TrustTest | { error: string }; later?: LaterTest | { error: string }; winback?: WinbackPilot | { error: string }; times?: TimesTest | { error: string }; still?: { since: string | null; sms: StillBox; hold: StillBox; ready: boolean } | { error: string }; reply?: { since: string | null; studios: number; new: ReplyBox; same: ReplyBox; endedAt?: string } | { error: string } } | null>(null);
  useEffect(() => {
    void loadAbtests2().then((j) => { if (j) setD(j as unknown as NonNullable<typeof d>); });
  }, []);
  if (!d) return null;
  if (!d.started) return (
    <div className="mb-4 border border-dashed border-[#cbd5e1] rounded-xl bg-white px-4 py-2.5 text-xs text-[#697a91]">
      🧪 Next tests queued — <b>calendar scarcity</b> (5 vs 3 slots shown) and <b>shorter survey</b> (commutable + aftercare questions dropped) start automatically on {new Date(d.since).toLocaleDateString()} and will report here.
    </div>
  );
  const payPct = (s: Side) => (s.picked > 0 ? Math.round((s.paid / s.picked) * 1000) / 10 : null);
  /* Each test has its own start (the short survey was re-cut mid-day on
     Oct 13), so visitors-per-arm comes from the pair when it carries one. */
  const leadPct = (s: Side, visitors?: number) => (visitors ? Math.round((s.leads / visitors) * 1000) / 10 : null);
  const pickPct = (s: Side) => (s.leads > 0 ? Math.round((s.picked / s.leads) * 1000) / 10 : null);
  const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
  /* Each card shows only the steps its test can move (owner, 10/17/2026):
     scarcity acts on the calendar, so it starts at the lead (lead → picked
     a time → paid); the shorter survey acts before the lead, so it starts
     at the visitor (visitors → leads, with the visitor → lead rate). */
  type Col = { h: string; v: (s: Side, visitors?: number) => string | number; bold?: boolean };
  const SCAR_COLS: Col[] = [
    { h: "Leads", v: (s) => s.leads },
    { h: "Picked a time", v: (s) => s.picked },
    { h: "Lead → picked", v: (s) => pct(pickPct(s)) },
    { h: "Paid", v: (s) => s.paid },
    { h: "Pay-through (paid ÷ picked)", v: (s) => pct(payPct(s)), bold: true },
  ];
  const SHORTQ_COLS: Col[] = [
    { h: "Visitors (est.)", v: (_s, vis) => (vis ? vis.toLocaleString("en-US") : "—") },
    { h: "Leads", v: (s) => s.leads },
    { h: "Visitor → lead", v: (s, vis) => pct(leadPct(s, vis)), bold: true },
    { h: "Picked a time", v: (s) => s.picked },
    { h: "Paid", v: (s) => s.paid },
  ];
  const per100 = (s: Side) => (s.leads > 0 ? Math.round((s.paid / s.leads) * 1000) / 10 : null);
  const URG_COLS: Col[] = [
    { h: "Leads", v: (s) => s.leads },
    { h: "Picked a time", v: (s) => s.picked },
    { h: "Lead → picked", v: (s) => pct(pickPct(s)) },
    { h: "Paid", v: (s) => s.paid },
    { h: "Paid per 100 leads", v: (s) => (per100(s) === null ? "—" : String(per100(s))), bold: true },
  ];
  const row = (name: string, note: string, s: Side, cols: Col[], visitors?: number) => (
    <tr className="border-t border-[#f0f4f8]">
      <td className="py-1.5 pr-2"><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
      {cols.map((c) => <td key={c.h} className={`py-1.5${c.bold ? " font-semibold" : ""}`}>{c.v(s, visitors)}</td>)}
    </tr>
  );
  const table = (title: string, p: Pair, cols: Col[], aNote: string, bNote: string, ended?: { until: string; verdict: string }) => (
    <div className={ended ? "border-t border-[#f0f4f8] first:border-t-0 px-4 py-2.5" : "mb-4 border border-[#e4ebf2] rounded-xl bg-white px-4 py-2.5"}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-sm font-medium text-[#1c2b3a]">{title}</span>
        <span className="text-xs text-[#697a91]">{ended ? "ENDED · " : "since "}{new Date(p.since ?? d.since).toLocaleDateString("en-US")}{ended && ` – ${new Date(ended.until).toLocaleDateString("en-US")}`}</span>
        {ended && <span className="text-[11px] font-semibold rounded-full border border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d] px-2 py-0.5">{ended.verdict}</span>}
      </div>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[#697a91]">
          <th className="py-1 font-medium">Side</th>
          {cols.map((c) => <th key={c.h} className="py-1 font-medium">{c.h}</th>)}
        </tr></thead>
        <tbody>
          {row("A — control", aNote, p.a, cols, p.visitorsPerArm ?? d.visitorsPerArm)}
          {row("B — variant", bNote, p.b, cols, p.visitorsPerArm ?? d.visitorsPerArm)}
        </tbody>
      </table>
    </div>
  );
  /* Scarcity ended 10/26/2026: the owner locked B (3 slots a day) on
     deposits — 74 from 2,069 leads vs 53 from 2,167 — so it lives in the
     Ended list with its final numbers (leads after 10/26 all carry scar:"b"
     and no longer count as a test). */
  const endedOlder = (<>
    {d.shortq && table("🧪 Shorter survey — all funnels, 50/50", d.shortq, SHORTQ_COLS, "Full survey (kept): area · had PMU · age · commutable · seriousness · aftercare kit", "Same survey minus the commutable + aftercare-kit questions (2 fewer taps)", { until: d.shortq.until ?? "2026-11-02T12:00:00Z", verdict: `A kept on every funnel — tie on deposits (A ${d.shortq.a.paid} · B ${d.shortq.b.paid}); commutable keeps far-away leads out` })}
    {d.offer && d.offer.since && (
      <div className="border-t border-[#f0f4f8] px-4 py-2.5">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-sm font-medium text-[#1c2b3a]">🧪 Calendar urgency — {d.offer.funnels ?? ""} funnels with a &ldquo;$ OFF&rdquo; offer, A vs C 50/50</span>
            <span className="text-xs text-[#697a91]">ENDED · {new Date(d.offer.since).toLocaleDateString("en-US")} – {new Date(d.offer.until ?? "2026-11-02T12:00:00Z").toLocaleDateString("en-US")}</span>
            <span className="text-[11px] font-semibold rounded-full border border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d] px-2 py-0.5">A kept — tie on deposits (A {d.offer.a.paid} · C {d.offer.c?.paid ?? 0}); &ldquo;Until Sunday&rdquo; retired</span>
          </div>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[#697a91]">
              <th className="py-1 font-medium">Side</th>
              {URG_COLS.map((c) => <th key={c.h} className="py-1 font-medium">{c.h}</th>)}
            </tr></thead>
            <tbody>
              {row("A — control", "Calendar page: \u201CBook Your Appointment NOW \u2014 to Claim $150 OFF\u201D (kept)", d.offer.a, URG_COLS)}
              {d.offer.c && row("C — first 5 + Until Sunday", "Same + \u201Cfor the First 5 Clients \u2014 Until Sunday\u201D (the coming Sunday, reset weekly)", d.offer.c, URG_COLS)}
            </tbody>
          </table>
        </div>)}
    {d.scar && table("🧪 Calendar scarcity — all funnels, 50/50", d.scar, SCAR_COLS, "Up to 5 open slots shown per day (the original)", "Up to 3 shown — \u201Conly 3 openings left\u201D", { until: "2026-10-26T12:00:00Z", verdict: "B locked on every funnel (74 vs 53 deposits)" })}
    {d.igw && d.igw.since && (
      <div className="mb-4 border border-[#e4ebf2] rounded-xl bg-white px-4 py-2.5">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-sm font-medium text-[#1c2b3a]">🧪 Instagram grid — {d.igw.funnels ?? ""} funnels, 50/50</span>
            <span className="text-xs text-[#697a91]">{new Date(d.igw.since).toLocaleDateString("en-US")} – {d.igw.until ? new Date(d.igw.until).toLocaleDateString("en-US") : ""}</span>
            <span className="rounded-full bg-[#eef2f7] px-2 py-0.5 text-[10px] font-semibold text-[#56678a]">ENDED · our grid for everyone, Elfsight out (owner, 10/26)</span>
          </div>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[#697a91]">
              <th className="py-1 font-medium">Side</th>
              {URG_COLS.map((c) => <th key={c.h} className="py-1 font-medium">{c.h}</th>)}
            </tr></thead>
            <tbody>
              {row("A — current widget", "The live Instagram widget as it is (Slider: 2 posts stacked, or Thumbnail Carousel: 1 post per screen)", d.igw.a, URG_COLS)}
              {row("B — grid 3 × 2", "Our own feed: profile header + 3 columns × 2 rows on phones, 6 posts at once (no Elfsight)", d.igw.b, URG_COLS)}
            </tbody>
          </table>
        </div>)}
  </>);
  /* Deposit ask (owner, 10/29/2026): the AI only speaks once a lead texts
     back, so the test is judged on leads who texted back BEFORE paying —
     paying right on the page isn't shown (owner, 10/29: not counted, so not needed). */
  const depPct = (s: DepSide) => (s.reached > 0 ? Math.round((s.paid / s.reached) * 1000) / 10 : null);
  const depRow = (name: string, note: string, s: DepSide) => (
    <tr className="border-t border-[#f0f4f8]">
      <td className="py-1.5 pr-2"><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
      <td className="py-1.5">{s.picked}</td>
      <td className="py-1.5">{s.reached}</td>
      <td className="py-1.5">{s.paid}</td>
      <td className="py-1.5 font-semibold">{pct(depPct(s))}</td>
    </tr>
  );
  // Round 1 of the photo-compliment test (B = "Omg I love this!!…", 11/11–11/13), kept as one history line.
  const r1 = d.comp?.round1;
  const r1Side = (s: CompSide) => `${s.sent} sent · ${s.happy} thanked · ${s.booked} booked · ${s.paid} paid`;
  const compRound1 = r1 && r1.a.sent + r1.b.sent > 0
    ? <div className="mt-1.5 text-[11px] text-[#8595a8]" title="Round 1 B line: “Omg I love this!! I can already picture your new Eyebrows, you’re going to be obsessed 😍”. Stopped 11/13: few thank-yous.">
        Round 1 ({new Date(r1.since).toLocaleDateString("en-US")}–{new Date(r1.until).toLocaleDateString("en-US")}, B = &ldquo;Omg I love this!!…&rdquo;): A {r1Side(r1.a)} &nbsp;|&nbsp; B {r1Side(r1.b)}
      </div>
    : null;
  /* AI sales words test (owner, 12/03/2026): half of new slay leads get
     "special offer / complimentary / investment", the other half today's
     words. Group = the lead's words-a / words-b tag; see src/lib/words-ab.ts.
     The API sends nothing until app_settings words_ab_start exists, so the
     card stays hidden until the test goes live. Deposit % counts only leads
     8+ days old (and read after their 8 days), so every lead has had her
     full 8 days to pay; it shows "—" until that side has 30 of them. */
  const w = d.words;
  const wRaw = (s: WordsSide) => (s.mature ? `${Math.round((s.paid / s.mature) * 1000) / 10}%` : "—");
  const wPct = (s: WordsSide) => (s.mature >= 30 ? wRaw(s) : "—");
  // "Clearly" needs the 95% range clear of zero AND 10+ paid in all: a few payments alone can swing it.
  const wPaidAll = w && !("error" in w) ? w.a.paid + w.b.paid : 0;
  const wSplit = w && !("error" in w)
    ? [w.wrong ? `${w.wrong} of ${w.checked} on the wrong side` : "", w.lopsided ? `${w.lopsided.side} has only ${w.lopsided.n} of ${w.lopsided.of} leads` : ""].filter(Boolean).join(" · ")
    : "";
  const wSigned = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`;
  const wordsCard = !w ? null
    : "error" in w
    ? <div className="mb-4 border border-dashed border-[#f5c2c7] rounded-xl bg-white px-4 py-2.5 text-xs text-[#b42318]" title={w.error}>🧪 <b>AI sales words test</b>: numbers not available right now, will retry.</div>
    : w.checked + w.noPhone === 0
    ? <div className="mb-4 border border-dashed border-[#cbd5e1] rounded-xl bg-white px-4 py-2.5 text-xs text-[#697a91]">🧪 <b>AI sales words test: &ldquo;special offer / complimentary / investment&rdquo; vs today&rsquo;s words</b> — 50/50 by phone since {usDate(w.since)}. Shows numbers once the first new lead is in the test.</div>
    : <div className="mb-4 border border-[#e4ebf2] rounded-xl bg-white px-4 py-2.5">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className="text-sm font-medium text-[#1c2b3a]" title="New slay leads only. The AI tags each new chat words-a or words-b by the phone's last digit (0–4 = B).">🧪 AI sales words test: &ldquo;special offer / complimentary / investment&rdquo; vs today&rsquo;s words — {w.studios} slay studios</span>
          <span className="text-xs text-[#697a91]">50/50 by phone since {usDate(w.since)}</span>
          <span className={`text-[11px] font-semibold rounded-full border px-2 py-0.5 ${wSplit ? "border-[#f5c2c7] bg-[#fdecee] text-[#b42318]" : "border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d]"}`}
            title="Each lead's words tag checked against her phone's last digit (0–4 = B, 5–9 = A), and, from 40 leads, the two sides checked for a close-to-even split">
            {wSplit ? `⚠ split check: ${wSplit}` : `✓ split check: ${w.checked} of ${w.checked} right`}
          </span>
        </div>
        <table className="w-full text-xs">
          <thead><tr className="text-left text-[#697a91]">
            <th className="py-1 font-medium">Side</th>
            <th className="py-1 font-medium" title={`New slay leads with this tag since the start${w.noPhone ? ` (${w.noPhone} with no phone left out)` : ""}`}>Leads</th>
            <th className="py-1 font-medium" title="Every lead on this side who has paid a deposit up to now, also leads younger than 8 days. This is an early count, not the fair percent: young leads still have time to pay.">Paid so far</th>
            <th className="py-1 font-medium" title="Leads who joined 8+ days ago and were checked after their 8 days ended (or already paid). Only these count in the next columns, so every lead had her full 8 days to pay.">8+ days old</th>
            <th className="py-1 font-medium" title="Of the 8+ day leads: booked or confirmed within 8 days (a booking the artist confirmed by hand counts here)">Booked (8+ days)</th>
            <th className="py-1 font-medium" title="Of the 8+ day leads: a real payment within 8 days — the appointment was confirmed after she joined and she has the &quot;fanbasis buyer&quot; tag">Paid (8+ days)</th>
            <th className="py-1 font-medium" title="Paid ÷ 8+ days old. Shows once that side has 30 leads 8+ days old.">Deposit %</th>
          </tr></thead>
          <tbody>
            {([["A — today's words", "\u201Cpromo\u201D, \u201Cfree\u201D, \u201Cprice\u201D (no change)", w.a], ["B — new words", "\u201Cspecial offer\u201D, \u201Ccomplimentary\u201D, \u201Cinvestment\u201D", w.b]] as [string, string, WordsSide][]).map(([name, note, s]) => (
              <tr key={name} className="border-t border-[#f0f4f8]">
                <td className="py-1.5 pr-2"><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
                <td className="py-1.5">{s.leads}</td>
                <td className="py-1.5 font-semibold text-[#1c2b3a]">{s.paidSoFar}</td>
                <td className="py-1.5">{s.mature}</td>
                <td className="py-1.5">{s.booked}</td>
                <td className="py-1.5">{s.paid}</td>
                <td className="py-1.5 font-semibold" title={s.mature && s.mature < 30 ? `${wRaw(s)} so far — fewer than 30 leads 8+ days old, too early to read` : undefined}>{wPct(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-1.5 text-[11px] text-[#8595a8]">
          {w.gap
            ? <>B vs A: <b className="text-[#475569]">{wSigned(w.gap.diff)} points</b> (95% range {wSigned(w.gap.lo)} to {wSigned(w.gap.hi)}) — {wPaidAll >= 10 && w.gap.lo > 0 ? "B clearly ahead" : wPaidAll >= 10 && w.gap.hi < 0 ? "B clearly behind" : "no clear difference yet"}</>
            : w.a.mature + w.b.mature === 0
            ? <>&ldquo;Paid so far&rdquo; counts every lead from day one. The fair Deposit % starts once leads are 8 days old ({usDate(new Date(Date.parse(w.since) + 8 * 86400_000).toISOString())}), so each lead had her full 8 days to pay.</>
            : <>Too few 8-day-old leads to compare yet (30 a side needed). &ldquo;Paid so far&rdquo; counts every lead from day one.</>}
        </div>
      </div>;
  /* Owner 12/03/2026: ended tests belong in the Ended list, not under Active.
     The deposit ask ended 11/22 and the photo compliment 12/03; each card is
     drawn as a plain row when it sits inside the shared Ended box. */
  const CARD = "mb-4 border border-[#e4ebf2] rounded-xl bg-white px-4 py-2.5";
  const ENDED_ROW = "border-t border-[#f0f4f8] first:border-t-0 px-4 py-2.5";
  const { depEnded, compEnded, soonEnded, pickEnded, rebookEnded, replyEnded, priceEnded } = abState(d);
  const depCard = d.dep && (d.dep.since
      ? <div className={depEnded ? ENDED_ROW : CARD}>
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-sm font-medium text-[#1c2b3a]">🧪 Deposit ask (AI) — {d.dep.funnels ?? "all"} funnels on the slay flow, 50/50 by phone</span>
            <span className="text-xs text-[#697a91]">{d.dep.endedAt ? `ENDED · ${usDate(d.dep.since)} – ${usDate(d.dep.endedAt)}` : `since ${new Date(d.dep.since).toLocaleDateString("en-US")}`}</span>
            {d.dep.endedAt && <span className="text-[11px] font-semibold rounded-full border border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d] px-2 py-0.5" title="Owner 11/22/2026: every lead gets the normal conversation (A). Leads already in B keep their chat. The numbers below are the final result.">A kept — paid A {d.dep.a.paid} · B {d.dep.b.paid}; all leads on A now</span>}
          </div>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[#697a91]">
              <th className="py-1 font-medium">Side</th>
              <th className="py-1 font-medium">Picked a time</th>
              <th className="py-1 font-medium">Texted back before paying</th>
              <th className="py-1 font-medium">Paid after</th>
              <th className="py-1 font-medium">Paid ÷ texted back</th>
            </tr></thead>
            <tbody>
              {depRow("A — control", "Today's AI conversation (asks about past PMU, the look, photos, then offers times)", d.dep.a)}
              {depRow("B — confirm + link", "The AI confirms the time they picked on the page and sends the reservation link in its first reply", d.dep.b)}
            </tbody>
          </table>
        </div>
      : <div className="mb-4 border border-dashed border-[#cbd5e1] rounded-xl bg-white px-4 py-2.5 text-xs text-[#697a91]">🧪 <b>Deposit ask (AI)</b> (A: today&rsquo;s conversation vs B: confirm the picked time + reservation link) — starts reporting with the first picker.</div>);
  const compCard = d.comp && (d.comp.a.sent + d.comp.b.sent > 0
      ? <div className={compEnded ? ENDED_ROW : CARD}>
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-sm font-medium text-[#1c2b3a]" title={d.comp.fiftyAgain
              ? `From ${new Date(d.comp.since).toLocaleDateString("en-US")} 40% got the new line (phone ends 0–3)${d.comp.fifty ? `, from ${new Date(d.comp.fifty).toLocaleDateString("en-US")} 50% (0–4)` : ""}${d.comp.seventy ? `, from ${new Date(d.comp.seventy).toLocaleDateString("en-US")} 70% (0–6)` : ""}, now 50% again (phone ends 0–4).`
              : d.comp.seventy
              ? `From ${new Date(d.comp.since).toLocaleDateString("en-US")} 40% got the new line (phone ends 0–3)${d.comp.fifty ? `, from ${new Date(d.comp.fifty).toLocaleDateString("en-US")} 50% (0–4)` : ""}, now 70% (phone ends 0–6).`
              : d.comp.fifty ? "Until then 40% got the new line (phone ends 0–3); now phone ends 0–4." : undefined}>🧪 Photo compliment (AI) — {d.comp.accounts ?? ""} slay accounts, {d.comp.fiftyAgain ? (d.comp.ended ? `50/50 by phone ${usDate(d.comp.fiftyAgain)} – ${usDate(d.comp.ended)}` : `50/50 by phone since ${new Date(d.comp.fiftyAgain).toLocaleDateString("en-US")} (phone ends 0–4 get the new line)`) : d.comp.seventy ? `70/30 by phone since ${new Date(d.comp.seventy).toLocaleDateString("en-US")} (phone ends 0–6 get the new line)` : d.comp.fifty ? `50/50 by phone since ${new Date(d.comp.fifty).toLocaleDateString("en-US")}` : "phone ends 0–3 get the new line"}</span>
            <span className="text-xs text-[#697a91]">{d.comp.ended ? `ENDED · ${usDate(d.comp.since)} – ${usDate(d.comp.ended)}` : `since ${new Date(d.comp.since).toLocaleDateString("en-US")}`}</span>
            <span className={`text-[11px] font-semibold rounded-full border px-2 py-0.5 ${d.comp.wrong ? "border-[#f5c2c7] bg-[#fdecee] text-[#b42318]" : "border-[#bfe3cd] bg-[#e7f6ec] text-[#15803d]"}`}
              title="The side each lead got (the AI's actual text) checked against her phone's last digit">
              {d.comp.wrong ? `⚠ split check: ${d.comp.wrong} of ${d.comp.checked} on the wrong side` : `✓ split check: ${d.comp.checked} of ${d.comp.checked} right`}
            </span>
            {/* Owner ended the test (12/03/2026): the numbers and the split check stop at the end, so this says why they no longer grow.
                Leads from before the end keep their 8 days, so Booked / Paid can still grow until then; the date shows on screen (a phone can't show the hover). */}
            {d.comp.ended && <span className="text-xs font-medium text-[#475569] bg-[#f1f5f9] rounded px-1.5 py-0.5" title="The owner ended the test: every lead now gets the new line (B). Only compliments sent before the end count here; leads from before the end still have their 8 days to book or pay.">Test ended {usDate(d.comp.ended)} — new line kept for everyone{Date.now() < Date.parse(d.comp.ended) + 8 * 86400_000 ? ` · deposits until ${usDate(new Date(Date.parse(d.comp.ended) + 8 * 86400_000).toISOString())} still count` : ""}</span>}
          </div>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[#697a91]">
              <th className="py-1 font-medium">Side</th>
              <th className="py-1 font-medium">Sent</th>
              <th className="py-1 font-medium" title="She texted back within a day">Replied</th>
              <th className="py-1 font-medium" title="Reply reads as thanks / happy (by keywords)">Happy</th>
              <th className="py-1 font-medium" title="Reply puts herself down: too old, eye bags, not me… (by keywords)">Put-down</th>
              <th className="py-1 font-medium" title="Booked or confirmed within 8 days (a booking the artist confirmed by hand counts here)">Booked</th>
              <th className="py-1 font-medium" title="A real payment within 8 days: the appointment was confirmed after the compliment and the lead has the &quot;fanbasis buyer&quot; tag. A booking confirmed by hand with no payment is not counted.">Paid</th>
              <th className="py-1 font-medium" title="Paid ÷ Sent. A lead has 8 days to pay, so recent leads can still add to it (same for both sides).">Deposit %</th>
            </tr></thead>
            <tbody>
              {([["A — old line", "\u201COmg you are so beautiful, I can\u2019t wait to slay your Eyebrows! 😍\u201D", d.comp.a], ["B — new line", "\u201COmg you\u2019re going to look so beautiful with your new Eyebrows, I can\u2019t wait! 😍\u201D", d.comp.b]] as [string, string, CompSide][]).map(([name, note, s]) => (
                <tr key={name} className="border-t border-[#f0f4f8]">
                  <td className="py-1.5 pr-2"><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
                  <td className="py-1.5">{s.sent}</td>
                  <td className="py-1.5">{s.replied}</td>
                  <td className="py-1.5">{s.happy}</td>
                  <td className="py-1.5">{s.putdown}</td>
                  <td className="py-1.5">{s.booked}</td>
                  <td className="py-1.5">{s.paid}</td>
                  <td className="py-1.5 font-semibold">{s.sent ? `${Math.round((s.paid / s.sent) * 1000) / 10}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {compRound1}
        </div>
      : <div className="mb-4 border border-dashed border-[#cbd5e1] rounded-xl bg-white px-4 py-2.5 text-xs text-[#697a91]">🧪 <b>Photo compliment (AI), round 2</b> (A: &ldquo;Omg you are so beautiful… slay…&rdquo; vs B: &ldquo;Omg you&rsquo;re going to look so beautiful…&rdquo;, phone ends 0–3) — starts reporting with the first compliment.{compRound1}</div>);
  // Newest ended first, then the older page tests.
  if (show === "ended") return (<>
    {priceEnded && d.price && <PriceTestCard price={d.price} />}
    {replyEnded && d.reply && !("error" in d.reply) && <ReplyEndedRow reply={d.reply} />}
    <FeeWordEndedRow />
    {rebookEnded && d.rebook && !("error" in d.rebook) && <RebookEndedRow rebook={d.rebook} />}
    {pickEnded && <PickEndedRow pick={d.pick as Split} />}
    {soonEnded && d.soon && !("error" in d.soon) && <SoonEndedRow soon={d.soon} />}
    {compEnded && compCard}
    {depEnded && depCard}
    {endedOlder}
  </>);
  /* "Next available times" (owner, 12/06/2026; A/B #5): side C shows the
     next 3 open times first, the full calendar behind one tap. Judged on
     paid per 100 leads. In-test funnels pay ~4 per 100 leads (the fleet's
     6.2 includes free booking + B2B, which are out), so a 20% lift needs
     about 10,000 leads a side — ~1,000 a side a week, ≈10 weeks. */
  const sn = d.soon;
  const soonCard = !sn || soonEnded ? null
    : "error" in sn
    ? <div className="mb-4 border border-dashed border-[#f5c2c7] rounded-xl bg-white px-4 py-2.5 text-xs text-[#b42318]" title={sn.error}>🧪 <b>Next available times test</b>: numbers not available right now, will retry.</div>
    : <div className="mb-4 border border-[#e4ebf2] rounded-xl bg-white px-4 py-2.5">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className="text-sm font-medium text-[#1c2b3a]">🧪 Next available times — booking page, 50/50</span>
          <span className="text-xs text-[#697a91]">since {new Date(sn.since).toLocaleDateString("en-US")}</span>
        </div>
        <table className="w-full text-xs">
          <thead><tr className="text-left text-[#697a91]">
            <th className="py-1 font-medium">Side</th>
            {URG_COLS.map((c) => <th key={c.h} className="py-1 font-medium">{c.h}</th>)}
          </tr></thead>
          <tbody>
            {row("A — today\u2019s calendar", "Month calendar + the chosen day\u2019s times (no change)", sn.a, URG_COLS)}
            {row("C — next 3 times first", "The next 3 open times first (one per open day); full calendar behind \u201CSee more dates & times\u201D", sn.b, URG_COLS)}
          </tbody>
        </table>
        <div className="mt-1.5 text-[11px] text-[#8595a8]">Judge on paid per 100 leads. A fair answer needs about 10,000 leads a side (≈10 weeks).</div>
      </div>;
  /* Next-day text (idea 1, live 12/06/2026): a lead who picked a time, did
     not pay and never answered gets ONE text 2–3 days later ("Still want
     {day} at {time}?"); the other half gets no text. Paid = a deposit within
     7 days of the moment her text was (or would have been) sent. */
  const TH = "py-1 font-medium", TD = "py-1.5";
  const day = (iso: string | null) => (iso ? `since ${new Date(iso).toLocaleDateString("en-US")}` : "");
  const tPct = (v: number | null) => (v == null ? "—" : `${v}%`);
  const st = d.still;
  const stillCard = !st ? null
    : "error" in st
    ? <div className="mb-4 border border-dashed border-[#f5c2c7] rounded-xl bg-white px-4 py-2.5 text-xs text-[#b42318]" title={st.error}>🧪 <b>Next-day text test</b>: numbers not available right now, will retry.</div>
    : <div className="mb-4 border border-[#e4ebf2] rounded-xl bg-white px-4 py-2.5">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className="text-sm font-medium text-[#1c2b3a]">🧪 Next-day text — &ldquo;Still want your time?&rdquo;, 50/50 by phone</span>
          <span className="text-xs text-[#697a91]">{day(st.since)}</span>
        </div>
        <table className="w-full text-xs">
          <thead><tr className="text-left text-[#697a91]">
            <th className={TH}>Side</th>
            <th className={TH} title="Leads who picked a time and did not pay, put on this side by their phone number">In the test</th>
            <th className={TH} title="Still inside the 2–3 day wait before the text moment">Waiting</th>
            <th className={TH} title="Reached the text moment: the text went out (A) or was held back (B)">Reached the text moment</th>
            <th className={TH} title="Opened the link in the text">Opened the link</th>
            <th className={TH} title="Paid a deposit within 7 days after the text moment">Paid after</th>
            <th className={TH} title="Paid ÷ reached the text moment, only leads whose 7 days are over. Shows once each side has 600 such leads and 40 payments in all.">Deposit %</th>
          </tr></thead>
          <tbody>
            {([["A — gets the text", "One text 2–3 days after her pick: “Still want {day} at {time}? It isn’t booked yet” + her pay link", st.sms, true], ["B — no text", "Nothing extra is sent (today’s way)", st.hold, false]] as [string, string, StillBox, boolean][]).map(([name, note, x, sms]) => (
              <tr key={name} className="border-t border-[#f0f4f8]">
                <td className={`${TD} pr-2`}><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
                <td className={TD}>{x.enrolled}</td>
                <td className={TD}>{x.pending}</td>
                <td className={TD} title={sms ? `${x.sent} texts sent` : undefined}>{x.decided}</td>
                <td className={TD}>{sms ? x.clicked : "—"}</td>
                <td className={TD}>{x.paid}</td>
                <td className={`${TD} font-semibold`}>{tPct(x.paidPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-1.5 text-[11px] text-[#8595a8]">
          {st.sms.decided + st.hold.decided === 0
            ? "No lead has reached the text moment yet: each one waits 2–3 days after her pick."
            : "Judge on paid after the text moment. A fair answer needs about 600 leads a side (about 6–8 weeks)."}
        </div>
      </div>;
  /* Time reply (idea 2, live 12/06/2026): a lead who picked a time and then
     answers the first text. Half get one text with her picked time + pay
     link, half get today's question. Counted = answered in the first hour
     and had not paid yet; paid = a deposit within 7 days of that answer. */
  const rp = d.reply;
  const replyCard = !rp || replyEnded ? null
    : "error" in rp
    ? <div className="mb-4 border border-dashed border-[#f5c2c7] rounded-xl bg-white px-4 py-2.5 text-xs text-[#b42318]" title={rp.error}>🧪 <b>First reply test</b>: numbers not available right now, will retry.</div>
    : <div className="mb-4 border border-[#e4ebf2] rounded-xl bg-white px-4 py-2.5">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className="text-sm font-medium text-[#1c2b3a]">🧪 First reply shows her time — {rp.studios} studios, 50/50 by phone</span>
          <span className="text-xs text-[#697a91]">{day(rp.since)}</span>
        </div>
        <table className="w-full text-xs">
          <thead><tr className="text-left text-[#697a91]">
            <th className={TH}>Side</th>
            <th className={TH} title="Leads who picked a time on the booking page, put on this side by their phone number">Picked a time</th>
            <th className={TH} title="Answered our first text within one hour of her pick and had not paid yet. Only these count.">Answered in 1 hour</th>
            <th className={TH} title="How many got the text with her time + pay link. Side B must stay at 0.">Got the new text</th>
            <th className={TH} title="Opened the link in the new text">Opened the link</th>
            <th className={TH} title="Paid a deposit within 7 days of her answer">Paid after</th>
            <th className={TH} title="Paid ÷ answered, only leads whose 7 days are over. Shows once that side has 100 such leads.">Deposit %</th>
          </tr></thead>
          <tbody>
            {([["A — today’s question", "“What made you reach out?” + photo ask (no change)", rp.same, false], ["B — her time + pay link", "“I see you picked {day} {time}. It isn’t booked yet. Finish your booking here” + her pay link", rp.new, true]] as [string, string, ReplyBox, boolean][]).map(([name, note, x, isNew]) => (
              <tr key={name} className="border-t border-[#f0f4f8]">
                <td className={`${TD} pr-2`}><b className="text-[#1c2b3a]">{name}</b><div className="text-[#8595a8] max-w-[380px]">{note}</div></td>
                <td className={TD}>{x.tagged}</td>
                <td className={TD}>{x.counted}</td>
                <td className={`${TD} ${!isNew && x.gotNewText > 0 ? "text-[#b42318] font-semibold" : ""}`}>{x.gotNewText}</td>
                <td className={TD}>{isNew ? x.clicked : "—"}</td>
                <td className={TD}>{x.paid}</td>
                <td className={`${TD} font-semibold`}>{tPct(x.paidPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-1.5 text-[11px] text-[#8595a8]">Judge on paid after her answer. Deposit % shows from 100 answered leads a side; a fair answer is expected around mid-February 2027.</div>
      </div>;
  const anyActive = !!wordsCard || !!soonCard || !!stillCard || !!replyCard || (!!d.pick && !pickEnded) || !!d.email || !!d.rebook || !!d.lfu || (!!depCard && !depEnded) || (!!compCard && !compEnded);
  return (<>
    {soonCard}
    {stillCard}
    {replyCard}
    {wordsCard}
    {d.price && !priceEnded && <PriceTestCard price={d.price} />}
    {d.trust && <TrustBoxTestCard trust={d.trust} />}
    {d.times && <TimesTestCard times={d.times} />}
    {d.later && <LaterLeadsCard later={d.later} />}
    {d.winback && <WinbackPilotCard winback={d.winback} />}
    <MoreActiveTestCards pick={d.pick} email={d.email} rebook={d.rebook} lfu={d.lfu} />
    {!depEnded && depCard}
    {!compEnded && compCard}
    {!anyActive && <div className="mb-3 text-xs text-[#697a91]">No AI test running right now.</div>}
  </>);
}

function TopbarTestCard({ bare }: { bare?: boolean } = {}) {
  type Side = { leads: number; picked: number; paid: number };
  const [d, setD] = useState<{ since: string; until?: string; ended?: boolean; winner?: "a" | "b"; visitorsPerArm?: number; a: Side; b: Side } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    fetch("/api/onebox/topbar").then(async (r) => { const j = await r.json(); if (r.ok) setD(j); }).catch(() => {});
  }, []);
  if (!d) return null;
  const total = d.a.leads + d.b.leads;
  const enough = total >= 200;
  const share = total > 0 ? Math.round((d.b.leads / total) * 1000) / 10 : null;
  /* Ended tests show the locked side (owner locked "b" on 10/17/2026). */
  const leader = d.ended ? (d.winner ?? null) : enough && d.a.leads !== d.b.leads ? (d.a.leads > d.b.leads ? "a" : "b") : null;
  const payPct = (s: Side) => (s.picked > 0 ? Math.round((s.paid / s.picked) * 1000) / 10 : null);
  const SIDES: { k: "a" | "b"; name: string; text: string }[] = [
    { k: "a", name: "A — phone bar shown", text: "“Call Us Today: …” stays at the top (trust)" },
    { k: "b", name: "B — phone bar hidden", text: "No call bar — the quiz sits higher on the first mobile screen (less friction)" },
  ];
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-US");
  return (
    <div className={bare ? "border-t border-[#f0f4f8] first:border-t-0" : "mb-4 border border-[#e4ebf2] rounded-xl bg-white"}>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-2 px-4 py-2.5 text-left">
        <span className="text-sm font-medium text-[#1c2b3a]">🧪 Phone-bar test — all funnels, 50/50</span>
        <span className="text-xs text-[#697a91]">{d.ended ? `ENDED · ${day(d.since)} – ${day(d.until ?? d.since)}` : `since ${day(d.since)}`}</span>
        <span className={cn("ml-auto text-xs font-semibold", leader ? "text-[#15803d]" : "text-[#697a91]")}>
          {d.ended
            ? `B won (surveys ${d.b.leads} vs ${d.a.leads} · deposits ${d.b.paid} vs ${d.a.paid}) — bar hidden on every funnel`
            : leader
            ? `${leader.toUpperCase()} is ahead — ${leader === "b" ? share : share === null ? "" : Math.round((100 - share) * 10) / 10}% of completed surveys`
            : `A ${d.a.leads} · B ${d.b.leads} completed surveys · too early to call`}
        </span>
        <span className="text-[#697a91] text-xs">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="px-4 pb-3">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[#697a91]">
              <th className="py-1 font-medium">Side</th>
              <th className="py-1 font-medium">Visitors (est.)</th>
              <th className="py-1 font-medium">Completed surveys</th>
              <th className="py-1 font-medium">Visitor → lead</th>
              <th className="py-1 font-medium">Picked a time</th><th className="py-1 font-medium">Paid deposit</th>
              <th className="py-1 font-medium">Pay-through</th>
            </tr></thead>
            <tbody>
              {SIDES.map((v) => {
                const sd = d[v.k]; const p = payPct(sd);
                const va = d.visitorsPerArm ?? null;
                const leadPct = va ? Math.round((sd.leads / va) * 1000) / 10 : null;
                return (
                  <tr key={v.k} className={cn("border-t border-[#f0f4f8]", leader === v.k && "bg-[#f0faf3]")}>
                    <td className="py-1.5 pr-2"><b className="text-[#1c2b3a]">{v.name}</b><div className="text-[#8595a8] max-w-[420px]">{v.text}</div></td>
                    <td className="py-1.5">{va ?? "—"}</td>
                    <td className="py-1.5 font-semibold">{sd.leads}{leader === v.k && " 🏆"}</td>
                    <td className="py-1.5 font-semibold">{leadPct === null ? "—" : `${leadPct}%`}</td>
                    <td className="py-1.5">{sd.picked}</td><td className="py-1.5">{sd.paid}</td>
                    <td className="py-1.5">{p === null ? "—" : `${p}%`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1.5 text-[11px] text-[#8595a8]">
            Visitors split 50/50 at page load, so more completed surveys on one side IS the result — a fair coin should land near 50%.
            Wait for at least ~200 total surveys before trusting a winner.
          </p>
        </div>
      )}
    </div>
  );
}

/* Start Setup for the agency's own B2B funnels (owner, 2026-09-29). None
   of the client-program fields apply — no V1/V2.3/V3, deposit, Commas
   product, prices, services, hours, owner or photos — and nothing lives
   in GHL custom values: the B2B page runs on extras.b2b alone (pixels,
   discovery calendar, survey tag, answer→field map). The conversions
   list says where each Meta event really fires, read from the code:
   onebox-b2b.js fires PageView only, and /api/onebox/submit + /book skip
   CAPI for B2B because the agency's GHL workflows send Lead/Schedule. */
const B2B_NOTE_KEYS = new Set(["area", "spots", "weekly", "start", "exp", "rev", "want", "edge", "program", "services", "browprice", "browflex", "lipprice", "lipflex", "instagram", "reviews"]);
function B2BSetup({ f, busy, checks, act, onToast }: {
  f: Funnel;
  busy: string | null;
  checks: HealthCheck[] | undefined;
  act: (action: string, slug: string, extra?: Record<string, string>) => Promise<boolean>;
  onToast: (m: string) => void;
}) {
  const b = f.b2b!;
  const [pixels, setPixels] = useState(b.pixelIds.join(", "));
  const [calendarId, setCalendarId] = useState(b.calendarId);
  const [tag, setTag] = useState(b.tag);
  const norm = (v: string) => v.split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean).join(",");
  const saving = busy === `extras:${f.slug}`;
  const save = () => {
    const extra: Record<string, string> = {};
    if (norm(pixels) !== b.pixelIds.join(",")) extra.b2bMetaPixelId = pixels;
    if (calendarId.trim() !== b.calendarId) extra.b2bCalendarId = calendarId.trim();
    if (tag.trim().toLowerCase() !== b.tag) extra.b2bTag = tag.trim();
    if (!Object.keys(extra).length) { onToast("Nothing changed"); return; }
    void act("extras", f.slug, extra);
  };
  const tagShown = b.tag || "b2b-onebox-survey";
  const inNote = b.unmappedKeys.filter((k) => B2B_NOTE_KEYS.has(k));
  const lost = b.unmappedKeys.filter((k) => !B2B_NOTE_KEYS.has(k));
  const events: { ev: string; where: string; how: string; fires: boolean | null }[] = [
    { ev: "PageView", where: "the funnel page", fires: b.pixelIds.length > 0,
      how: b.pixelIds.length ? `fbq on page load, on ${b.pixelIds.join(" + ")}` : "no pixel set — nothing fires" },
    { ev: "Lead", where: "agency GHL workflow", fires: null,
      how: `not fired by the page or our server — the workflow triggered by the tag "${tagShown}" sends it` },
    { ev: "Schedule", where: "agency GHL workflow", fires: null,
      how: `not fired by the page or our server — the appointment workflow on calendar ${b.calendarId || "(none)"} sends it` },
  ];
  const inputCls = "border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs";
  return (<>
    <p className="text-[11px] font-bold text-[#0b7f7f]">Step 1 &middot; B2B funnel settings</p>
    <p className="text-[10px] text-[#697a91]">
      Agency funnel &middot; <b>{b.variant === "pps" ? "Pay-per-appointment application" : "Standard application"}</b> &mdash; no V1/V2.3/V3 program, deposit, Commas product or client photos. These settings are saved on the funnel itself (not in GHL custom values).
    </p>
    <div className="grid md:grid-cols-2 gap-2">
      <label className="grid gap-0.5">
        <span className="text-[10px] font-medium text-[#697a91]">Meta pixel ID(s) — PageView fires on each; separate several with commas</span>
        <input value={pixels} onChange={(e) => setPixels(e.target.value)} placeholder="972935447018283" className={inputCls} />
      </label>
      <label className="grid gap-0.5">
        <span className="text-[10px] font-medium text-[#697a91]">Discovery-call calendar ID (GHL)</span>
        <input value={calendarId} onChange={(e) => setCalendarId(e.target.value)} className={inputCls} />
      </label>
      <label className="grid gap-0.5">
        <span className="text-[10px] font-medium text-[#697a91]">GHL survey tag (the agency&rsquo;s workflows trigger on it)</span>
        <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="b2b-onebox-survey" className={inputCls} />
      </label>
      <div className="grid gap-0.5 content-start">
        <span className="text-[10px] font-medium text-[#697a91]">Answers &rarr; GHL contact fields</span>
        <span className={cn("text-xs", b.unmappedKeys.length ? "text-[#c2410c]" : "text-[#15803d]")}>
          {b.answerKeys.length - b.unmappedKeys.length} of {b.answerKeys.length} mapped
          {inNote.length > 0 && <> &middot; no field for <b>{inNote.join(", ")}</b> (contact note only)</>}
          {lost.length > 0 && <> &middot; no field for <b>{lost.join(", ")}</b> (not stored in GHL)</>}
        </span>
      </div>
    </div>
    <button onClick={save} disabled={saving}
      className="justify-self-start text-xs rounded-lg px-3 py-2 text-white font-medium bg-[#0e9c9c] disabled:opacity-80 inline-flex items-center gap-1.5">
      {saving ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</> : "Save B2B settings"}
    </button>

    <div className="border-t border-[#eef2f6] pt-3 grid gap-1">
      <p className="text-[11px] font-bold text-[#0b7f7f]">Step 2 &middot; Conversions &mdash; where each Meta event fires</p>
      {events.map((e) => (
        <div key={e.ev} className="text-xs flex items-start gap-2">
          {e.fires === null ? <Info className="w-3.5 h-3.5 mt-px text-[#697a91] shrink-0" />
            : e.fires ? <Check className="w-3.5 h-3.5 mt-px text-[#15803d] shrink-0" /> : <X className="w-3.5 h-3.5 mt-px text-[#b91c1c] shrink-0" />}
          <span><b className="text-[#1c2b3a]">{e.ev}</b> <span className="text-[#697a91]">— {e.where}: {e.how}</span></span>
        </div>
      ))}
      <span className="text-[10px] text-[#697a91]">Lead and Schedule can&rsquo;t be checked from here — confirm them in Meta Events Manager for the pixel above.</span>
    </div>

    <div className="border-t border-[#eef2f6] pt-3 grid gap-1 justify-items-start">
      <p className="text-[11px] font-bold text-[#0b7f7f]">Step 3 &middot; Verify the setup</p>
      <button onClick={() => void act("health", f.slug)} disabled={busy === `health:${f.slug}`}
        className="text-xs border border-[#e4ebf2] rounded-lg px-3 py-2 hover:bg-white inline-flex items-center gap-1.5 bg-white font-medium">
        {busy === `health:${f.slug}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Stethoscope className="w-3.5 h-3.5" />}
        Run verification
      </button>
      {checks ? (
        <div className="w-full grid md:grid-cols-2 gap-1 mt-1">
          {checks.map((c) => (
            <div key={c.name} className="text-xs flex items-center gap-2">
              {c.manual ? <Info className="w-3.5 h-3.5 text-[#697a91] shrink-0" />
                : c.ok ? <Check className="w-3.5 h-3.5 text-[#15803d] shrink-0" /> : <X className="w-3.5 h-3.5 text-[#b91c1c] shrink-0" />}
              <span className="text-[#1c2b3a]">{c.name}</span>
              <span className="text-[#697a91]">— {c.note}</span>
            </div>
          ))}
        </div>
      ) : (
        <span className="text-[10px] text-[#697a91]">Every check should come back green before going live (the &#9432; ones are confirmed in Meta).</span>
      )}
    </div>

    <div className="border-t border-[#eef2f6] pt-3 grid gap-1 justify-items-start">
      <p className="text-[11px] font-bold text-[#0b7f7f]">Step 4 &middot; Go live</p>
      {f.status === "live" ? (
        <span className="text-xs font-medium text-[#15803d]">&#10004; This funnel is live</span>
      ) : (
        <button onClick={() => void act("status", f.slug, { status: "live" })} disabled={busy === `status:${f.slug}`}
          className="ob-golive text-xs rounded-lg px-3 py-2 border font-medium border-[#bfe3cd] text-[#15803d] bg-[#e7f6ec] hover:bg-[#d6f0df] disabled:opacity-40 inline-flex items-center gap-1.5">
          {busy === `status:${f.slug}` && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Go live
        </button>
      )}
    </div>
  </>);
}

export default function FunnelsPage() {
  const { role, loading: userLoading } = useUser();
  const [funnels, setFunnels] = useState<Funnel[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [health, setHealth] = useState<Record<string, HealthCheck[]>>({});
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ clientName: "", slug: "", locationId: "", oldFunnelUrl: "" });
  /* The slug follows the client name until the user types in the slug box
     themselves. It used to lock on the FIRST name typed, so renaming the
     client afterwards left a stranger's slug (Eye Select Beauty was
     created as "the-healing-design", 2026-09-19). */
  const [slugTouched, setSlugTouched] = useState(false);
  /* "Saved ✓" shown on the Save button itself for a moment after a
     successful write, so the confirmation is where the click happened. */
  const [savedFlash, setSavedFlash] = useState<string | null>(null);

  /* Which program the team is setting THIS funnel up as. Defaults to the
     Clients-sheet version when the panel opens; changing it only reshapes
     the form (fields shown + required stars) — the sheet stays the source
     of truth for the real program (owner, 2026-09-24). */
  const [setupVer, setSetupVer] = useState<"V1" | "V2.3" | "V3">("V3");
  /* Keys still empty when the team tried to switch this funnel to V3 —
     outlined in red in Start Setup until they are filled and saved. */
  const [v3Gap, setV3Gap] = useState<Record<string, string[]>>({});
  /* Which program a refused switch was aiming at — the Step-1 gap banner
     names it (a V2.3 refusal must not read "Can't switch to V3"). */
  const [gapVer, setGapVer] = useState<Record<string, string>>({});
  /* True only after the operator CLICKS a picker chip. The picker's seed
     collapses unknown sheet versions (V2, V2.2, blank …) to "V3", so an
     untouched picker must never be allowed to write that default through
     to the sheet on Go live (review, 2026-09-26). */
  const [setupVerPicked, setSetupVerPicked] = useState(false);
  const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  // Search line at the top — dozens of funnel boxes now (user, 2026-09-14).
  const [search, setSearch] = useState("");
  const [addNote, setAddNote] = useState<string | null>(null);
  const [surveyRows, setSurveyRows] = useState<SurveyRow[]>([]);
  const [surveyDirty, setSurveyDirty] = useState(false);
  const surveyDragIdx = useRef<number | null>(null);
  const [cvFor, setCvFor] = useState<string | null>(null);
  /* Read by saveProgram after an await: the panel may have been closed
     since the click, and a refused switch must reopen it to show the gaps. */
  const cvForRef = useRef<string | null>(null);
  useEffect(() => { cvForRef.current = cvFor; }, [cvFor]);
  /* Why Save didn't switch the program, shown right under the Save button
     (the page toast is far above Step 3 and fades in 4 s). */
  const [saveNote, setSaveNote] = useState<Record<string, string>>({});
  // Custom values GHL refused on the last save, per funnel (see act()).
  const lastRejected = useRef<Record<string, string[]>>({});
  const [leadsFor, setLeadsFor] = useState<string | null>(null);
  const [leadRows, setLeadRows] = useState<Record<string, LeadRow[]>>({});
  const [leadFilter, setLeadFilter] = useState<string>("all");
  const [leadsBusy, setLeadsBusy] = useState(false);
  const [cvForm, setCvForm] = useState<Record<string, string>>({});
  // Media buyer's per-card offer edits (their only editable field).
  const [offerDraft, setOfferDraft] = useState<Record<string, string>>({});
  // Media buyer's inline pixel editor (owner, 2026-10-02) — digits only.
  // Same dropdown of in-use pixels as Start Setup (owner, 2026-10-02);
  // "other" is per row because many cards are on screen at once.
  const [pixelDraft, setPixelDraft] = useState<Record<string, string>>({});
  const [pixelOtherRow, setPixelOtherRow] = useState<Record<string, boolean>>({});
  const [extrasForm, setExtrasForm] = useState({ fanbasisHtml: "", elfsightId: "", resultImgs: "", metaPixelId: "", oldFunnelUrl: "", ownerName: "" });
  /* Start Setup step 5 — redirect the ad link onto this funnel? The choice
     is saved on the funnel (extras.adRedirect); the verification result is
     per open panel and re-checked live each time. */
  const [redirectChoice, setRedirectChoice] = useState<"" | "yes" | "no">("");
  const [adUrlForm, setAdUrlForm] = useState("");
  /* Tick-boxes for the three GHL steps of the redirect SOP; Verify unlocks
     once all three are ticked (same pattern as the split-test SOP). The
     workflow tag step can't be machine-checked, so the box is the record. */
  const [sop5, setSop5] = useState({ renamed: false, redirect: false, workflow: false });
  const [redirectVerify, setRedirectVerify] = useState<{ loading?: boolean; error?: string; ok?: boolean; adUrl?: string; target?: string;
    checks?: { redirectLive: boolean; redirectNote: string; originalKept: boolean; originalNote: string } } | null>(null);
  const [pixelOther, setPixelOther] = useState(false);
  /* Pixels in use across all funnels. Shared ones (2+ funnels) are the
     agency's template pixels — named "PMU For all (A)", "(B)", … by how many
     funnels ride on them; a pixel used by one funnel is named after that
     client. */
  const pixelOptions = useMemo(() => {
    const use = new Map<string, { n: number; who: string }>();
    /* The agency's B2B pixels never belong on a client funnel, so B2B rows
       stay out of this list for everyone — they would also be counted as a
       "PMU For all" template pixel, since both B2B funnels share them
       (2026-09-29; earlier only non-admins were filtered, 2026-09-26). */
    for (const x of funnels.filter((y) => y.template !== "b2b")) {
      const id = (x.pixelId ?? "").replace(/\D/g, "");
      if (!id) continue;
      const u = use.get(id) ?? { n: 0, who: x.clientName };
      u.n += 1; use.set(id, u);
    }
    const shared = [...use.entries()].filter(([, u]) => u.n >= 2).sort((a, b) => b[1].n - a[1].n);
    const single = [...use.entries()].filter(([, u]) => u.n < 2).sort((a, b) => a[1].who.localeCompare(b[1].who));
    const out: { id: string; label: string }[] = [];
    shared.forEach(([id, u], i) => out.push({ id, label: `PMU For all (${String.fromCharCode(65 + i)}) — ${id} · ${u.n} funnels` }));
    single.forEach(([id, u]) => out.push({ id, label: `${u.who} — ${id}` }));
    return out;
  }, [funnels]);
  const pixelLabel = (id: string) => pixelOptions.find((o) => o.id === id)?.label ?? id;
  /* What the list shows: sorted B2C-first as before, narrowed by the search
     line; a coach never sees the agency's B2B funnel. */
  const visibleFunnels = useMemo(() => {
    const q = search.trim().toLowerCase();
    /* Everything one box can be found by (owner, 2026-09-26): the business
       name, the GHL sub-account (location) ID — the value the card's chip
       copies — the client owner's full name off the Clients Master row, and
       the slug. */
    const haystack = (f: Funnel) =>
      `${f.clientName} ${f.slug} ${f.locationId} ${f.program?.ownerName ?? ""}`.toLowerCase();
    return [...funnels]
      .filter((f) => role === "admin" || f.template !== "b2b")
      .filter((f) => !q || haystack(f).includes(q))
      .sort((a, b) =>
        programRank(a) - programRank(b) ||
        (B2B_ORDER[a.slug] ?? 9) - (B2B_ORDER[b.slug] ?? 9) ||
        Number(b.status === "live") - Number(a.status === "live") ||
        (a.clientName || a.slug).localeCompare(b.clientName || b.slug));
  }, [funnels, search, role]);
  const pixelChoice = (typed: string, current: string) =>
    pixelOther ? "__other" : !typed ? "__keep" : pixelOptions.some((o) => o.id === typed && typed !== current) ? typed : "__other";
  const [toast, setToast] = useState<string | null>(null);
  const [abFor, setAbFor] = useState<string | null>(null);
  const [abMode, setAbMode] = useState<"original" | "versions">("original");
  const [abB, setAbB] = useState({ label: "Version B", headline: "", sub: "", congrats: "", offer: "", bookingHead: "", depositHead: "" });
  const [ab, setAb] = useState<Record<string, AbResult>>({});
  const [abBusy, setAbBusy] = useState(false);
  const [endTest, setEndTest] = useState<{ slug: string; id: number } | null>(null);
  const [endChoice, setEndChoice] = useState<"onebox" | "original">("onebox");
  const [endVerify, setEndVerify] = useState<{ loading?: boolean; applicable?: boolean;
    redirectGone?: boolean; pageBack?: boolean; adUrl?: string; error?: string } | null>(null);
  const [sop, setSop] = useState({ renamed: false, redirect: false, values: false, workflow: false });
  const [abOrigUrl, setAbOrigUrl] = useState("");
  /* Which client the current SOP verification belongs to — the start
     button must never unlock from another card's passed check. */
  const [verifySlug, setVerifySlug] = useState<string | null>(null);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [startVerify, setStartVerify] = useState<{ loading?: boolean; ok?: boolean; adUrl?: string; namedRight?: boolean;
    checks?: { originalReady: boolean; originalNote: string; redirectLive: boolean; redirectNote: string;
      oneboxReady: boolean; oneboxNote: string };
    error?: string } | null>(null);

  /* The full-page spinner is for the FIRST load only. A refresh after a
     save used to swap the whole list for the spinner, which unmounted the
     open Start Setup panel and threw the page back to the top (user,
     2026-09-20). Background refreshes now update the list in place. */
  const loadedOnce = useRef(false);
  const load = useCallback(async (): Promise<Funnel[]> => {
    if (!loadedOnce.current) setLoading(true);
    try {
      const r = await fetch("/api/onebox/admin");
      const j = await r.json();
      const rows: Funnel[] = j.funnels ?? [];
      setFunnels(rows);
      loadedOnce.current = true;
      return rows;
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  /* Always-on performance overview (post-A/B): funnel-wide stats per
     live client for a 7/14/30-day window, no experiment required. 30 is
     the default — short windows leave low-traffic clients with 0 visitors
     and therefore no rates to show. */
  type StatRow = { slug: string; clientName: string; visitors: number; leads: number; leadRate: number | null;
    picked: number; pickRate: number | null; deposits: number; aiDeposits: number; spend: number | null; costPerBooking: number | null };
  const [statsOpen, setStatsOpen] = useState(false);
  const [statsWin, setStatsWin] = useState<StatsWindow>(30);
  const [stats, setStats] = useState<StatRow[] | null>(null);
  const [page1Map, setPage1Map] = useState<Record<string, number>>({});
  const [statsLoading, setStatsLoading] = useState(false);
  const loadStats = useCallback(async (win: StatsWindow) => {
    setStatsLoading(true);
    try {
      const r = await fetch(`/api/onebox/admin?stats=${win}`);
      const j = await r.json();
      setStats(j.stats ?? []);
      setPage1Map(j.page1 ?? {});
    } finally { setStatsLoading(false); }
  }, []);

  /* Optimizer inbox: data-backed flags per funnel, each waiting for an
     explicit approve or deny. A deny must carry a reason or a better idea —
     that's what keeps the same flag from coming straight back. */
  const [insights, setInsights] = useState<{ open: Insight[]; decided: Insight[] } | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [decideBusy, setDecideBusy] = useState<number | null>(null);
  const [denyFor, setDenyFor] = useState<number | null>(null);
  const [denyReason, setDenyReason] = useState("");
  const [denySuggestion, setDenySuggestion] = useState("");
  const [showDecided, setShowDecided] = useState(false);
  const [optimizerOpen, setOptimizerOpen] = useState(false); // closed by default (user, 2026-09-15)

  /* Program (V3/V2.3/V1) switcher — writes the Version column of the same
     Clients Master row the Clients tab edits, sheet write-back included,
     so the two tabs can never disagree. */
  const [progFor, setProgFor] = useState<string | null>(null);
  const [progBusy, setProgBusy] = useState<string | null>(null);
  /* Returns true when the client's program now matches newVersion (wrote
     it, or it already did) — false on a refused gate or a failed save, so
     Go live can stop instead of publishing a funnel on the wrong program
     (review, 2026-09-26). */
  const saveProgram = useCallback(async (f: Funnel, newVersion: string): Promise<boolean> => {
    if (!f.program) { setProgFor(null); return false; }
    if (newVersion === f.program.version) { setProgFor(null); return true; }
    /* V3 (and, lighter, V2.3) need data V1 never had. Refuse the switch
       while any of it is missing, open Start Setup on the full form and
       outline the gaps — the switch works once they are filled and saved
       (user, 2026-09-21; V2.3 added 2026-09-26). */
    if (/v3|v2\.3/i.test(newVersion)) {
      const missing = /v3/i.test(newVersion) ? v3Missing(f.cv) : v23Missing(f.cv);
      if (missing.length) {
        setV3Gap((g) => ({ ...g, [f.slug]: missing.map(([k]) => k) }));
        setGapVer((g) => ({ ...g, [f.slug]: newVersion }));
        /* Seed the picker with the program the operator just asked for —
           the form opening below must not show a stale choice whose stars
           (and a later Go live) belong to a different version. */
        setSetupVer(/v1/i.test(newVersion) ? "V1" : /v2\.3/i.test(newVersion) ? "V2.3" : "V3");
        setSetupVerPicked(true);
        setToast(`Can't switch to ${newVersion.replace(/[()]/g, "")} yet — fill in: ${missing.map(([, l]) => l).join(", ")} (Start Setup → Step 1 → full form), save, then try again`);
        setProgFor(null);
        if (cvForRef.current !== f.slug) {
          setCvFor(f.slug);
          setCvForm({ ...f.cv });
          setExtrasForm({ fanbasisHtml: "", elfsightId: "", resultImgs: "", metaPixelId: "", oldFunnelUrl: "", ownerName: "" }); setPixelOther(false);
          setSurveyRows(parseSurvey((f.cv.surveyRaw ?? "").trim() || DEFAULT_SURVEY_TEMPLATE));
          setSurveyDirty(false);
          setAbOrigUrl(f.oldFunnelUrl ? f.oldFunnelUrl.replace(/\/?$/, "") + "-ab-ghl" : "");
          setSop({ renamed: false, redirect: false, values: false, workflow: false });
          setStartVerify(null);
          setRedirectChoice(f.adRedirect);
          setAdUrlForm(f.oldFunnelUrl || "");
          setRedirectVerify(null);
          setSop5({ renamed: false, redirect: false, workflow: false });
        }
        // The full form is always visible in Step 1 now — nothing to unfold.
        return false;
      }
    }
    setProgBusy(f.slug);
    try {
      const r = await fetch("/api/sync/clients_master", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rowNumber: f.program.sheetRow, rowData: { Version: newVersion }, columns: ["Version"] }),
      });
      const j = await r.json();
      if (!r.ok) { setToast(`Version save failed: ${j.error ?? r.status}`); return false; }
      setToast(j.sheetsUpdated
        ? `${f.clientName || f.slug}: Version → ${newVersion} — Clients sheet updated ✓`
        : `${f.clientName || f.slug}: Version → ${newVersion} (sheet write-back failed — check the Clients tab)`);
      setProgFor(null);
      setV3Gap((g) => ({ ...g, [f.slug]: [] }));
      await load();
      return true;
    } catch (e) {
      setToast(`Version save failed: ${String(e).slice(0, 80)}`);
      return false;
    } finally { setProgBusy(null); }
  }, [load]);
  const loadInsights = useCallback(async () => {
    try {
      const r = await fetch("/api/onebox/insights");
      const j = await r.json();
      if (!j.error) setInsights({ open: j.open ?? [], decided: j.decided ?? [] });
    } catch { /* panel just stays empty */ }
  }, []);
  useEffect(() => { void loadInsights(); }, [loadInsights]);
  const scanNow = useCallback(async () => {
    setScanBusy(true);
    try {
      const r = await fetch("/api/onebox/insights", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "scan" }),
      });
      const j = await r.json();
      if (j.error) { setToast(`Scan failed: ${j.error}`); return; }
      setToast(j.created ? `Scan done — ${j.created} new flag${j.created === 1 ? "" : "s"}` : "Scan done — nothing new to flag");
      await loadInsights();
    } finally { setScanBusy(false); }
  }, [loadInsights]);
  /* The inline A/B panel on the performance table: proposed copy when no
     test runs, live per-side numbers + keep-winner buttons while it does. */
  type AbPanel = {
    test: { expId: number; startedAt: string; visA: number; visB: number; leadsA: number; leadsB: number; rateA: number | null; rateB: number | null; override: Record<string, string> } | null;
    proposal: Record<string, string>;
    current: { headline: string; congrats: string };
  };
  const [abPanelFor, setAbPanelFor] = useState<string | null>(null);
  const [abPanel, setAbPanel] = useState<AbPanel | null>(null);
  const [abPanelBusy, setAbPanelBusy] = useState(false);
  const [abDraft, setAbDraft] = useState({ headline: "", congrats: "" });
  const openAbPanel = useCallback(async (slug: string) => {
    if (abPanelFor === slug) { setAbPanelFor(null); return; }
    setAbPanelFor(slug); setAbPanel(null); setAbPanelBusy(true);
    try {
      const r = await fetch("/api/onebox/insights", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "page1Panel", slug }),
      });
      const j = await r.json();
      if (j.error) { setToast(j.error); setAbPanelFor(null); return; }
      setAbPanel(j);
      setAbDraft({ headline: j.proposal?.headline ?? "", congrats: j.proposal?.congrats ?? "" });
    } finally { setAbPanelBusy(false); }
  }, [abPanelFor]);
  const startAbTest = useCallback(async (slug: string) => {
    setAbPanelBusy(true);
    try {
      const r = await fetch("/api/onebox/insights", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "page1Start", slug, ...abDraft }),
      });
      const j = await r.json();
      if (j.error) { setToast(`Start failed: ${j.error}`); return; }
      setToast("A/B test is live — half her visitors now see the new page");
      setAbPanelFor(null);
      await Promise.all([loadStats(statsWin), loadInsights(), load()]);
    } finally { setAbPanelBusy(false); }
  }, [abDraft, loadStats, statsWin, loadInsights, load]);
  const endAbTest = useCallback(async (expId: number, keep: "a" | "b") => {
    if (!window.confirm(keep === "b"
      ? "Keep the NEW page? Her funnel switches to the winning copy and the test ends."
      : "Keep her CURRENT page? The test ends and nothing changes on the funnel.")) return;
    setAbPanelBusy(true);
    try {
      const r = await fetch("/api/onebox/insights", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "page1End", expId, keep }),
      });
      const j = await r.json();
      if (j.error) { setToast(`Ending failed: ${j.error}`); return; }
      setToast(keep === "b" ? "New page applied — test ended, traffic back to 100%" : "Test ended — current page kept");
      setAbPanelFor(null);
      await Promise.all([loadStats(statsWin), load()]);
    } finally { setAbPanelBusy(false); }
  }, [loadStats, statsWin, load]);
  const decideInsight = useCallback(async (id: number, decision: "approve" | "deny", reason?: string, suggestion?: string) => {
    setDecideBusy(id);
    try {
      const r = await fetch("/api/onebox/insights", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decide", id, decision, reason, suggestion }),
      });
      const j = await r.json();
      if (j.error) { setToast(j.error); return; }
      // Approving records the decision — nothing runs by itself. Say so, or
      // the owner waits for a fix that is not coming (2026-09-12).
      setToast(decision === "approve" ? "Approved ✓ — noted as the plan. Nothing runs on its own: hand the fix to a coach, or ask Claude to do it." : "Denied — noted, I won't re-flag this for 3 weeks");
      setDenyFor(null); setDenyReason(""); setDenySuggestion("");
      await loadInsights();
    } finally { setDecideBusy(null); }
  }, [loadInsights]);

  /* Inline traffic editor. On a running test, saving weights is enough;
     on a paused one the weights only take effect once the test is resumed,
     so both happen in one click — and a resume the server refuses (the
     original URL redirecting back to us) surfaces its reason as the toast. */
  /* ✏️ Thank-you extras editor (owner, 11/25/2026): one funnel open at a time. */
  const [tyFor, setTyFor] = useState<string | null>(null);
  const [trafficFor, setTrafficFor] = useState<string | null>(null);
  const [trafficW, setTrafficW] = useState<Record<string, number>>({});
  const [trafficBusy, setTrafficBusy] = useState(false);
  const applyTraffic = useCallback(async (t: NonNullable<Funnel["traffic"]>, weights: Record<string, number>) => {
    setTrafficBusy(true);
    try {
      const r = await fetch("/api/onebox/ab", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "weights", id: t.expId, weights }),
      });
      if (!r.ok) { setToast("Saving traffic weights failed"); return; }
      if (t.status !== "running") {
        const r2 = await fetch("/api/onebox/ab", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "status", id: t.expId, status: "running" }),
        });
        const j2 = await r2.json().catch(() => ({} as { error?: string }));
        if (!r2.ok || j2.error) { setToast(j2.error ?? "Resuming the test failed"); return; }
      }
      setToast("Traffic updated — live immediately");
      setTrafficFor(null);
      await load();
    } finally { setTrafficBusy(false); }
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  /* Returns whether the API accepted the action — Go live must not lock
     in a program version for a status change that failed (review,
     2026-09-26). Callers that don't care keep ignoring it. */
  async function act(action: string, slug: string, extra: Record<string, string> = {}): Promise<boolean> {
    setBusy(`${action}:${slug}`);
    try {
      const r = await fetch("/api/onebox/admin", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, slug, ...extra }),
      });
      const j = await r.json();
      if (action === "cvs" || action === "extras") lastRejected.current[slug] = Array.isArray(j.failed) ? j.failed : [];
      if (action === "health") setHealth((h) => ({ ...h, [slug]: j.checks ?? [] }));
      else if (j.error) setToast(`Error: ${j.error}`);
      else if (Array.isArray(j.failed) && j.failed.length) setToast(`Saved, but GHL rejected: ${j.failed.join(", ")}`);
      else if (j.frozenNote) setToast(j.frozenNote);
      else setToast((action === "resync" ? `Synced from GHL ✓${j.pixelNote ? ` · ${j.pixelNote}` : ""}${j.photoNote ? ` · ${j.photoNote}` : ""}${j.surveyNote ? ` · ${j.surveyNote}` : ""}` : j.depositUrlNote ? `Saved ✓ · ${j.depositUrlNote}` : "Saved ✓") + (j.mediaNote ? ` · ${j.mediaNote}` : ""));
      if (!j.error && (action === "cvs" || action === "extras")) {
        setSavedFlash(slug);
        window.setTimeout(() => setSavedFlash((cur) => (cur === slug ? null : cur)), 2500);
      }
      if (action !== "health") {
        const fresh = await load();
        /* The Start Setup form snapshots f.cv when the panel opens, so a
           "Sync Custom Values From GHL" click used to update the DB and the
           card but leave the OPEN form's fields stale — the pulled values
           only appeared after closing and reopening Start Setup (Wholeness
           Wellness Spa, 2026-09-25). Re-seed the visible form from the
           freshly synced values. */
        if (action === "resync" && cvFor === slug) {
          const row = fresh.find((x) => x.slug === slug);
          if (row) {
            setCvForm({ ...row.cv });
            setSurveyRows(parseSurvey((row.cv.surveyRaw ?? "").trim() || DEFAULT_SURVEY_TEMPLATE));
            setSurveyDirty(false);
          }
        }
      }
      return !j.error;
    } catch {
      setToast("Network error — this change may not have gone through");
      return false;
    } finally { setBusy(null); }
  }

  /* Going live locks in the program picked in Start Setup (owner,
     2026-09-26: "whenever I set up a client as a V something and click Go
     Live, it has to stay on that status"). The version is settled BEFORE
     the status flips, so a refused gate never leaves a live funnel on the
     wrong program. Guards: only when the form is open for THIS funnel, and
     only when the sheet version is one of the three picker values OR the
     operator actually clicked a chip — the picker's seed collapses
     V2/V2.2/blank to "V3", and that leftover default must never write
     through (review, 2026-09-26). */
  async function goLive(f: Funnel): Promise<boolean> {
    if (cvFor === f.slug && f.program) {
      const target = `(${setupVer})`;
      const canonical = /^\((v1|v2\.3|v3)\)$/i.test(f.program.version.trim());
      if (target !== f.program.version && (canonical || setupVerPicked)) {
        if (!(await saveProgram(f, target))) return false; // gaps shown; funnel stays paused
      }
    }
    const ok = await act("status", f.slug, { status: "live" });
    if (ok && cvFor === f.slug && !f.program)
      setToast("Live ✓ — but no Clients-sheet row matches this client, so the program can't be saved there");
    return ok;
  }

  /* No Go live button on client funnels any more (owner, 12/05/2026):
     "Run checks" tests everything, the marks stay on the box, and the
     funnel goes live by itself once every line is ✓. A welcome-text test
     still waiting is checked once more by itself 3 minutes later. */
  const recheckTimers = useRef<Record<string, number>>({});
  async function runChecks(f: Funnel): Promise<void> {
    setBusy(`health:${f.slug}`);
    let j: { ok?: boolean; checks?: HealthCheck[]; error?: string } = {};
    try {
      const r = await fetch("/api/onebox/admin", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "health", slug: f.slug }),
      });
      j = await r.json();
    } catch {
      setToast("Network error — checks did not run");
      return;
    } finally { setBusy(null); }
    if (j.error) { setToast(`Error: ${j.error}`); return; }
    const checks = j.checks ?? [];
    setHealth((h) => ({ ...h, [f.slug]: checks }));
    const bad = checks.filter((c) => !c.ok);
    if (j.ok && f.status !== "live" && f.template !== "b2b") {
      if (await goLive(f)) setToast(bad.length ? "Live now — her calendar has few open days (✗ stays until she opens more)" : "Every check is ✓ — the funnel is live now");
      return;
    }
    if (!j.ok) {
      const waiting = bad.length > 0 && bad.every((c) => c.pending);
      setToast(waiting ? "Almost — waiting for the test lead's welcome text, checking again in 3 minutes"
        : `${bad.length} check${bad.length === 1 ? "" : "s"} to fix${f.status === "live" ? "" : " before it goes live"}`);
      if (bad.some((c) => c.pending)) {
        window.clearTimeout(recheckTimers.current[f.slug]);
        recheckTimers.current[f.slug] = window.setTimeout(() => { void runChecks(f); }, 3 * 60_000);
      }
    }
    void load();
  }

  const loadLeads = useCallback(async (slug: string) => {
    setLeadsBusy(true);
    try {
      const r = await fetch(`/api/onebox/leads?slug=${encodeURIComponent(slug)}`);
      const j = await r.json();
      setLeadRows((x) => ({ ...x, [slug]: j.leads ?? [] }));
    } finally { setLeadsBusy(false); }
  }, []);

  const loadAb = useCallback(async (slug: string) => {
    setAbBusy(true);
    try {
      const r = await fetch(`/api/onebox/ab?slug=${encodeURIComponent(slug)}`);
      const j = (await r.json()) as AbResult;
      setAb((x) => ({ ...x, [slug]: j }));
    } finally { setAbBusy(false); }
  }, []);

  async function abAct(slug: string, payload: Record<string, unknown>) {
    setAbBusy(true);
    try {
      const r = await fetch("/api/onebox/ab", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await r.json();
      if (j.error) setToast(`Error: ${j.error}`);
      else setToast("Saved ✓");
      await loadAb(slug);
    } finally { setAbBusy(false); }
  }

  // Fresh SOP + verification every time the split panel opens or switches mode.
  /* The SOP + verification live under Start Setup, while the start button
     sits under Split test — so a passed verification must SURVIVE closing
     one panel and opening the other. It resets only when the test mode
     flips or a Start Setup panel opens fresh (see the button handler). */
  useEffect(() => {
    setSop({ renamed: false, redirect: false, values: false, workflow: false });
    setStartVerify(null);
  }, [abMode]);

  async function verifyStart(slug: string) {
    const target = abOrigUrl.trim();
    setVerifySlug(slug);
    if (!target) { setToast("Add the original funnel URL first (under Start Setup)"); return; }
    setStartVerify({ loading: true });
    try {
      const r = await fetch("/api/onebox/ab", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verifyStart", slug, target }),
      });
      const j = await r.json();
      setStartVerify(j.error ? { error: j.error } : j);
    } catch {
      setStartVerify({ error: "network error — try again" });
    }
  }

  async function verifyRedirect(slug: string) {
    const adUrl = adUrlForm.trim();
    if (!adUrl) { setToast("Paste the ad link first (the GHL funnel URL running in the ads)"); return; }
    setRedirectVerify({ loading: true });
    try {
      const r = await fetch("/api/onebox/admin", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verifyRedirect", slug, adUrl }),
      });
      const j = await r.json();
      setRedirectVerify(j.error ? { error: j.error } : j);
      // A verified redirect also harvests a missing pixel from the original page.
      if (j.pixelNote) setToast(j.pixelNote);
      if (j.ok) {
        /* Ad clicks are already switching over: run the checks right away,
           so the funnel goes live as soon as everything is ✓. */
        const fresh = await load();
        const row = fresh.find((x) => x.slug === slug);
        if (row) void runChecks(row);
      }
    } catch {
      setRedirectVerify({ error: "network error — try again" });
    }
  }

  async function verifyRevert(id: number) {
    setEndVerify({ loading: true });
    try {
      const r = await fetch("/api/onebox/ab", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verifyRevert", id }),
      });
      const j = await r.json();
      setEndVerify(j.error ? { error: j.error } : j);
    } catch {
      setEndVerify({ error: "network error — try again" });
    }
  }

  async function addFunnel() {
    setBusy("add");
    setAddNote(null);
    try {
      const r = await fetch("/api/onebox/admin", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add", ...addForm }),
      });
      const j = await r.json();
      if (j.error) { setAddNote(`Error: ${j.error}`); return; }
      // Success needs no prose — the new funnel card appears in the list below.
      // One line when its Instagram pictures / Google reviews are being fetched, so an empty preview is no surprise.
      if (j.mediaNote) setToast(`Funnel added ✓ · ${j.mediaNote}`);
      setAddForm({ clientName: "", slug: "", locationId: "", oldFunnelUrl: "" });
      setSlugTouched(false);
      await load();
    } finally { setBusy(null); }
  }

  if (userLoading) return <div className="p-8 text-[#697a91]"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  if (role !== "admin" && role !== "editor" && role !== "media_buyer") return <div className="p-8 text-[#697a91]">Admins, coaches and media buyers only.</div>;
  /* A Client Success Coach sees the client funnels only — no Optimizer, no
     agency B2B funnel, no add/edit controls (the API refuses them anyway). */
  const isAdmin = role === "admin";
  /* Client Success Coaches ("editor") onboard clients too: they get
     Add client + Start Setup (with Save to GHL); everything that moves
     traffic or money stays admin-only. */
  const canEdit = isAdmin || role === "editor";
  /* The media buyer edits ONE thing: the funnel's offer (owner,
     2026-09-25). The API enforces the same limit server-side. */
  const isMediaBuyer = role === "media_buyer";
  /* Fleet traffic is not a coach's job: the "One-box performance — all
     clients" box is the only place on this tab that shows every client's
     traffic side by side and flags the drops (orange = 25%+ under the fleet
     average), and the owner asked that a Client Success Coach not see it
     (2026-09-26). Admins and the media buyer — whose work IS the traffic —
     keep it. Hidden also means its /api/onebox/admin?stats= fetch never
     happens for a coach, since only opening the box triggers it. */
  const seesFleetTraffic = isAdmin || isMediaBuyer;

  return (
    <div className="p-3 md:p-6 max-w-[1200px] mx-auto">
      {/* One line on a phone: compact title, buttons collapse to their icons. */}
      <div className="flex items-center justify-between gap-2 mb-3 flex-nowrap">
        <h1 className="text-base sm:text-lg font-semibold text-[#1c2b3a] truncate">🧪 One-Box Funnels</h1>
        <div className="flex gap-2 shrink-0">
          {/* Every client's booking page without filling the survey (owner, 10/28/2026). */}
          <a href="/funnels/previews" title="See every client's booking page or thank-you page" className="flex items-center gap-1.5 text-sm border border-[#e4ebf2] rounded-lg px-2.5 sm:px-3 py-1.5 hover:bg-[#f6f9fc]">
            👁 <span className="hidden sm:inline">Booking pages</span>
          </a>
          {isAdmin && (
            <a href="/funnels/timeline" title="Type a studio: her deposit rate and every change on her account" className="flex items-center gap-1.5 text-sm border border-[#e4ebf2] rounded-lg px-2.5 sm:px-3 py-1.5 hover:bg-[#f6f9fc]">
              🕒 <span className="hidden sm:inline">Timeline</span>
            </a>
          )}
          {/* Freeze button removed (owner, 12/18/2026: "you can remove that freeze button"). A page that is
              still locked links to the Freeze screen from its own badge, so it can be unlocked. */}
          <button onClick={() => void load()} title="Refresh" className="flex items-center gap-1.5 text-sm border border-[#e4ebf2] rounded-lg px-2.5 sm:px-3 py-1.5 hover:bg-[#f6f9fc]">
            <RefreshCw className={cn("w-4 h-4", loading && "animate-spin")} /> <span className="hidden sm:inline">Refresh</span>
          </button>
          {canEdit && (
            <button onClick={() => setShowAdd((s) => !s)} title="Add client" className="flex items-center gap-1.5 text-sm bg-[#0e9c9c] text-white rounded-lg px-2.5 sm:px-3 py-1.5 hover:bg-[#0b8383]">
              <Plus className="w-4 h-4" /> <span className="hidden sm:inline">Add client</span>
            </button>
          )}
        </div>
      </div>

      <div className="relative mb-3">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search a client — business name, owner's full name, sub-account ID or slug…"
          className="w-full pl-9 pr-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#1c2b3a] focus:outline-none focus:border-[#15B7AE]" />
      </div>

      {toast && <div className="mb-3 text-sm bg-[#e7f6ec] border border-[#bfe3cd] text-[#15803d] rounded-lg px-3 py-2">{toast}</div>}

      <IntakeReviewCards />
      {/* Owner 11/29/2026: the Instagram grid / slider, deposit reminder
          email and pick-time text cards are hidden from this tab (not needed
          day to day). Components kept in components/onboarding. */}
      {isAdmin && (
        <B2cTestsDropdown
          clientTests={funnels.filter((f) => f.abStatus === "running" && f.slug !== "demo-v3" && f.template !== "b2b").length}
          active={<>
            <Ab2TestCards />
          {funnels.some((f) => f.abStatus === "running" && f.slug !== "demo-v3" && f.template !== "b2b") && (
            <div className="mb-4 border border-[#d8b4fe] rounded-xl bg-white p-4">
              <button
                onClick={() => {
                  const open = !overviewOpen;
                  setOverviewOpen(open);
                  if (open) funnels.filter((f) => f.abStatus === "running" && f.slug !== "demo-v3" && f.template !== "b2b").forEach((f) => void loadAb(f.slug));
                }}
                className="w-full flex items-center gap-2 text-sm font-medium text-[#1c2b3a]">
                <span className="w-2 h-2 rounded-full bg-[#7c3aed] animate-pulse" />
                Split tests overview — all clients
                <span className="text-xs text-[#697a91]">
                  ({funnels.filter((f) => f.abStatus === "running" && f.slug !== "demo-v3" && f.template !== "b2b").length} running)
                </span>
                <span className="ml-auto text-[#697a91]">{overviewOpen ? "▲" : "▼"}</span>
              </button>
              {overviewOpen && (
                <SplitOverviewTable
                  rows={funnels.filter((f) => f.abStatus === "running" && f.slug !== "demo-v3" && f.template !== "b2b")}
                  ab={ab}
                  showTotals
                />
              )}
            </div>
          )}
          </>}
          ended={<>
            <Ab2TestCards show="ended" />
            <DeprowTestCard bare />
            <TopbarTestCard bare />
          </>}
          endedCount={6}
        />
      )}
      {isAdmin && funnels.some((f) => f.template === "b2b") && (
        <B2bTestsDropdown funnels={funnels.filter((f) => f.template === "b2b")} />
      )}

      {showAdd && (() => {
        /* One sub-account, one funnel: flag a location ID that already has
           a funnel the moment it is typed, before the API refuses it too
           (H3 Brows was created on Beauty Beyond Scars' ID by mistake —
           owner, 2026-09-28). */
        const typedLoc = addForm.locationId.trim();
        const locationTaken = typedLoc ? funnels.find((f) => f.locationId === typedLoc) : undefined;
        return (
        <div className="mb-4 border border-[#e4ebf2] rounded-xl p-4 bg-white">
          <div className="font-medium text-sm mb-3 text-[#1c2b3a]">Add a client funnel</div>
          <div className="grid md:grid-cols-2 gap-3">
            <input placeholder="Client / business name" value={addForm.clientName}
              onChange={(e) => setAddForm((f) => ({ ...f, clientName: e.target.value, slug: slugTouched && f.slug ? f.slug : slugify(e.target.value) }))}
              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-sm" />
            <input placeholder="Slug (URL path, e.g. pmu-by-ivan)" value={addForm.slug}
              onChange={(e) => { setSlugTouched(e.target.value.trim().length > 0); setAddForm((f) => ({ ...f, slug: e.target.value })); }}
              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-sm" />
            <div>
              <input placeholder="GHL sub-account (location) ID" value={addForm.locationId}
                onChange={(e) => setAddForm((f) => ({ ...f, locationId: e.target.value }))}
                aria-invalid={!!locationTaken && locationTaken.status === "live"}
                className={`w-full border rounded-lg px-3 py-2 text-sm ${locationTaken && locationTaken.status === "live" ? "border-[#e0908a] bg-[#fef3f2] text-[#b42318]" : locationTaken ? "border-[#fcd9a8] bg-[#fffbeb]" : "border-[#e4ebf2]"}`} />
              {locationTaken && locationTaken.status === "live" && (
                <div className="mt-1 text-xs text-[#b42318]">
                  ⚠ This location ID is already used by <b>{locationTaken.clientName}</b> (/{locationTaken.slug}, live). Each sub-account can have only one funnel — check the ID in GHL.
                </div>
              )}
              {locationTaken && locationTaken.status !== "live" && (
                <div className="mt-1 text-xs text-[#b45309]">
                  ♻️ Recycled sub-account: previously <b>{locationTaken.clientName}</b> (/{locationTaken.slug}, {locationTaken.status}). Creating will retire that old funnel and reuse the account.
                </div>
              )}
            </div>
            <input placeholder="Current funnel URL (for pixel harvest, optional)" value={addForm.oldFunnelUrl}
              onChange={(e) => setAddForm((f) => ({ ...f, oldFunnelUrl: e.target.value }))}
              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-sm" />
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button onClick={() => void addFunnel()} disabled={busy === "add" || (!!locationTaken && locationTaken.status === "live")}
              title={locationTaken ? `Location ID already used by ${locationTaken.clientName}` : undefined}
              className="flex items-center gap-1.5 text-sm bg-[#0e9c9c] text-white rounded-lg px-4 py-2 hover:bg-[#0b8383] disabled:opacity-50">
              {busy === "add" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create &amp; sync from GHL
            </button>
            {addNote && <span className={`text-xs ${addNote.startsWith("Error:") ? "text-[#b42318]" : "text-[#697a91]"}`}>{addNote}</span>}
          </div>
        </div>
        );
      })()}

      {loading ? (
        <div className="p-10 text-center text-[#697a91]"><Loader2 className="w-5 h-5 animate-spin inline" /></div>
      ) : funnels.length === 0 ? (
        <div className="p-10 text-center text-[#697a91] text-sm">No funnels yet — add the first client.</div>
      ) : (
        <div className="space-y-1.5">
          {seesFleetTraffic && funnels.some((f) => f.status === "live" && f.slug !== "demo-v3" && f.template !== "b2b") && (
            <div className="border border-[#bfe6e2] rounded-xl bg-white p-4">
              <button
                onClick={() => {
                  const open = !statsOpen;
                  setStatsOpen(open);
                  if (open && !stats) void loadStats(statsWin);
                }}
                className="w-full flex items-center gap-2 text-sm font-medium text-[#1c2b3a]">
                <span className="w-2 h-2 rounded-full bg-[#0e9c9c]" />
                One-box performance — all clients
                <span className="text-xs text-[#697a91]">
                  ({funnels.filter((f) => f.status === "live" && f.slug !== "demo-v3" && f.template !== "b2b").length} live)
                </span>
                <span className="ml-auto text-[#697a91]">{statsOpen ? "▲" : "▼"}</span>
              </button>
              {statsOpen && (
                <div className="mt-3">
                  <div className="flex items-center gap-1.5 mb-2">
                    {( [7, 14, 30, "since"] as const).map((w) => (
                      <button key={w}
                        onClick={() => { setStatsWin(w); void loadStats(w); }}
                        title={w === "since" ? "Only visits and leads after the database moved to the US (faster pages) — Sep 19, 2026. No ad spend for this window." : undefined}
                        className={cn("text-[11px] font-semibold rounded-md px-2.5 py-1 border",
                          statsWin === w ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "border-[#e4ebf2] text-[#697a91] hover:bg-[#f6f9fc]")}>
                        {w === "since" ? "Since US switch (Sep 19)" : `Last ${w} days`}
                      </button>
                    ))}
                    {statsLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#697a91]" />}
                  </div>
                  {stats && (() => {
                    /* Fleet benchmark = the all-clients rate; a cell sitting
                       25%+ under it turns orange — that's the bottleneck to
                       fix. Only flagged when the client's traffic is enough
                       for the average to predict 3+ of the event: deposits
                       are rare, and 0 deposits on 60 visitors is expectation,
                       not a bottleneck — orange everywhere would say nothing. */
                    const t = stats.reduce((acc, s) => ({
                      vis: acc.vis + s.visitors, leads: acc.leads + s.leads, picked: acc.picked + s.picked,
                      dep: acc.dep + s.deposits, ai: acc.ai + s.aiDeposits, spend: acc.spend + (s.spend ?? 0),
                    }), { vis: 0, leads: 0, picked: 0, dep: 0, ai: 0, spend: 0 });
                    /* Lead rate is per VISITOR; pick and the two deposit
                       rates are per LEAD (of the people who filled the survey). */
                    const bench = {
                      lead: t.vis ? (t.leads / t.vis) * 100 : 0,
                      pick: t.leads ? (t.picked / t.leads) * 100 : 0,
                      dep: t.leads ? (t.dep / t.leads) * 100 : 0,
                      ai: t.leads ? (t.ai / t.leads) * 100 : 0,
                    };
                    const low = (base: number, rate: number | null, avg: number) =>
                      rate != null && avg > 0 && base * (avg / 100) >= 3 && rate < 0.75 * avg;
                    const rateCell = (base: number, rate: number | null, avg: number, extraCls = "") => (
                      <td className={cn("py-1.5 pr-3", extraCls,
                        low(base, rate, avg) && "bg-[#fff3e6] text-[#c2410c] font-semibold")}
                        title={rate == null ? "nothing in this window yet — rates need data"
                          : low(base, rate, avg) ? `25%+ below the all-clients average (${avg.toFixed(1)}%) — likely bottleneck` : undefined}>
                        {rate != null ? `${rate}%` : "—"}
                      </td>
                    );
                    const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
                    return (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="text-[#697a91]">
                          <tr className="text-left">
                            <th className="py-1 pr-3 font-medium">Client</th>
                            <th className="py-1 pr-3 font-medium">Visitors</th>
                            <th className="py-1 pr-3 font-medium">Leads</th>
                            <th className="py-1 pr-3 font-medium">Lead rate</th>
                            <th className="py-1 pr-3 font-medium">Picked time</th>
                            <th className="py-1 pr-3 font-medium">Pick rate</th>
                            <th className="py-1 pr-3 font-medium">Deposits</th>
                            <th className="py-1 pr-3 font-medium">Deposit rate</th>
                            <th className="py-1 pr-3 font-medium">AI deposits</th>
                            <th className="py-1 pr-3 font-medium">AI dep. rate</th>
                            <th className="py-1 pr-3 font-medium">Spend</th>
                            <th className="py-1 pr-3 font-medium">Cost / booking</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stats.map((s) => (
                            <Fragment key={s.slug}>
                            <tr className="border-t border-[#eef2f6]">
                              <td className="py-1.5 pr-3 font-medium text-[#1c2b3a]">{s.clientName || s.slug}</td>
                              <td className="py-1.5 pr-3">{s.visitors}</td>
                              <td className="py-1.5 pr-3">{s.leads}</td>
                              <td className={cn("py-1.5 pr-3 whitespace-nowrap", low(s.visitors, s.leadRate, bench.lead) && "bg-[#fff3e6] text-[#c2410c] font-semibold")}
                                title={s.leadRate == null ? "nothing in this window yet — rates need data"
                                  : low(s.visitors, s.leadRate, bench.lead) ? `25%+ below the all-clients average (${bench.lead.toFixed(1)}%) — likely bottleneck` : undefined}>
                                {s.leadRate != null ? `${s.leadRate}%` : "—"}
                                {(low(s.visitors, s.leadRate, bench.lead) || page1Map[s.slug]) && (
                                  <button onClick={() => void openAbPanel(s.slug)}
                                    title={page1Map[s.slug] ? "An A/B test is running on her first page — click to see the live results" : "Test a better first page on this client: 50/50, only page 1 changes"}
                                    className={cn("ml-1.5 text-[10px] font-semibold rounded-md px-1.5 py-0.5 border align-middle",
                                      abPanelFor === s.slug ? "bg-[#7c3aed] text-white border-[#7c3aed]"
                                      : page1Map[s.slug] ? "bg-[#f3e8ff] text-[#7c3aed] border-[#d8b4fe] hover:bg-[#ead9fe]"
                                      : "bg-white text-[#7c3aed] border-[#d8b4fe] hover:bg-[#f3e8ff]")}>
                                    {page1Map[s.slug] ? "A/B test ⏳" : "Launch A/B test"}
                                  </button>
                                )}
                              </td>
                              <td className="py-1.5 pr-3">{s.picked}</td>
                              {rateCell(s.leads, pct(s.picked, s.leads), bench.pick)}
                              <td className="py-1.5 pr-3 font-semibold">{s.deposits}</td>
                              {rateCell(s.leads, pct(s.deposits, s.leads), bench.dep, "font-semibold")}
                              <td className="py-1.5 pr-3 text-[#7c3aed] font-medium">{s.aiDeposits}</td>
                              {rateCell(s.leads, pct(s.aiDeposits, s.leads), bench.ai, "text-[#7c3aed]")}
                              <td className="py-1.5 pr-3">{s.spend != null ? `$${s.spend}` : "—"}</td>
                              <td className="py-1.5 pr-3 font-semibold text-[#1c2b3a]">{s.costPerBooking != null ? `$${s.costPerBooking}` : "—"}</td>
                            </tr>
                            {abPanelFor === s.slug && (
                              <tr className="border-t border-[#eee]">
                                <td colSpan={12} className="py-2">
                                  <div className="border border-[#d8b4fe] rounded-lg bg-[#fdfbff] p-3 grid gap-2 text-xs">
                                    {abPanelBusy && !abPanel ? (
                                      <span className="text-[#697a91]"><Loader2 className="w-3.5 h-3.5 animate-spin inline" /> Loading…</span>
                                    ) : abPanel?.test ? (
                                      <>
                                        <b className="text-[#1c2b3a]">A/B test running since {new Date(abPanel.test.startedAt).toLocaleDateString()} — first page only, 50/50</b>
                                        <div className="grid sm:grid-cols-2 gap-2">
                                          <div className="border border-[#e4ebf2] rounded-lg bg-white p-2">
                                            <b>Current page</b>
                                            <a href={`https://book.pmu-care.com/s/${s.slug}?ob_v=a`} target="_blank" rel="noreferrer" className="ml-2 text-[10px] text-[#0e9c9c] hover:underline">view ↗</a>
                                            <div className="text-[#697a91] mt-0.5">{abPanel.test.visA} visitors · {abPanel.test.leadsA} leads · <b className="text-[#1c2b3a]">{abPanel.test.rateA ?? "—"}%</b> lead rate</div>
                                          </div>
                                          <div className="border border-[#d8b4fe] rounded-lg bg-white p-2">
                                            <b className="text-[#7c3aed]">New page</b>
                                            <a href={`https://book.pmu-care.com/s/${s.slug}?ob_v=b`} target="_blank" rel="noreferrer" className="ml-2 text-[10px] text-[#7c3aed] hover:underline">view ↗</a>
                                            <div className="text-[#697a91] mt-0.5">{abPanel.test.visB} visitors · {abPanel.test.leadsB} leads · <b className="text-[#1c2b3a]">{abPanel.test.rateB ?? "—"}%</b> lead rate</div>
                                            <div className="text-[10px] text-[#697a91] mt-1 italic">&ldquo;{abPanel.test.override.headline ?? ""}&rdquo;</div>
                                          </div>
                                        </div>
                                        <span className="text-[10px] text-[#697a91]">
                                          A verdict is solid from ~400 visitors per side (now {abPanel.test.visA} / {abPanel.test.visB}). End it whenever you&rsquo;re convinced:
                                        </span>
                                        <div className="flex flex-wrap gap-2">
                                          <button onClick={() => void endAbTest(abPanel.test!.expId, "b")} disabled={abPanelBusy}
                                            className="text-xs bg-[#0e9c9c] text-white rounded-md px-3 py-1 hover:bg-[#0b8383] disabled:opacity-50">
                                            Keep NEW page — end test
                                          </button>
                                          <button onClick={() => void endAbTest(abPanel.test!.expId, "a")} disabled={abPanelBusy}
                                            className="text-xs border border-[#e4ebf2] rounded-md px-3 py-1 hover:bg-white disabled:opacity-50">
                                            Keep CURRENT page — end test
                                          </button>
                                        </div>
                                      </>
                                    ) : abPanel ? (
                                      <>
                                        <b className="text-[#1c2b3a]">Test a better first page — edit the copy if you like, then start. Only page 1 changes; half her visitors see it.</b>
                                        <label className="grid gap-0.5">
                                          <span className="text-[10px] text-[#697a91]">Headline — now: <i>{abPanel.current.headline || "Fill Out Our Quiz To See If You Qualify (standard)"}</i></span>
                                          <input value={abDraft.headline} onChange={(e) => setAbDraft((x) => ({ ...x, headline: e.target.value }))}
                                            className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                                        </label>
                                        <label className="grid gap-0.5">
                                          <span className="text-[10px] text-[#697a91]">Offer line — now: <i>{abPanel.current.congrats || "Congrats on claiming [offer] All Permanent Makeup Packages! (standard)"}</i></span>
                                          <input value={abDraft.congrats} onChange={(e) => setAbDraft((x) => ({ ...x, congrats: e.target.value }))}
                                            className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                                        </label>
                                        <div>
                                          <button onClick={() => void startAbTest(s.slug)} disabled={abPanelBusy}
                                            className="text-xs bg-[#7c3aed] text-white rounded-md px-3 py-1.5 hover:bg-[#6d28d9] disabled:opacity-50 inline-flex items-center gap-1.5">
                                            {abPanelBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Approve — start the A/B test (50/50)
                                          </button>
                                        </div>
                                      </>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            )}
                            </Fragment>
                          ))}
                          <tr className="border-t-2 border-[#bfe6e2] bg-[#f7fdfc] font-semibold text-[#1c2b3a]">
                            <td className="py-1.5 pr-3">All clients</td>
                            <td className="py-1.5 pr-3">{t.vis}</td>
                            <td className="py-1.5 pr-3">{t.leads}</td>
                            <td className="py-1.5 pr-3">{t.vis ? `${bench.lead.toFixed(1)}%` : "—"}</td>
                            <td className="py-1.5 pr-3">{t.picked}</td>
                            <td className="py-1.5 pr-3">{t.leads ? `${bench.pick.toFixed(1)}%` : "—"}</td>
                            <td className="py-1.5 pr-3">{t.dep}</td>
                            <td className="py-1.5 pr-3">{t.leads ? `${bench.dep.toFixed(1)}%` : "—"}</td>
                            <td className="py-1.5 pr-3 text-[#7c3aed]">{t.ai}</td>
                            <td className="py-1.5 pr-3 text-[#7c3aed]">{t.leads ? `${bench.ai.toFixed(1)}%` : "—"}</td>
                            <td className="py-1.5 pr-3">{t.spend ? `$${t.spend.toFixed(2)}` : "—"}</td>
                            <td className="py-1.5 pr-3">{t.spend && t.picked ? `$${(t.spend / t.picked).toFixed(2)}` : "—"}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    );
                  })()}
                  <p className="mt-2 text-[10px] text-[#697a91]">
                    Funnel-wide numbers for every live one-box client (all traffic is one-box now).
                    Same counting rules as the old split tables: unique clients within 21 days, deposits =
                    paid on the funnel, AI deposits = collected by text afterwards. Lead rate is per visitor; Pick rate,
                    Deposit rate and AI dep. rate are per LEAD — of the people who filled the survey,
                    the share who picked a time / paid. <span className="bg-[#fff3e6] text-[#c2410c] font-semibold px-1 rounded">Orange</span> =
                    25%+ below the all-clients average — the likely bottleneck to look at. A cell only
                    qualifies once the client has enough traffic for the average to predict 3+ of that
                    event, so rare things (deposits) on small traffic don&rsquo;t cry wolf. Spend matches the ad account by the pinned owner name in
                    Extras (or the client name).
                  </p>
                </div>
              )}
            </div>
          )}
          {/* B2C on top; everything B2B sinks to the very bottom behind its
              own divider — the 99% of attention goes to the client funnels. */}
          {visibleFunnels.length === 0 && (
            <div className="p-6 text-center text-[#697a91] text-sm">No funnel matches “{search}”.</div>
          )}
          {visibleFunnels
            .map((f, i, arr) => (
            <Fragment key={f.slug}>
            {f.template !== "b2b" && (i === 0 || programSection(arr[i - 1]) !== programSection(f)) && (() => {
              /* The group heading is a program mark too, so it wears the
                 Clients-tab colours — V3 blue, V2.3 purple (owner,
                 2026-09-26). White-on-blue only reads as a filled pill, so
                 the label became one and the divider lines took the same
                 border colour. */
              const section = programSection(f);
              const line = { background: versionStyle(section).border };
              return (
              <div className={cn("flex items-center gap-3", i === 0 ? "pt-1" : "pt-3")}>
                <div className="h-px flex-1" style={line} />
                <span className="text-[11px] font-semibold tracking-wide rounded-full border px-2 py-0.5" style={vsStyle(section)}>
                  {section} ({arr.filter((x) => programSection(x) === section).length})
                </span>
                <div className="h-px flex-1" style={line} />
              </div>
              );
            })()}
            {/* The agency's own funnel and its split box: admins only. The API
                already withholds B2B rows from everyone else, so this branch is
                unreachable for them — said out loud here so a future change to
                the list filter can't quietly open it (owner, 2026-09-26). */}
            {isAdmin && f.template === "b2b" && (i === 0 || arr[i - 1].template !== "b2b") && (
              <>
                <div className="flex items-center gap-3 pt-8">
                  <div className="h-px flex-1 bg-[#9fd8d4]" />
                  <span className="text-[11px] font-semibold tracking-wide text-[#0b7f7f]">B2B — AGENCY FUNNEL</span>
                  <div className="h-px flex-1 bg-[#9fd8d4]" />
                </div>
                {/* The split-test box moved to the top of the tab, next to the B2C
                    tests (owner, 12/01/2026) — see B2bTestsDropdown. */}
              </>
            )}
            <div className="border border-[#e4ebf2] rounded-xl bg-white px-3 sm:px-4 py-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <div className="min-w-0">
                  {/* Phone (owner 12/02/2026): tighter gaps, short chip words, the
                      link without "https://", the sub-account chip hidden. */}
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span className="font-medium text-[#1c2b3a]">{f.clientName || f.slug}</span>
                    <span className={cn("text-[11px] font-semibold rounded-full px-2 py-0.5 border",
                      f.status === "live" ? "bg-[#e7f6ec] text-[#15803d] border-[#bfe3cd]" : "bg-[#fff3e6] text-[#c2410c] border-[#fdba74]")}>
                      {f.status.toUpperCase()}
                    </span>
                    {f.template === "b2b" && B2B_KIND[f.slug] && (
                      <span className="text-[11px] font-semibold rounded-full px-2 py-0.5 border bg-[#eaf8f7] text-[#0b7f7f] border-[#9fd8d4]">{B2B_KIND[f.slug]}</span>
                    )}
                    {f.template !== "b2b" && f.slug !== "demo-v3" && (f.program ? (
                      <button
                        title={`Program from the Clients Master sheet (row ${f.program.sheetRow}, ${f.program.ownerName})` +
                          (f.program.matches > 1 ? ` — ⚠ ${f.program.matches} sheet rows matched this business name, using the newest` : "") +
                          (f.program.via === "prefix" ? " — matched by name prefix" : "") +
                          " — click to change (updates the Clients tab + sheet)"}
                        onClick={() => setProgFor(progFor === f.slug ? null : f.slug)}
                        /* Same chip as the Clients tab's Version mark — one
                           palette for the program, wherever it is shown
                           (owner, 2026-09-26). */
                        style={vsStyle(f.program.version)}
                        className="text-[11px] font-semibold rounded-full px-2 py-0.5 border hover:opacity-90">
                        {f.program.version.replace(/[()]/g, "") || "no version"}{f.program.matches > 1 ? " ⚠" : ""}
                      </button>
                    ) : (
                      <span
                        title="No row on the Clients Master sheet matches this business name — fix the name there (or in this funnel's client name) and the program will sync"
                        className="text-[11px] rounded-full px-2 py-0.5 border bg-[#fef2f2] text-[#b91c1c] border-[#fecaca]">
                        not on Clients sheet
                      </span>
                    ))}
                    {f.abStatus === "running" && (
                      <button title="Split test is live — click for details"
                        onClick={() => { if (abFor !== f.slug) { setAbFor(f.slug); if (!abOrigUrl) setAbOrigUrl(f.oldFunnelUrl || ""); void loadAb(f.slug); } }}
                        className="text-[11px] font-semibold rounded-full px-2 py-0.5 border bg-[#f3e8ff] text-[#7c3aed] border-[#d8b4fe] inline-flex items-center gap-1.5 hover:bg-[#ead9fe]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#7c3aed] animate-pulse" />
                        A/B TEST LIVE
                      </button>
                    )}
                    {f.abStatus === "paused" && f.template !== "b2b" && (
                      <span className="text-[11px] font-semibold rounded-full px-2 py-0.5 border bg-[#f6f9fc] text-[#697a91] border-[#e4ebf2]">
                        A/B PAUSED
                      </span>
                    )}
                    {/* Phone (owner 12/02): traffic chip + link share one line (link shortens). */}
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 w-full sm:w-auto">
                    <button
                      title={f.traffic?.status === "running"
                        ? "Where this funnel's ad traffic goes right now — click to change"
                        : "No test running — the splitter sends every visitor to the one-box funnel. Click to manage."}
                      onClick={() => {
                        if (trafficFor === f.slug) { setTrafficFor(null); return; }
                        setTrafficFor(f.slug);
                        if (f.traffic) {
                          /* Prefill with the truth: live weights on a running
                             test; 0/100 toward one-box on a paused one. */
                          setTrafficW(Object.fromEntries(f.traffic.variants.map((v) =>
                            [v.vkey, f.traffic!.status === "running" ? v.weight : (v.kind === "external" ? 0 : 100)])));
                        }
                      }}
                      className={cn("text-[11px] font-semibold rounded-full px-2 py-0.5 border inline-flex items-center gap-1 shrink-0",
                        trafficFor === f.slug ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "bg-[#f0fbfa] text-[#0b7f7f] border-[#bfe6e2] hover:bg-[#e2f6f4]")}>
                      🚦 {trafficSummary(f.traffic)}
                    </button>
                    <a href={f.url} target="_blank" rel="noopener" className="text-xs text-[#0e9c9c] hover:underline inline-flex items-center gap-1 min-w-0 flex-1 sm:flex-none">
                      <span className="truncate"><span className="hidden sm:inline">{f.url}</span><span className="sm:hidden">{f.url.replace(/^https?:\/\//, "")}</span></span> <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                    </div>
                    {/* Phone (owner 12/02): Booking, Thank-you and Edit on one line. */}
                    <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
                    {/* Read-only previews: no lead, no notification, nothing booked. A V1
                        funnel is survey → thank-you only, so it has no booking page to
                        show (a frozen funnel keeps the page it was frozen on). */}
                    {(f.template === "b2b" || f.program?.version !== "(V1)" || !!f.frozenAt) && (
                      <a href={`${f.url}?preview=booking`} target="_blank" rel="noopener" title="Open the booking page without filling the survey (no lead is created)"
                        className="text-[11px] font-semibold rounded-full px-2 py-0.5 border inline-flex items-center gap-1 bg-white text-[#34568a] border-[#cbd5e1] hover:bg-[#f1f5f9]">
                        👁 Booking<span className="hidden sm:inline"> page</span>
                      </a>
                    )}
                    {/* The thank-you page in one click (owner, 11/17/2026), every program: V1, V2.3, V3. */}
                    {f.template !== "b2b" && (
                      <a href={`${f.url}?preview=thankyou`} target="_blank" rel="noopener" title="Open the thank-you page without filling the survey or booking (no lead is created, nothing is booked)"
                        className="text-[11px] font-semibold rounded-full px-2 py-0.5 border inline-flex items-center gap-1 bg-white text-[#34568a] border-[#cbd5e1] hover:bg-[#f1f5f9]">
                        🎉 Thank-you<span className="hidden sm:inline"> page</span>
                      </a>
                    )}
                    {/* Coaches add the artist's note / website / picture / video themselves (owner, 11/25/2026). */}
                    {canEdit && f.template !== "b2b" && (
                      <button onClick={() => setTyFor(tyFor === f.slug ? null : f.slug)} title="Add a note, a website button, a picture or a video to this client's thank-you page"
                        className={cn("text-[11px] font-semibold rounded-full px-2 py-0.5 border inline-flex items-center gap-1",
                          tyFor === f.slug ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "bg-white text-[#34568a] border-[#cbd5e1] hover:bg-[#f1f5f9]")}>
                        ✏️ Edit<span className="hidden sm:inline"> thank-you</span>{f.tyExtra ? " ✓" : ""}
                      </button>
                    )}
                    </div>
                    {f.frozenAt && (
                      <span title={`This funnel's page is locked: edits reach GHL and the AI but not the page, except the calendar, checkout, deposit, phone, address and Meta pixel, which stay live.${isAdmin ? " Take new values or undo on the Freeze screen." : ""}`} className="text-[11px] font-semibold rounded-full px-2 py-0.5 border inline-flex items-center gap-1 bg-[#eef6ff] text-[#1d4ed8] border-[#bfdbfe]">
                        🧊 Frozen since {new Date(f.frozenAt).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Los_Angeles" })}
                      </span>
                    )}
                    {/* The GHL sub-account behind this funnel, checkable without
                        asking (owner, 2026-09-24) — click copies the ID. */}
                    <span className="hidden sm:inline-flex"><CopyChip text={f.locationId} label={`sub-account: ${f.locationId}`} onCopied={() => setToast("Sub-account ID copied ✓")} /></span>
                  </div>
                  {f.oldFunnelUrl && (
                    <div className="text-[11px] text-[#697a91]">
                      redirect: <a href={f.oldFunnelUrl} target="_blank" rel="noopener" className="hover:underline">{f.oldFunnelUrl}</a>
                      {" → "}
                      <span className="text-[#0e9c9c]">{f.url}</span>
                      {f.redirectVerifiedAt && <span className="text-[#15803d]"> ✓ verified {ago(f.redirectVerifiedAt)}</span>}
                    </div>
                  )}
                  {tyFor === f.slug && (
                    <TyExtraEditor slug={f.slug} url={f.url} initial={f.tyExtra ?? null} onClose={() => setTyFor(null)}
                      onSaved={(t) => setFunnels((prev) => prev.map((x) => (x.slug === f.slug ? { ...x, tyExtra: t } : x)))} />
                  )}
                </div>
                <div className="flex-1 hidden sm:block" />
                <div className="text-left sm:text-right text-xs text-[#697a91] sm:whitespace-nowrap">
                  <b className="text-[#1c2b3a] text-sm">{f.visitors}</b> visitors ·{" "}
                  <button className="hover:underline" onClick={() => { setLeadsFor(leadsFor === f.slug ? null : f.slug); setLeadFilter("all"); void loadLeads(f.slug); }}>
                    <b className="text-[#0e9c9c] text-sm">{f.leads}</b> leads
                  </button>
                  {" · "}
                  {f.calls ? (<>
                    {f.calls.inForm && <><span title="Their answer to: can you invest $20 a day in ads?">$20 a day: <b className="text-[#1c2b3a] text-sm">{f.calls.budgetYes}</b> yes, <b className="text-[#1c2b3a] text-sm">{f.calls.budgetNo}</b> no</span>{" · "}</>}
                    <button className="hover:underline" onClick={() => { setLeadsFor(f.slug); setLeadFilter("deposits"); void loadLeads(f.slug); }}>
                      <b className="text-[#0e9c9c] text-sm">{f.calls.total}</b> calls booked
                    </button>
                    {(f.calls.inForm || f.calls.quick > 0) && <> ({f.calls.quick} {f.calls.inForm ? "demo" : "Quick Start"}, {f.calls.total - f.calls.quick} Discovery)</>}
                  </>) : (<>
                  <button className="hover:underline" onClick={() => { setLeadsFor(f.slug); setLeadFilter("picked_no_deposit"); void loadLeads(f.slug); }}>
                    <b className="text-[#0e9c9c] text-sm">{f.booked}</b> picked
                  </button>
                  {" · "}
                  <button className="hover:underline" onClick={() => { setLeadsFor(f.slug); setLeadFilter("deposits"); void loadLeads(f.slug); }}>
                    <b className="text-[#0e9c9c] text-sm">{f.paid}</b> deposits
                  </button>
                  </>)}
                  <span className="text-[10px] text-[#97a5b8]" title={`last lead ${ago(f.lastLeadAt)} · synced ${ago(f.cvSyncedAt)}`}>
                    {" "}· lead {ago(f.lastLeadAt)}
                  </span>
                </div>
              </div>

              {/* Where artists stop on the new artist page + its video (owner, INBOX 467). */}
              {isAdmin && f.slug === "pmu-bookings" && <WatchBox slug={f.slug} />}

              {progFor === f.slug && f.program && (
                <div className="mt-2 border border-[#e4ebf2] rounded-lg bg-[#f6f9fc] p-2.5 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-[#425466]">
                    Program for <b>{f.program.ownerName || f.clientName}</b> — one click changes it here, on the Clients tab, and on the Clients Master sheet together:
                  </span>
                  {/* All three programs are offered (owner, 2026-09-26 —
                      supersedes the V3/V1-only spec of 2026-09-14/16). */}
                  {/* The chosen chip wears its own program colour — the same
                      blue/purple as the Clients tab (owner, 2026-09-26); the
                      others stay white so the choice is unmistakable, keeping
                      only that program's border colour. */}
                  {["(V3)", "(V2.3)", "(V1)"].map((v) => (
                    <button key={v} onClick={() => void saveProgram(f, v)} disabled={progBusy === f.slug}
                      style={vsChipStyle(v, f.program!.version === v)}
                      className="text-[11px] font-semibold border rounded-md px-2.5 py-1 disabled:opacity-50 bg-white text-[#1c2b3a] hover:opacity-90">
                      {progBusy === f.slug ? <Loader2 className="w-3 h-3 animate-spin inline" /> : v}
                    </button>
                  ))}
                </div>
              )}

              {trafficFor === f.slug && (f.traffic ? (
                <div className="mt-2 border border-[#bfe6e2] rounded-lg bg-[#f7fdfc] p-2.5">
                  {f.traffic.status === "paused" && (
                    <div className="text-[11px] text-[#697a91] mb-2">
                      No test is running — the splitter sends <b className="text-[#1c2b3a]">every visitor to the one-box funnel</b>.
                      To send some back to the original
                      {(() => {
                        const ext = f.traffic!.variants.find((v) => v.kind === "external" && v.target);
                        return ext?.target ? (
                          <> (<a href={ext.target} target="_blank" rel="noopener" className="text-[#0e9c9c] hover:underline break-all">{ext.target.replace(/^https?:\/\//, "")}</a>)</>
                        ) : null;
                      })()}
                      , set the weights and apply.
                      <span className="text-[#c2410c]"> ⚠ Apple Pay / Cash App are still broken on original GHL funnels.</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {f.traffic.variants.map((v) => (
                      <label key={v.vkey} className="inline-flex items-center gap-1.5 text-xs text-[#1c2b3a]">
                        <span className="font-medium">{v.label}</span>
                        <span className="text-[10px] text-[#697a91]">({v.kind === "external" ? "GHL" : "one-box"})</span>
                        <input type="number" min={0} max={100} value={trafficW[v.vkey] ?? 0}
                          onChange={(e) => setTrafficW((w) => ({ ...w, [v.vkey]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))}
                          className="w-14 border border-[#e4ebf2] rounded-md px-1.5 py-0.5 text-xs text-right" />%
                      </label>
                    ))}
                    <div className="flex-1" />
                    {f.traffic.variants.length === 2 && (
                      <>
                        <button onClick={() => setTrafficW({ [f.traffic!.variants[0].vkey]: 0, [f.traffic!.variants[1].vkey]: 100 })}
                          className="text-[11px] border border-[#e4ebf2] rounded-md px-2 py-0.5 hover:bg-white">100% {f.traffic.variants[1].label}</button>
                        <button onClick={() => setTrafficW({ [f.traffic!.variants[0].vkey]: 50, [f.traffic!.variants[1].vkey]: 50 })}
                          className="text-[11px] border border-[#e4ebf2] rounded-md px-2 py-0.5 hover:bg-white">50 / 50</button>
                        <button onClick={() => setTrafficW({ [f.traffic!.variants[0].vkey]: 100, [f.traffic!.variants[1].vkey]: 0 })}
                          className="text-[11px] border border-[#e4ebf2] rounded-md px-2 py-0.5 hover:bg-white">100% {f.traffic.variants[0].label}</button>
                      </>
                    )}
                    {(() => {
                      /* Resuming a paused test only means something if the
                         original actually gets a share — otherwise there is
                         nothing to change, so don't fake a running test. */
                      const extShare = f.traffic!.variants.filter((v) => v.kind === "external")
                        .reduce((s, v) => s + (trafficW[v.vkey] ?? 0), 0);
                      const noopResume = f.traffic!.status === "paused" && extShare === 0;
                      return (
                        <button onClick={() => void applyTraffic(f.traffic!, trafficW)} disabled={trafficBusy || noopResume}
                          title={noopResume ? "Everything already goes to the one-box — give the original a % first" : undefined}
                          className="text-xs bg-[#0e9c9c] text-white rounded-md px-3 py-1 hover:bg-[#0b8383] disabled:opacity-50 inline-flex items-center gap-1">
                          {trafficBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                          {f.traffic!.status === "running" ? "Save — live immediately" : "Apply — resumes the test"}
                        </button>
                      );
                    })()}
                  </div>
                </div>
              ) : (
                <div className="mt-2 border border-[#bfe6e2] rounded-lg bg-[#f7fdfc] p-2.5 flex flex-wrap items-center gap-2 text-xs text-[#1c2b3a]">
                  <span>
                    <b>Every visitor goes to the one-box funnel</b> — this client has never had a split test,
                    so the splitter forwards all traffic straight through. To send any share to the original GHL funnel, set one up first.
                  </span>
                  {isAdmin && (
                  <button
                    onClick={() => { setTrafficFor(null); setAbFor(f.slug); if (!abOrigUrl) setAbOrigUrl(f.oldFunnelUrl || ""); void loadAb(f.slug); }}
                    className="border border-[#e4ebf2] rounded-md px-2.5 py-1 hover:bg-white text-[11px] font-medium">
                    Set up a test vs the original…
                  </button>
                  )}
                </div>
              ))}

              <div className="mt-1 flex flex-wrap items-center gap-1">
                <Dot ok={f.hasCalendar} label="calendar" />
                {/* V1 = no deposit, so no Commas product is expected; don't show a red ✗ for it.
                    B2B books a free call — no Commas, no results widget. */}
                {f.template !== "b2b" && !/v1/i.test(f.program?.version ?? "") && <Dot ok={f.hasFanbasis} label="commas" />}
                {f.template !== "b2b" && <Dot ok={f.hasWidget} label="results widget" />}
                <Dot ok={f.hasPixel} label="pixel" />
                <div className="flex-1" />
                {/* Owner 12/01/2026: admins get the quick offer box too (was media buyer only). */}
                {(isMediaBuyer || isAdmin) && (
                  <span className="flex sm:inline-flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
                    <span className="flex items-center gap-1.5 w-full sm:w-auto">
                    <span className="text-[11px] text-[#697a91] w-9 sm:w-auto shrink-0">Offer:</span>
                    <input
                      value={offerDraft[f.slug] ?? f.cv.offer ?? ""}
                      onChange={(e) => setOfferDraft((x) => ({ ...x, [f.slug]: e.target.value }))}
                      placeholder="$200 OFF All Packages"
                      className="text-xs border border-[#e4ebf2] rounded-lg px-2 py-1 flex-1 min-w-0 sm:flex-none sm:w-56 focus:outline-none focus:border-[#0e9c9c]"
                    />
                    <button
                      onClick={() => void act("cvs", f.slug, { values: JSON.stringify({ offer: (offerDraft[f.slug] ?? f.cv.offer ?? "").trim() }) })}
                      disabled={busy === `cvs:${f.slug}` || (offerDraft[f.slug] ?? f.cv.offer ?? "") === (f.cv.offer ?? "")}
                      className="text-xs bg-[#0e9c9c] text-white rounded-lg px-2.5 py-1 hover:bg-[#0b8383] disabled:opacity-50 inline-flex items-center gap-1">
                      {busy === `cvs:${f.slug}` ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Save
                    </button>
                    </span>
                    {f.template !== "b2b" && (() => {
                      const draft = pixelDraft[f.slug] ?? "";
                      const other = !!pixelOtherRow[f.slug];
                      const selVal = other ? "__other" : !draft ? "__keep" : pixelOptions.some((o) => o.id === draft && draft !== f.pixelId) ? draft : "__other";
                      const canSave = draft.length >= 10 && draft !== (f.pixelId ?? "");
                      return (<span className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
                        <span className="text-[11px] text-[#697a91] w-9 sm:w-auto shrink-0 sm:ml-1.5">Pixel:</span>
                        <select value={selVal}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === "__other") { setPixelOtherRow((x) => ({ ...x, [f.slug]: true })); setPixelDraft((x) => ({ ...x, [f.slug]: "" })); }
                            else { setPixelOtherRow((x) => ({ ...x, [f.slug]: false })); setPixelDraft((x) => ({ ...x, [f.slug]: v === "__keep" ? "" : v })); }
                          }}
                          className="text-xs border border-[#e4ebf2] rounded-lg px-2 py-1 flex-1 min-w-0 sm:flex-none sm:max-w-[260px] bg-white focus:outline-none focus:border-[#0e9c9c]">
                          <option value="__keep">{f.pixelId ? `Keep current — ${pixelLabel(f.pixelId)}` : "— pick a pixel —"}</option>
                          {pixelOptions.filter((o) => o.id !== f.pixelId).map((o) => (
                            <option key={o.id} value={o.id}>{o.label}</option>
                          ))}
                          <option value="__other">Other…</option>
                        </select>
                        {other && (
                          <input
                            value={draft}
                            onChange={(e) => setPixelDraft((x) => ({ ...x, [f.slug]: e.target.value.replace(/\D/g, "") }))}
                            placeholder="paste the pixel ID"
                            inputMode="numeric"
                            autoFocus
                            className="text-xs border border-[#e4ebf2] rounded-lg px-2 py-1 w-40 focus:outline-none focus:border-[#0e9c9c] font-mono"
                          />
                        )}
                        <button
                          onClick={() => void act("extras", f.slug, { metaPixelId: draft })}
                          disabled={busy === `extras:${f.slug}` || !canSave}
                          title={draft.length > 0 && draft.length < 10 ? "A Meta pixel ID is 15-16 digits" : undefined}
                          className="text-xs bg-[#0e9c9c] text-white rounded-lg px-2.5 py-1 hover:bg-[#0b8383] disabled:opacity-50 inline-flex items-center gap-1">
                          {busy === `extras:${f.slug}` ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Save
                        </button>
                      </span>);
                    })()}
                  </span>
                )}
                {/* B2B has no GHL custom values to sync (settings live in Start Setup). */}
                {isAdmin && f.template !== "b2b" && (<>
                <button onClick={() => void act("resync", f.slug)} disabled={busy === `resync:${f.slug}`}
                  className="text-[11px] border border-[#e4ebf2] rounded-lg px-2 py-0.5 hover:bg-[#f6f9fc] inline-flex items-center gap-1">
                  {busy === `resync:${f.slug}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Sync<span className="hidden sm:inline"> Custom Values</span> From GHL
                </button>
                </>)}
                {canEdit && (
                <button onClick={() => {
                    const open = cvFor === f.slug;
                    setCvFor(open ? null : f.slug);
                    if (!open) {
                      setCvForm({ ...f.cv });
                      setExtrasForm({ fanbasisHtml: "", elfsightId: "", resultImgs: "", metaPixelId: "", oldFunnelUrl: "", ownerName: "" }); setPixelOther(false);
                      setSurveyRows(parseSurvey((f.cv.surveyRaw ?? "").trim() || DEFAULT_SURVEY_TEMPLATE));
                      setSurveyDirty(false);
                      setAbOrigUrl(f.oldFunnelUrl ? f.oldFunnelUrl.replace(/\/?$/, "") + "-ab-ghl" : "");
                      setSop({ renamed: false, redirect: false, values: false, workflow: false });
                      setStartVerify(null);
                      setRedirectChoice(f.adRedirect);
                      setAdUrlForm(f.oldFunnelUrl || "");
                      setRedirectVerify(null);
                      setSop5({ renamed: false, redirect: false, workflow: false });
                      {
                        const pendingGap = (v3Gap[f.slug]?.length ?? 0) > 0 ? gapVer[f.slug] : undefined;
                        const v = pendingGap ?? f.program?.version ?? "";
                        setSetupVer(/v1/i.test(v) ? "V1" : /v2\.3/i.test(v) ? "V2.3" : "V3");
                        /* Seed only — until the operator clicks a chip, Go
                           live must not treat this default as a choice. A
                           switch that was refused for missing fields reopens
                           on the version they asked for, so those fields show. */
                        setSetupVerPicked(!!pendingGap);
                      }

                    }
                  }}
                  className={cn("text-[11px] border rounded-lg px-2 py-0.5 font-medium",
                    cvFor === f.slug ? "bg-[#0e9c9c] text-white border-[#0e9c9c] hover:bg-[#0b8383]" : "border-[#bfe3cd] text-[#15803d] bg-[#e7f6ec] hover:bg-[#d6f0df]")}>
                  Start Setup {cvFor === f.slug ? "▲" : ""}
                </button>
                )}
                {/* The info-request form collects B2C setup fields (prices,
                    calendar, Fanbasis…); the agency's own B2B funnels have
                    nothing to ask a client for. */}
                {canEdit && f.template !== "b2b" && (
                <button onClick={() => void (async () => {
                    setBusy(`intakeLink:${f.slug}`);
                    try {
                      const r = await fetch("/api/onebox/admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "intakeLink", slug: f.slug }) });
                      const j = await r.json();
                      if (j.error) { setToast(`Error: ${j.error}`); return; }
                      try { await navigator.clipboard.writeText(j.url); } catch { /* clipboard blocked */ }
                      setToast(j.missing?.length
                        ? `Info-request link copied — asks for: ${j.missing.join(", ")}`
                        : "Info-request link copied — nothing missing, the form just says all set");
                    } finally { setBusy(null); }
                  })()}
                  disabled={busy === `intakeLink:${f.slug}`}
                  title="Copy this client's unique link: a form asking ONLY for their missing setup info; answers fill the funnel automatically"
                  className="text-[11px] border border-[#e9d5ff] text-[#7e22ce] bg-[#faf5ff] rounded-lg px-2 py-0.5 hover:bg-[#f3e8ff] font-medium inline-flex items-center gap-1">
                  {busy === `intakeLink:${f.slug}` ? <Loader2 className="w-3 h-3 animate-spin" /> : null} 📩 Info-request<span className="hidden sm:inline"> link</span>
                </button>
                )}
                {/* Coaches publish their own onboardings — not admin-gated. No
                    Pause (owner, 11/06/2026): a funnel that exists stays live.
                    Client funnels have no Go live button (owner, 12/05/2026):
                    "Run checks" marks every line ✓/✗ and the funnel goes
                    live by itself when all are ✓. B2B keeps its button. */}
                {canEdit && f.template === "b2b" && f.status !== "live" && (
                <button onClick={() => void act("status", f.slug, { status: "live" })}
                  disabled={busy === `status:${f.slug}`}
                  className="text-xs rounded-lg px-2.5 py-1 border font-medium ob-golive border-[#bfe3cd] text-[#15803d] bg-[#e7f6ec] hover:bg-[#d6f0df]">
                  Go live
                </button>
                )}
                {canEdit && f.template !== "b2b" && (() => {
                  const shown = health[f.slug] ?? f.lastCheck?.checks ?? null;
                  const bad = shown ? shown.filter((c) => !c.ok) : [];
                  const waiting = bad.length > 0 && bad.every((c) => c.pending);
                  /* Paused client (owner, 12/05/2026): "if it's paused, we
                     shouldn't work" — no red marks; they come back when the
                     Clients sheet says Live again. */
                  const paused = f.program?.status === "Paused";
                  if (paused) return (
                    <span title="Client is Paused on the Clients sheet — checks and funnel alerts wait until she is Live again"
                      className="text-xs rounded-lg px-2.5 py-1 border font-medium inline-flex items-center gap-1 border-[#e4ebf2] text-[#64748b] bg-[#f6f9fc]">
                      ⏸ Client paused
                    </span>
                  );
                  return (
                    <button onClick={() => void runChecks(f)} disabled={busy === `health:${f.slug}` || busy === `status:${f.slug}`}
                      title={shown ? shown.map((c) => `${c.ok ? "✓" : c.pending ? "…" : "✗"} ${c.name} — ${c.note}`).join("\n") : "Test everything; goes live by itself when every line is ✓"}
                      className={cn("text-xs rounded-lg px-2.5 py-1 border font-medium inline-flex items-center gap-1",
                        !shown ? "border-[#e4ebf2] bg-white text-[#1c2b3a] hover:bg-[#f6f9fc]"
                          : !bad.length ? "border-[#bfe3cd] text-[#15803d] bg-[#e7f6ec] hover:bg-[#d6f0df]"
                          : waiting ? "border-[#fde68a] text-[#92400e] bg-[#fffbeb] hover:bg-[#fef3c7]"
                          : "border-[#fca5a5] text-[#b91c1c] bg-[#fef2f2] hover:bg-[#fee2e2]")}>
                      {busy === `health:${f.slug}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Stethoscope className="w-3 h-3" />}
                      {!shown ? "Run checks" : !bad.length ? `✓ All ${shown.length} checks` : waiting ? "Waiting for test text" : `✗ ${bad.length} to fix`}
                    </button>
                  );
                })()}
                {/* Hard delete — admin only, never on a live funnel (ads may
                    still point at it; the server refuses live too). Typed
                    confirmation: deleting the wrong client's funnel loses
                    its whole setup. */}
                {isAdmin && f.status !== "live" && (
                <button onClick={() => {
                    const typed = window.prompt(`Permanently delete this funnel and its setup?\nLeads and history stay in reports.\n\nType the client name to confirm:\n${f.clientName}`);
                    if (typed == null) return;
                    if (typed.trim().toLowerCase() !== (f.clientName || "").trim().toLowerCase()) { setToast("Name didn't match — nothing deleted"); return; }
                    void act("remove", f.slug);
                  }}
                  disabled={busy === `remove:${f.slug}`}
                  className="text-xs rounded-lg px-2.5 py-1 border border-[#fca5a5] text-[#b91c1c] hover:bg-[#fef2f2] font-medium inline-flex items-center gap-1">
                  {busy === `remove:${f.slug}` ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Delete…
                </button>
                )}
              </div>

              {leadsFor === f.slug && (
                <div className="mt-3 border-t border-[#eef2f6] pt-3 grid gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {((f.template === "b2b"
                      ? [["all", "All"], ["lead_only", "Stopped at booking"], ["picked_no_deposit", "Picked time, not booked"], ["deposits", "Call booked"]]
                      : [["all", "All"], ["lead_only", "Stopped at booking"], ["picked_no_deposit", "Picked time, no deposit"], ["deposits", "Paid"], ["paid_booked", "Paid & booked"]]) as [string, string][]).map(([k, label]) => (
                      <button key={k} onClick={() => setLeadFilter(k)}
                        className={cn("text-[11px] rounded-full px-2.5 py-0.5 border",
                          leadFilter === k ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "border-[#e4ebf2] hover:bg-[#f6f9fc] text-[#475569]")}>
                        {label}
                      </button>
                    ))}
                    <div className="flex-1" />
                    <button onClick={() => void loadLeads(f.slug)} disabled={leadsBusy}
                      className="text-xs border border-[#e4ebf2] rounded-lg px-2.5 py-1 hover:bg-[#f6f9fc]">
                      {leadsBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : "Refresh"}
                    </button>
                  </div>
                  {!leadRows[f.slug] ? (
                    <div className="text-xs text-[#697a91]"><Loader2 className="w-3.5 h-3.5 animate-spin inline" /> Loading…</div>
                  ) : (
                    (() => {
                      const rowsAll = leadRows[f.slug];
                      const rows = rowsAll.filter((l) =>
                        leadFilter === "all" ? true
                        : leadFilter === "deposits" ? (l.stage === "paid_booked" || l.stage === "paid_no_slot" || l.stage === "paid_followup")
                        : l.stage === leadFilter);
                      return rows.length === 0 ? (
                        <div className="text-xs text-[#697a91]">No leads here yet.</div>
                      ) : (
                        <div className="overflow-x-auto max-h-72 overflow-y-auto">
                          <table className="w-full text-xs">
                            <thead className="text-[#697a91]">
                              <tr className="text-left">
                                <th className="py-1 pr-3 font-medium">Lead</th>
                                <th className="py-1 pr-3 font-medium">Phone</th>
                                <th className="py-1 pr-3 font-medium">Came through</th>
                                <th className="py-1 pr-3 font-medium">Reached</th>
                                <th className="py-1 pr-3 font-medium">Chosen time</th>
                                <th className="py-1 pr-3 font-medium">When</th>
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map((l) => (
                                <tr key={l.id} className="border-t border-[#eef2f6]">
                                  <td className="py-1.5 pr-3 font-medium text-[#1c2b3a]">{l.name}</td>
                                  <td className="py-1.5 pr-3">{l.phone}</td>
                                  <td className="py-1.5 pr-3">{l.variant ?? "direct"}</td>
                                  <td className="py-1.5 pr-3">
                                    <span className={cn("text-[10px] font-semibold rounded-full px-2 py-0.5 border", STAGE_META[l.stage].cls)}>
                                      {(f.template === "b2b" && B2B_STAGE[l.stage]) || STAGE_META[l.stage].label}
                                    </span>
                                  </td>
                                  <td className="py-1.5 pr-3">{l.slot ? new Date(l.slot).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—"}</td>
                                  <td className="py-1.5 pr-3">{new Date(l.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()
                  )}
                </div>
              )}

              {cvFor === f.slug && f.template === "b2b" && f.b2b && (
                <div className="mt-3 border-t border-[#eef2f6] pt-3 grid gap-2">
                  <B2BSetup key={f.slug} f={f} busy={busy} checks={health[f.slug]} act={act} onToast={setToast} />
                  <div className="border-t border-[#eef2f6] pt-2">
                    <button onClick={() => { const open = abFor === f.slug; setAbFor(open ? null : f.slug); if (!open) void loadAb(f.slug); }}
                      className="text-[11px] text-[#697a91] hover:text-[#1c2b3a] hover:underline">
                      Advanced &middot; Split test {abFor === f.slug ? "▲" : "▸"}
                    </button>
                  </div>
                </div>
              )}

              {cvFor === f.slug && f.template !== "b2b" && (
                <div className="mt-3 border-t border-[#eef2f6] pt-3 grid gap-2">
                  <p className="text-[11px] font-bold text-[#0b7f7f]">Step 1 &middot; Business details</p>
                  {(() => {
                    const ver = f.program?.version ?? "";
                    const gap = (v3Gap[f.slug] ?? []).filter((k) => !(f.cv[k] ?? "").trim());
                    return (<>
                      {gap.length > 0 && (
                        <p className="text-[11px] font-medium text-[#b91c1c] bg-[#fef2f2] border border-[#fecaca] rounded-lg px-3 py-2">
                          {/* Named for the program the refused switch aimed at;
                              labels come from BOTH gate lists, deduped, so
                              every gap key resolves whichever list it is on. */}
                          Can&rsquo;t switch to {(gapVer[f.slug] ?? "(V3)").replace(/[()]/g, "")} yet — still missing: {[...V3_REQUIRED, ...V23_REQUIRED].filter(([k]) => gap.includes(k)).map(([, l]) => l).filter((l, i, a) => a.indexOf(l) === i).join(", ")}. Fill the red fields below, save (Step 3), then switch again.
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-medium text-[#697a91]">Setting up as:</span>
                        {/* Same program palette as everywhere else (owner,
                            2026-09-26): the picked version fills with its own
                            colour, the rest stay white with its border. */}
                        {/* On a V2 / V2.2 / blank sheet the seed is only a form
                            shape — no chip looks chosen until one is clicked,
                            because only a click lets Save switch the program. */}
                        {(["V1", "V2.3", "V3"] as const).map((v) => (
                          <button key={v} type="button" onClick={() => { setSetupVer(v); setSetupVerPicked(true); setSaveNote((n) => ({ ...n, [f.slug]: "" })); }}
                            style={vsChipStyle(v, setupVer === v && (setupVerPicked || /^\((v1|v2\.3|v3)\)$/i.test(ver.trim())))}
                            className="text-[11px] font-bold rounded-lg px-3 py-1 border bg-white text-[#1c2b3a] hover:opacity-90">
                            {v}
                          </button>
                        ))}
                        <span className="text-[10px] text-[#697a91]">
                          {/* The clause mirrors the Go-live write condition
                              exactly (canonical-or-picked) — it must never
                              stay silent when a write will happen, nor
                              promise one that won't (review, 2026-09-26). */}
                          {ver ? <>Clients sheet says{" "}
                            <span className="text-[10px] font-semibold rounded-full border px-1.5 py-px align-middle" style={vsStyle(ver)}>{ver.replace(/[()]/g, "")}</span>
                            {!/^\((v1|v2\.3|v3)\)$/i.test(ver.trim()) && !setupVerPicked && <> — click V1, V2.3 or V3 to switch the program</>}
                            {`(${setupVer})` !== ver && (/^\((v1|v2\.3|v3)\)$/i.test(ver.trim()) || setupVerPicked) && <> — {f.status === "live" ? "Save (Step 3)" : "Save (Step 3) or Go live"} will set the client&rsquo;s program to <b>{setupVer}</b> everywhere</>}.</> : <>Program unknown on the Clients tab — pick the one you&rsquo;re setting up.{f.program && setupVerPicked && <> {f.status === "live" ? "Save (Step 3)" : "Save (Step 3) or Go live"} will set it to <b>{setupVer}</b> everywhere.</>}</>}
                        </span>
                      </div>
                      <p className="text-[10px] text-[#697a91]">
                        The form shows what a <b>{setupVer}</b> setup needs. Fields marked <span className="text-[#e11d48] font-bold">*</span> are required; everything else is optional — photos and empty optionals are pulled from the sub-account automatically.
                      </p>
                    </>);
                  })()}
                  <div className="grid md:grid-cols-2 gap-2">
                    {([
                      ["biz", "Business name"],
                      ["phone", "Business phone"],
                      ["address", "Full address"],
                      ["offer", "Offer (e.g. $200 OFF All Packages)"],
                      ["deposit", "Deposit amount (e.g. $50)"],
                      ["calendarId", "Calendar ID"],
                      ["fanbasisProductId", "Commas product ID"],
                      ["fanbasisHookUrl", "\"FanBasis to GHL workflow\" URL — open that workflow in the sub-account, click the Inbound Webhook box, copy the URL"],
                    ] as [string, string][])
                      // V1 funnels DO show an offer ("Free Consultation – Limited Time Only!", Ink by Britt 12/01/2026) — only the deposit/booking fields are hidden.
                      .filter(([k]) => setupVer !== "V1" || !["deposit", "calendarId", "fanbasisProductId", "fanbasisHookUrl"].includes(k))
                      .map(([k, label]) => {
                      const must = reqFor(setupVer, k);
                      const dim = false;
                      const red = (must || (v3Gap[f.slug] ?? []).includes(k)) && !(cvForm[k] ?? "").trim();
                      return (
                      <label key={k} className={cn("grid gap-0.5", dim && "opacity-50")}>
                        <span className={cn("text-[10px] font-medium", red ? "text-[#b91c1c]" : "text-[#697a91]")}>{label}<Must on={must} />{red && " — required"}</span>
                        <input value={cvForm[k] ?? ""}
                          onChange={(e) => setCvForm((x) => ({ ...x, [k]: e.target.value }))}
                          className={cn("border rounded-lg px-3 py-2 text-xs", red ? "border-[#ef4444] bg-[#fef2f2]" : "border-[#e4ebf2]")} />
                      </label>
                      );
                    })}
                    <label className="grid gap-0.5">
                      <span className="text-[10px] font-medium text-[#697a91]">Meta pixel ID{f.hasPixel ? "" : " (not set)"}</span>
                      {/* Every pixel already in use across the funnels, so a new
                          client is dropped onto the right shared pixel instead
                          of a typo (user, 2026-09-14). "Other…" opens a box. */}
                      <select value={pixelChoice(extrasForm.metaPixelId, f.pixelId ?? "")}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === "__other") { setPixelOther(true); setExtrasForm((x) => ({ ...x, metaPixelId: "" })); }
                          else {
                            setPixelOther(false); setExtrasForm((x) => ({ ...x, metaPixelId: v === "__keep" ? "" : v }));
                            /* Picking from the dropdown saves IMMEDIATELY — the owner
                               changed A→C, closed the panel without the bottom Save,
                               and lost the change (2026-10-07). "Other…" still saves
                               on the Save button, after the ID is typed. */
                            if (v !== "__keep" && v !== (f.pixelId ?? "")) void act("extras", f.slug, { metaPixelId: v });
                          }
                        }}
                        className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs bg-white">
                        <option value="__keep">{f.pixelId ? `Keep current — ${pixelLabel(f.pixelId)}` : "— pick a pixel —"}</option>
                        {pixelOptions.filter((o) => o.id !== f.pixelId).map((o) => (
                          <option key={o.id} value={o.id}>{o.label}</option>
                        ))}
                        <option value="__other">Other…</option>
                      </select>
                      {pixelOther && (
                        <input value={extrasForm.metaPixelId} placeholder="paste the pixel ID" autoFocus
                          onChange={(e) => setExtrasForm((x) => ({ ...x, metaPixelId: e.target.value.replace(/\D/g, "") }))}
                          className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs mt-1" />
                      )}
                    </label>
                  </div>
                  {(() => {
                    const ver = setupVer;
                    const isV1 = ver === "V1";
                    const isRed = (k: string) => (reqFor(ver, k) || (v3Gap[f.slug] ?? []).includes(k)) && !(cvForm[k] ?? "").trim();
                    const Lbl = (k: string, label: string) => (
                      <span className={cn("text-[10px] font-medium", isRed(k) ? "text-[#b91c1c]" : "text-[#697a91]")}>{label}<Must on={reqFor(ver, k)} />{isRed(k) && " — required"}</span>
                    );
                    const inputCls = (k: string) => cn("border rounded-lg px-3 py-2 text-xs", isRed(k) ? "border-[#ef4444] bg-[#fef2f2]" : "border-[#e4ebf2]");
                    const T = (k: string, label: string, ph = "") => (
                      <label key={k} className="grid gap-0.5">
                        {Lbl(k, label)}
                        <input value={cvForm[k] ?? ""} placeholder={ph}
                          onChange={(e) => setCvForm((x) => ({ ...x, [k]: e.target.value }))}
                          className={inputCls(k)} />
                      </label>
                    );
                    const P = (k: string, label: string, allowVideo = false) => (
                      <label key={k} className="grid gap-0.5">
                        {Lbl(k, label)}
                        <ImageField value={cvForm[k] ?? ""} onChange={(u) => setCvForm((x) => ({ ...x, [k]: u }))} onToast={setToast} allowVideo={allowVideo} />
                      </label>
                    );
                    const H = (t: string, v3 = false) => (
                      <p className="text-[10px] font-bold text-[#697a91] uppercase tracking-wide mt-1 md:col-span-2">
                        {t}{v3 && <ProgTag v3only clientIsV1={isV1} />}
                      </p>
                    );
                    const picked = new Set((cvForm.services ?? "").split(",").map((x) => x.trim()).filter(Boolean));
                    const oneboxUrl = f.url;
                    return (
                      <div className="border border-[#bfe6e2] rounded-xl p-3 bg-[#f7fdfc] grid md:grid-cols-2 gap-2">
                        {H("Owner & links")}
                        {T("ownerName", "Owner's name")}
                        {/* Owner 12/27/2026: "if we click yes we want to add an Instagram … and on the other side … we can just click on no".
                            No = the team chose no Instagram for her: the link box hides and no Instagram alert ever shows. */}
                        <div className="grid gap-1 md:col-span-2">
                          <span className="text-[10px] font-medium text-[#697a91]">
                            Instagram on her page?{!f.igChoiceSaved && <span className="text-[#94a3b8]"> (not picked yet — {f.igChoice === "yes" ? "a link is saved, so Yes" : "no link saved, so No"})</span>}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {(["yes", "no"] as const).map((v) => (
                              <button key={v} type="button" disabled={busy === `extras:${f.slug}`}
                                onClick={() => { if (!(f.igChoiceSaved && f.igChoice === v)) void act("extras", f.slug, { igChoice: v }); }}
                                className={cn("text-xs rounded-lg px-3 py-1.5 border font-medium disabled:opacity-60",
                                  (f.igChoice ?? "no") === v ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "border-[#e4ebf2] bg-white hover:bg-[#f6f9fc] text-[#1c2b3a]")}>
                                {v === "yes" ? "Yes — show her Instagram" : "No — no Instagram for her"}
                              </button>
                            ))}
                          </div>
                          {f.igChoice === "no" && <span className="text-[10px] text-[#697a91]">No Instagram alerts for this studio.</span>}
                        </div>
                        {f.igChoice === "yes" && T("igLink", "Instagram page link (we build the grid from it)", "https://www.instagram.com/…")}
                        {T("fbLink", "Facebook page link", "https://www.facebook.com/…")}
                        {T("gmbLink", "Google Business link (we build the reviews from it)", "review link, g.page or maps link")}
                        {ver === "V3" && (<>
                        {H("Prices", true)}
                        {T("originalPrice", "🆕 Original price — new brows (first time)", "$597")}
                        {T("discountedPrice", "🆕💸 Discounted price — new brows (first time)", "$397")}
                        {T("originalPriceBrowsHadPmu", "🔁 Original price — brows, had PMU before (cover-up / redo)", "empty = same as new brows")}
                        {T("discountedPriceBrowsHadPmu", "🔁💸 Discounted price — brows, had PMU before (cover-up / redo)", "empty = same as new brows")}
                        {T("originalPriceLips", "💋 Original price — lips", "leave empty if not offered")}
                        {T("discountedPriceLips", "💋💸 Discounted price — lips", "leave empty if not offered")}
                        {T("originalPriceEyeliner", "👁️ Original price — eyeliner", "leave empty if not offered")}
                        {T("discountedPriceEyeliner", "👁️💸 Discounted price — eyeliner", "leave empty if not offered")}
                        {T("touchupPrice", "✏️ Touch-up price", "$150")}
                        {H("Details for the AI script", true)}
                        <label className="grid gap-0.5 md:col-span-2">
                          {Lbl("services", "Permanent makeup services (tick all that apply)")}
                          <div className={cn("flex flex-wrap gap-1.5", isRed("services") && "rounded-lg border border-[#ef4444] bg-[#fef2f2] p-1.5")}>
                            {[...SERVICE_OPTIONS, ...[...picked].filter((x) => !SERVICE_OPTIONS.includes(x))].map((opt) => (
                              <button key={opt} type="button"
                                onClick={() => {
                                  const next = new Set(picked);
                                  if (next.has(opt)) next.delete(opt); else next.add(opt);
                                  setCvForm((x) => ({ ...x, services: [...next].join(", ") }));
                                }}
                                className={cn("text-[11px] rounded-full px-2.5 py-1 border",
                                  picked.has(opt) ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "bg-white border-[#e4ebf2] text-[#475569] hover:bg-[#f6f9fc]")}>
                                {opt}
                              </button>
                            ))}
                          </div>
                        </label>
                        {T("yearsInBusiness", "Years in business", "5")}
                        {T("businessHours", "Business hours", "Mon–Fri 9 AM–6 PM, Sat 10 AM–3 PM")}
                        {T("firstTouchup", "When is the first touch-up?", "6–8 weeks after the first session")}
                        {T("resultsLast", "How long results last (the AI says exactly this)", "2-3 years")}
                        {(() => {
                          /* Owner 12/02: a plain Yes / No. Yes → the AI says only "we have payment plans, details at your appointment". */
                          const v = (cvForm.paymentPlans ?? "").trim();
                          const isNo = /^(no|none|nope|not offered|not available|we don'?t|do not|don'?t)\b/i.test(v);
                          const cur = !v ? "" : isNo ? "No" : "Yes";
                          return (
                            <div key="paymentPlans" className="grid gap-0.5">
                              {Lbl("paymentPlans", "Do they offer payment plans?")}
                              <div className="flex gap-1.5">
                                {(["Yes", "No"] as const).map((o) => (
                                  <button key={o} type="button"
                                    onClick={() => setCvForm((x) => ({ ...x, paymentPlans: o }))}
                                    className={cn("text-xs rounded-lg px-4 py-1.5 border",
                                      cur === o ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "bg-white border-[#e4ebf2] text-[#475569] hover:bg-[#f6f9fc]")}>
                                    {o}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })()}
                        {T("otherLocations", "Other locations", "none")}
                        <label className="grid gap-0.5 md:col-span-2">
                          {Lbl("extraNotes", "Extra notes for the AI")}
                          <textarea value={cvForm.extraNotes ?? ""} rows={2}
                            onChange={(e) => setCvForm((x) => ({ ...x, extraNotes: e.target.value }))}
                            className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                        </label>
                        <label className="grid gap-0.5 md:col-span-2">
                          {Lbl("depositFunnelUrl", "Deposit funnel URL (the AI’s pay link — normally this funnel)")}
                          <div className="flex gap-1.5">
                            <input value={cvForm.depositFunnelUrl ?? ""} placeholder={oneboxUrl}
                              onChange={(e) => setCvForm((x) => ({ ...x, depositFunnelUrl: e.target.value }))}
                              className={cn("flex-1 min-w-0", inputCls("depositFunnelUrl"))} />
                            {(cvForm.depositFunnelUrl ?? "") !== oneboxUrl && (
                              <button type="button" onClick={() => setCvForm((x) => ({ ...x, depositFunnelUrl: oneboxUrl }))}
                                className="shrink-0 text-[11px] border border-[#bfe6e2] text-[#0b7f7f] rounded-lg px-2.5 hover:bg-white">Use this funnel</button>
                            )}
                          </div>
                        </label>
                        </>)}
                        {H("Photos (booking page)", ver === "V3")}
                        {P("logo", "Funnel logo")}
                        <div className="hidden md:block" />
                        {P("studio1", "Studio picture 1")}
                        {P("studio2", "Studio picture 2")}
                        {P("studio3", "Studio picture 3")}
                        <div className="hidden md:block" />
                        {P("brows1", "Eyebrows before & after 1 (picture or video)", true)}
                        {P("brows2", "Eyebrows before & after 2 (picture or video)", true)}
                        {P("brows3", "Eyebrows before & after 3 (picture or video)", true)}
                        <div className="hidden md:block" />
                        {P("lips1", "Lips before & after 1 (picture or video)", true)}
                        {P("lips2", "Lips before & after 2 (picture or video)", true)}
                        {P("lips3", "Lips before & after 3 (picture or video)", true)}
                        <div className="hidden md:block" />
                        {P("liner1", "Eyeliner before & after 1 (picture or video)", true)}
                        {P("liner2", "Eyeliner before & after 2 (picture or video)", true)}
                        {P("liner3", "Eyeliner before & after 3 (picture or video)", true)}
                        <p className="text-[10px] text-[#697a91] md:col-span-2">Everything here is saved by <b>Step 3 &middot; Save to GoHighLevel</b> — straight into the sub-account&rsquo;s custom values, exactly what the old GHL form did.</p>
                      </div>
                    );
                  })()}
                  <div className="grid gap-1">
                    <p className="text-[11px] font-bold text-[#0b7f7f] mt-1">Step 2 &middot; Survey questions</p>
                    {surveyRows.map((row, i) => (
                      <div key={i} draggable
                        onDragStart={() => { surveyDragIdx.current = i; }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          const from = surveyDragIdx.current;
                          surveyDragIdx.current = null;
                          if (from == null || from === i) return;
                          setSurveyRows((rs) => { const c = [...rs]; const [m] = c.splice(from, 1); c.splice(i, 0, m); return c; });
                          setSurveyDirty(true);
                        }}
                        className={cn("flex items-center gap-1.5 border rounded-lg px-2 py-1 bg-white",
                          row.off ? "border-[#e4ebf2] opacity-60" : "border-[#cdeeed]")}>
                        <span className="cursor-grab text-[#97a5b8] select-none" title="Drag to reorder">&#8801;</span>
                        <button type="button"
                          title={row.off ? "Hidden from the survey — click to turn it back on" : "Live on the survey — click to hide it"}
                          onClick={() => { setSurveyRows((rs) => rs.map((r, j) => (j === i ? { ...r, off: !r.off } : r))); setSurveyDirty(true); }}
                          className={cn("text-[10px] font-semibold rounded-full px-2 py-0.5 border shrink-0 w-10",
                            row.off ? "bg-[#f6f9fc] text-[#697a91] border-[#e4ebf2]" : "bg-[#e7f6ec] text-[#15803d] border-[#bfe3cd]")}>
                          {row.off ? "OFF" : "ON"}
                        </button>
                        <input value={row.text} placeholder="Question text?"
                          onChange={(e) => { setSurveyRows((rs) => rs.map((r, j) => (j === i ? { ...r, text: e.target.value } : r))); setSurveyDirty(true); }}
                          className="flex-1 min-w-0 text-xs py-1 focus:outline-none" />
                        <input value={row.opts} placeholder="Option 1; Option 2"
                          onChange={(e) => { setSurveyRows((rs) => rs.map((r, j) => (j === i ? { ...r, opts: e.target.value } : r))); setSurveyDirty(true); }}
                          className="flex-1 min-w-0 text-xs py-1 text-[#697a91] focus:outline-none" />
                        <button type="button" disabled={i === 0} title="Move up"
                          onClick={() => { setSurveyRows((rs) => { const c = [...rs]; [c[i - 1], c[i]] = [c[i], c[i - 1]]; return c; }); setSurveyDirty(true); }}
                          className="text-[10px] text-[#697a91] hover:text-[#1c2b3a] disabled:opacity-20">&#9650;</button>
                        <button type="button" disabled={i === surveyRows.length - 1} title="Move down"
                          onClick={() => { setSurveyRows((rs) => { const c = [...rs]; [c[i], c[i + 1]] = [c[i + 1], c[i]]; return c; }); setSurveyDirty(true); }}
                          className="text-[10px] text-[#697a91] hover:text-[#1c2b3a] disabled:opacity-20">&#9660;</button>
                      </div>
                    ))}
                    {["Full Name", "Phone Number", "Email Address"].map((t) => (
                      <div key={t} className="flex items-center gap-1.5 border border-dashed border-[#e4ebf2] rounded-lg px-2 py-1 text-xs text-[#97a5b8]">
                        <span>&#128274;</span><span>{t}</span><span className="ml-auto text-[10px]">always last</span>
                      </div>
                    ))}
                    <button type="button"
                      onClick={() => { setSurveyRows((rs) => [...rs, { text: "", opts: "", off: false }]); setSurveyDirty(true); }}
                      className="justify-self-start text-[11px] font-medium text-[#0b7f7f] hover:underline">
                      + Add another question
                    </button>
                  </div>

                  <div className="border-t border-[#eef2f6] pt-3 grid gap-1 justify-items-start">
                    <p className="text-[11px] font-bold text-[#0b7f7f]">Step 3 &middot; Save to GoHighLevel</p>
                    <button
                      onClick={() => void (async () => {
                        /* Save sends EVERY filled-in value, not only the edited
                           ones (owner, 2026-10-11): a value the funnel only showed
                           as a default — the $50 deposit — never reached the
                           sub-account, so GHL (CPD tab, AI) saw it blank. The
                           server skips values GHL already holds. */
                        const changed: Record<string, string> = {};
                        for (const [k, v] of Object.entries(cvForm)) {
                          if (k === "surveyRaw") continue; // managed by the row editor below
                          if ((f.cv[k] ?? "") !== v || (v ?? "").trim()) changed[k] = v;
                        }
                        // Only values typed here may create a missing custom value.
                        const edited = Object.keys(changed).filter((k) => (f.cv[k] ?? "") !== changed[k]);
                        // Filled in by the form itself: the server writes these only where GHL holds nothing.
                        const defaults: string[] = [];
                        /* V3 defaults (owner, 2026-09-24): an empty first-touch-up
                           answer becomes the standard line, and an empty deposit
                           funnel URL becomes this client's own one-box link.
                           Keyed to the picker so defaults follow the version the
                           form was filled as, not only the sheet. */
                        if (setupVer === "V3") {
                          if (!(cvForm.firstTouchup ?? "").trim() && !(f.cv.firstTouchup ?? "").trim()) changed.firstTouchup = "6-8 weeks after the first session";
                          /* How long results last (owner, 2026-11-16): every V3
                             client says "2-3 years" unless the team types another
                             answer (Alluring: "up to 5 years"). Counted as edited,
                             so an account whose snapshot lacks the value gets it;
                             sent as a default, so it never replaces an answer GHL
                             already holds when this form's copy is behind. */
                          if (!(cvForm.resultsLast ?? "").trim() && !(f.cv.resultsLast ?? "").trim()) { changed.resultsLast = "2-3 years"; edited.push("resultsLast"); defaults.push("resultsLast"); }
                          if (!(cvForm.depositFunnelUrl ?? "").trim() && !(f.cv.depositFunnelUrl ?? "").trim()) changed.depositFunnelUrl = f.url;
                          /* Brows "had PMU before" prices default to the new-brows
                             prices until the client gives separate ones (owner,
                             2026-10-08): an empty box saves the new-brows price,
                             and a box still holding that default follows a
                             new-brows price change. */
                          for (const [hp, base] of [["originalPriceBrowsHadPmu", "originalPrice"], ["discountedPriceBrowsHadPmu", "discountedPrice"]] as const) {
                            const baseVal = (cvForm[base] ?? f.cv[base] ?? "").trim();
                            const oldBase = (f.cv[base] ?? "").trim();
                            const hpNow = (cvForm[hp] ?? "").trim();
                            const stillDefault = hpNow === (f.cv[hp] ?? "").trim() && hpNow === oldBase;
                            if (baseVal && (!hpNow || (stillDefault && baseVal !== oldBase))) changed[hp] = baseVal;
                          }
                        }
                        if (surveyDirty) changed.surveyRaw = serializeSurvey(surveyRows);
                        const extras: Record<string, string> = {};
                        for (const [k, v] of Object.entries(extrasForm)) {
                          if (v.trim()) extras[k] = v;
                        }
                        /* Save also switches the program to the picked chip
                           (owner, 2026-10-02: picked V3, saved, closed — and it
                           stayed V2.3, because only Go live wrote the version,
                           and a live funnel has no Go live). Same lossy-default
                           guard as Go live: an untouched picker never writes
                           over a non-V1/V2.3/V3 sheet version. */
                        const target = `(${setupVer})`;
                        const switchVer = !!f.program && target !== f.program.version
                          && (/^\((v1|v2\.3|v3)\)$/i.test(f.program.version.trim()) || setupVerPicked);
                        if (!Object.keys(changed).length && !Object.keys(extras).length && !switchVer) { setToast("Nothing changed"); return; }
                        setSaveNote((n) => ({ ...n, [f.slug]: "" }));
                        lastRejected.current[f.slug] = [];
                        const saved = await Promise.all([
                          Object.keys(changed).length ? act("cvs", f.slug, { values: JSON.stringify(changed), edited: JSON.stringify(edited), defaults: JSON.stringify(defaults) }) : Promise.resolve(true),
                          Object.keys(extras).length ? act("extras", f.slug, extras) : Promise.resolve(true),
                        ]);
                        if (!switchVer || saved.includes(false)) return;
                        const short = setupVer;
                        const rejected = lastRejected.current[f.slug] ?? [];
                        if (rejected.length) {
                          setSavedFlash(null);
                          setSaveNote((n) => ({ ...n, [f.slug]: `Program NOT switched to ${short} — GHL rejected: ${rejected.join(", ")}. Fix and save again.` }));
                          return;
                        }
                        // Check the V2.3/V3 gate against what was just saved, not the old snapshot.
                        const fresh = (await load()).find((x) => x.slug === f.slug) ?? f;
                        const missing = /v3/i.test(target) ? v3Missing(fresh.cv) : /v2\.3/i.test(target) ? v23Missing(fresh.cv) : [];
                        if (!(await saveProgram(fresh, target))) {
                          setSavedFlash(null);
                          setSaveNote((n) => ({ ...n, [f.slug]: missing.length
                            ? `Fields saved, but the program is still ${fresh.program?.version.replace(/[()]/g, "") || "unchanged"} — ${short} needs: ${missing.map(([, l]) => l).join(", ")}. Fill the red fields, then Save again.`
                            : `Fields saved, but the program didn't switch to ${short} — see the message at the top.` }));
                        } else {
                          setSaveNote((n) => ({ ...n, [f.slug]: `✓ Program switched to ${short}` }));
                        }
                      })()}
                      disabled={busy === `cvs:${f.slug}` || busy === `extras:${f.slug}` || progBusy === f.slug}
                      className={cn("text-xs rounded-lg px-3 py-2 text-white font-medium disabled:opacity-80 inline-flex items-center gap-1.5 transition-colors",
                        savedFlash === f.slug ? "bg-[#15803d]" : "bg-[#0e9c9c]")}>
                      {busy === `cvs:${f.slug}` || busy === `extras:${f.slug}` || progBusy === f.slug
                        ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</>
                        : savedFlash === f.slug
                          ? <><Check className="w-3.5 h-3.5" /> Saved ✓</>
                          : "Save to GHL"}
                    </button>
                    {saveNote[f.slug] && (
                      <p className={cn("text-[11px] font-medium", saveNote[f.slug].startsWith("✓") ? "text-[#15803d]" : "text-[#c2410c]")}>{saveNote[f.slug]}</p>
                    )}
                  </div>
                  <div className="border-t border-[#eef2f6] pt-3 grid gap-1 justify-items-start">
                    <p className="text-[11px] font-bold text-[#0b7f7f]">Step 4 &middot; Run checks</p>
                    <button onClick={() => void runChecks(f)} disabled={busy === `health:${f.slug}` || busy === `status:${f.slug}`}
                      className="text-xs border border-[#e4ebf2] rounded-lg px-3 py-2 hover:bg-white inline-flex items-center gap-1.5 bg-white font-medium">
                      {busy === `health:${f.slug}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Stethoscope className="w-3.5 h-3.5" />}
                      Run checks
                    </button>
                    {(() => {
                      const shown = health[f.slug] ?? f.lastCheck?.checks ?? null;
                      if (!shown) return <span className="text-[10px] text-[#697a91]">Tests everything, including a test lead that must get the welcome text. The funnel goes live by itself when every line is ✓.</span>;
                      return (
                        <div className="w-full grid md:grid-cols-2 gap-1 mt-1">
                          {shown.map((c) => (
                            <div key={c.name} className="text-xs flex items-start gap-2">
                              {c.ok ? <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#15803d]" />
                                : c.pending ? <Loader2 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#b45309]" />
                                : <X className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#b91c1c]" />}
                              <span><span className="text-[#1c2b3a]">{c.name}</span> <span className="text-[#697a91]">— {c.note}</span></span>
                            </div>
                          ))}
                          {!health[f.slug] && f.lastCheck && <span className="text-[10px] text-[#697a91] md:col-span-2">Last checked {ago(f.lastCheck.at)}</span>}
                        </div>
                      );
                    })()}
                  </div>
                  {/* Step 5 — the ads already carry the client's GHL funnel link
                      and that link must NOT change (a new ad URL resets Meta's
                      learning phase), so most launches need a GHL URL Redirect
                      from the ad link onto this funnel (user, 2026-09-19). The
                      SOP is the zero-flash cutover: rename the old page to -old
                      (keeps a rollback copy), then 301 the original path here.
                      Verified live before Go live, in that order. */}
                  {(() => {
                    const adPath = (() => { try { return new URL(adUrlForm.trim()).pathname.replace(/\/+$/, ""); } catch { return ""; } })();
                    const verifiedNow = !!redirectVerify?.ok;
                    const verifiedBefore = !!f.redirectVerifiedAt && f.adRedirect === "yes";
                    const needsVerify = redirectChoice === "yes" && !verifiedNow && !verifiedBefore;
                    const pick = (v: "yes" | "no") => {
                      setRedirectChoice(v); setRedirectVerify(null);
                      if (v !== f.adRedirect) void act("extras", f.slug, { adRedirect: v });
                    };
                    return (<>
                  <div className="border-t border-[#eef2f6] pt-3 grid gap-1.5 justify-items-start">
                    <p className="text-[11px] font-bold text-[#0b7f7f]">Step 5 &middot; Redirect the ad link here?</p>
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" onClick={() => pick("yes")}
                        className={cn("text-xs rounded-lg px-3 py-1.5 border font-medium",
                          redirectChoice === "yes" ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "border-[#e4ebf2] bg-white hover:bg-[#f6f9fc] text-[#1c2b3a]")}>
                        Yes — redirect the GHL link
                      </button>
                      <button type="button" onClick={() => pick("no")}
                        className={cn("text-xs rounded-lg px-3 py-1.5 border font-medium",
                          redirectChoice === "no" ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "border-[#e4ebf2] bg-white hover:bg-[#f6f9fc] text-[#1c2b3a]")}>
                        No — the ads will use the one-box link directly
                      </button>
                    </div>
                    {redirectChoice === "yes" && (
                      <div className="w-full border border-[#e4ebf2] rounded-xl p-3 grid gap-2 text-xs bg-white">
                        <label className="grid gap-0.5">
                          <span className="text-[10px] font-medium text-[#697a91]">Ad link (the GHL funnel URL running in the ads)</span>
                          <input value={adUrlForm} placeholder="https://pmu-care.com/care-pmu-survey-12"
                            onChange={(e) => { setAdUrlForm(e.target.value); setRedirectVerify(null); }}
                            className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                        </label>
                        <div className="grid gap-1.5 text-[#697a91]">
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input type="checkbox" className="mt-0.5" checked={sop5.renamed}
                              onChange={(e) => { setSop5((x) => ({ ...x, renamed: e.target.checked })); setRedirectVerify(null); }} />
                            <span>1. Survey step path: add <CopyChip text="-old" onCopied={() => setToast("Copied ✓")} /> at the end.</span>
                          </label>
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input type="checkbox" className="mt-0.5" checked={sop5.redirect}
                              onChange={(e) => { setSop5((x) => ({ ...x, redirect: e.target.checked })); setRedirectVerify(null); }} />
                            <span>2. URL Redirect:{" "}
                              {adPath ? <CopyChip text={adPath} onCopied={() => setToast("Copied ✓")} /> : <i>paste the ad link above first</i>}
                              {" "}&rarr;{" "}
                              <CopyChip text={f.url.replace(`.com/${f.slug}`, `.com/s/${f.slug}`)} onCopied={() => setToast("Copied ✓")} /></span>
                          </label>
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input type="checkbox" className="mt-0.5" checked={sop5.workflow}
                              onChange={(e) => { setSop5((x) => ({ ...x, workflow: e.target.checked })); setRedirectVerify(null); }} />
                            <span>3. Workflow <b>CC- Funnel Survey</b>: add a Contact Tag trigger{" "}
                              <CopyChip text="onebox-survey" onCopied={() => setToast("Copied ✓")} />
                              {" "}(+ the same tag as an OR condition in the program branch), Publish.</span>
                          </label>
                          <span>4. Verify, then Go live.</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" onClick={() => void verifyRedirect(f.slug)}
                            disabled={!!redirectVerify?.loading || !(sop5.renamed && sop5.redirect && sop5.workflow)}
                            title={!(sop5.renamed && sop5.redirect && sop5.workflow) ? "Tick the three GHL steps first" : undefined}
                            className="text-xs rounded-lg px-3 py-2 bg-[#0e9c9c] text-white font-medium disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5">
                            {redirectVerify?.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Stethoscope className="w-3.5 h-3.5" />}
                            {redirectVerify?.checks ? "Re-check" : "Verify redirect"}
                          </button>
                          {verifiedBefore && !redirectVerify?.checks && (
                            <span className="text-[#15803d]">&#10004; verified {new Date(f.redirectVerifiedAt as string).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                          )}
                        </div>
                        {redirectVerify?.error && <span className="text-[#b91c1c]">{redirectVerify.error}</span>}
                        {redirectVerify?.checks && !redirectVerify.loading && (
                          <div className="grid gap-0.5">
                            <span className={redirectVerify.checks.redirectLive ? "text-[#15803d]" : "text-[#b91c1c]"}>
                              {redirectVerify.checks.redirectLive
                                ? `✓ Ad link redirects to ${redirectVerify.target}`
                                : `✗ ${redirectVerify.checks.redirectNote}`}
                            </span>
                            <span className={redirectVerify.checks.originalKept ? "text-[#15803d]" : "text-[#697a91]"}>
                              {redirectVerify.checks.originalKept ? "✓ " : "· "}{redirectVerify.checks.originalNote}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                    {redirectChoice === "no" && (
                      <span className="text-[10px] text-[#697a91]">OK — no redirect. Use this link in the ads (click to copy):{" "}
                        <CopyChip text={f.url} onCopied={() => setToast("Ad link copied ✓")} /></span>
                    )}
                  </div>
                  <div className="border-t border-[#eef2f6] pt-3 grid gap-1 justify-items-start">
                    <p className="text-[11px] font-bold text-[#0b7f7f]">Step 6 &middot; Live</p>
                    {f.status === "live" ? (
                      <span className="text-xs font-medium text-[#15803d]">&#10004; This funnel is live</span>
                    ) : (
                      <span className="text-[11px] text-[#697a91]">
                        Goes live by itself when every check in Step 4 is ✓.
                        {needsVerify ? <span className="text-[#c2410c]"> Verify the redirect in Step 5 first.</span>
                          : verifiedNow ? <span className="text-[#15803d]"> Redirect is live — checks are running now.</span> : null}
                      </span>
                    )}
                  </div>
                    </>);
                  })()}
                  {isAdmin && (
                    <div className="border-t border-[#eef2f6] pt-2">
                      <button onClick={() => { const open = abFor === f.slug; setAbFor(open ? null : f.slug); if (!open) { if (!abOrigUrl) setAbOrigUrl(f.oldFunnelUrl || ""); void loadAb(f.slug); } }}
                        className="text-[11px] text-[#697a91] hover:text-[#1c2b3a] hover:underline">
                        Advanced &middot; Split test vs the original GHL funnel {abFor === f.slug ? "▲" : "▸"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {abFor === f.slug && (
                <div className="mt-3 border-t border-[#eef2f6] pt-3">
                  {abBusy && !ab[f.slug] ? (
                    <div className="text-xs text-[#697a91]"><Loader2 className="w-3.5 h-3.5 animate-spin inline" /> Loading…</div>
                  ) : !ab[f.slug]?.experiment ? (
                    <div className="grid gap-2">
                      <div className="flex gap-1.5">
                        <button onClick={() => setAbMode("original")}
                          className={cn("text-xs rounded-lg px-2.5 py-1 border",
                            abMode === "original" ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "border-[#e4ebf2] hover:bg-[#f6f9fc]")}>
                          vs original funnel
                        </button>
                        <button onClick={() => setAbMode("versions")}
                          className={cn("text-xs rounded-lg px-2.5 py-1 border",
                            abMode === "versions" ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "border-[#e4ebf2] hover:bg-[#f6f9fc]")}>
                          two versions of this funnel
                        </button>
                      </div>
                      {abMode === "original" ? (
                        <div className="grid gap-2">
                    <input id={`ab-orig-${f.slug}`} placeholder="Original funnel URL at its -ab-ghl address (e.g. https://pmu-care.com/their-survey-ab-ghl)"
                      value={abOrigUrl}
                      onChange={(e) => { setAbOrigUrl(e.target.value); setStartVerify(null); }}
                      className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                    <div className="border border-[#e4ebf2] rounded-xl p-3 grid gap-1.5 text-xs">
                      <b className="text-[11px] text-[#1c2b3a]">Start-test SOP — do each step in GHL, tick it, then run the check:</b>
                      <label className="flex items-start gap-2 cursor-pointer text-[#697a91]">
                        <input type="checkbox" className="mt-0.5" checked={sop.renamed}
                          onChange={(e) => { setSop((x) => ({ ...x, renamed: e.target.checked })); setStartVerify(null); }} />
                        <span>1. Rename the original page: add{" "}
                          <CopyChip text="-ab-ghl" onCopied={() => setToast("Copied ✓")} /> to the END of its path
                          (don&rsquo;t retype the whole path)</span>
                      </label>
                      <label className="flex items-start gap-2 cursor-pointer text-[#697a91]">
                        <input type="checkbox" className="mt-0.5" checked={sop.redirect}
                          onChange={(e) => { setSop((x) => ({ ...x, redirect: e.target.checked })); setStartVerify(null); }} />
                        <span>2. URL Redirect (Sites → URL Redirects):{" "}
                          {adUrlFromRenamed(abOrigUrl) ? (
                            <CopyChip text={adUrlFromRenamed(abOrigUrl).replace(/^https?:\/\/[^/]+/, "")} onCopied={() => setToast("Copied ✓")} />
                          ) : (
                            <i>paste the -ab-ghl URL above first</i>
                          )}{" "}
                          →{" "}
                          <CopyChip text={f.url.replace(`.com/${f.slug}`, `.com/s/${f.slug}`)} onCopied={() => setToast("Copied ✓")} /></span>
                      </label>
                      <label className="flex items-start gap-2 cursor-pointer text-[#697a91]">
                        <input type="checkbox" className="mt-0.5" checked={sop.values}
                          onChange={(e) => { setSop((x) => ({ ...x, values: e.target.checked })); setStartVerify(null); }} />
                        <span>3. Values filled &amp; health check green</span>
                      </label>
                      <label className="flex items-start gap-2 cursor-pointer text-[#697a91]">
                        <input type="checkbox" className="mt-0.5" checked={sop.workflow}
                          onChange={(e) => { setSop((x) => ({ ...x, workflow: e.target.checked })); setStartVerify(null); }} />
                        <span>4. Workflow <b>CC- Funnel Survey &rarr; (V1/V2/V3)</b>: add a Contact Tag trigger{" "}
                          <CopyChip text="onebox-survey" onCopied={() => setToast("Copied ✓")} />
                          {" "}+ the same tag as an OR condition in the <b>(V3)</b> branch, then Publish
                          (manual — the check can&rsquo;t verify this one)</span>
                      </label>
                      {!startVerify && (
                        <button onClick={() => void verifyStart(f.slug)}
                          disabled={!(sop.renamed && sop.redirect && sop.values && sop.workflow)}
                          className="justify-self-start border border-[#e4ebf2] rounded-lg px-2.5 py-1 hover:bg-[#f6f9fc] disabled:opacity-40 disabled:cursor-not-allowed">
                          Run verification
                        </button>
                      )}
                      {startVerify?.loading && <span className="text-[#697a91]">Checking the live wiring…</span>}
                      {startVerify?.error && <span className="text-[#b91c1c]">{startVerify.error}</span>}
                      {startVerify?.checks && !startVerify.loading && (
                        <>
                          <span className={startVerify.checks.originalReady ? "text-[#15803d]" : "text-[#b91c1c]"}>
                            {startVerify.checks.originalReady
                              ? "✓ Original funnel is live at its renamed address"
                              : `✗ Original funnel: ${startVerify.checks.originalNote}`}
                          </span>
                          <span className={startVerify.checks.redirectLive ? "text-[#15803d]" : "text-[#b91c1c]"}>
                            {startVerify.checks.redirectLive
                              ? "✓ Ad URL redirects to the splitter"
                              : `✗ Ad URL: ${startVerify.checks.redirectNote}`}
                          </span>
                          <span className={startVerify.checks.oneboxReady ? "text-[#15803d]" : "text-[#b91c1c]"}>
                            {startVerify.checks.oneboxReady
                              ? "✓ One-box funnel is live and configured"
                              : `✗ One-box: ${startVerify.checks.oneboxNote}`}
                          </span>
                          {startVerify.adUrl && (
                            <span className="text-[#697a91] break-all">ad link tested: {startVerify.adUrl}</span>
                          )}
                          {startVerify.ok && startVerify.namedRight === false && (
                            <span className="text-[#c2410c]">note: the path doesn&rsquo;t end in -ab-ghl — the team won&rsquo;t see the test marker</span>
                          )}
                          <button onClick={() => void verifyStart(f.slug)}
                            className="justify-self-start border border-[#e4ebf2] rounded-lg px-2.5 py-1 hover:bg-[#f6f9fc]">
                            Re-check
                          </button>
                        </>
                      )}
                    </div>
                          <button
                            onClick={() => {
                              const target = abOrigUrl.trim();
                              if (!target) { setToast("Add the original funnel URL under Start Setup first"); return; }
                              void abAct(f.slug, {
                                action: "create", slug: f.slug, name: "Original vs One-Box",
                                variants: [
                                  { vkey: "a", label: "Original GHL funnel", kind: "external", target, weight: 50 },
                                  { vkey: "b", label: "One-box funnel", kind: "onebox", weight: 50 },
                                ],
                              });
                            }}
                            disabled={abBusy || !startVerify?.ok || verifySlug !== f.slug}
                            className="justify-self-start text-xs rounded-lg px-3 py-2 bg-[#0e9c9c] text-white font-medium disabled:opacity-40 disabled:cursor-not-allowed">
                            {startVerify?.ok && verifySlug === f.slug ? "Verified — start 50/50 test" : "Start 50/50 test (verify first)"}
                          </button>
                        </div>
                      ) : (
                        <div className="grid gap-2">
                          <p className="text-[11px] text-[#697a91]">
                            Version A is the funnel exactly as it is. Fill only what Version B should say differently —
                            empty fields stay the same.
                          </p>
                          <div className="grid md:grid-cols-3 gap-2">
                            <input placeholder="Version B name (e.g. Urgency headline)" value={abB.label}
                              onChange={(e) => setAbB((x) => ({ ...x, label: e.target.value }))}
                              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                            <input placeholder="Headline (Fill Out Our Quiz…)" value={abB.headline}
                              onChange={(e) => setAbB((x) => ({ ...x, headline: e.target.value }))}
                              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                            <input placeholder="Subheadline ((30 Seconds))" value={abB.sub}
                              onChange={(e) => setAbB((x) => ({ ...x, sub: e.target.value }))}
                              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                            <input placeholder="Congrats line" value={abB.congrats}
                              onChange={(e) => setAbB((x) => ({ ...x, congrats: e.target.value }))}
                              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                            <input placeholder="Offer text ($200 OFF …)" value={abB.offer}
                              onChange={(e) => setAbB((x) => ({ ...x, offer: e.target.value }))}
                              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                            <input placeholder="Booking headline" value={abB.bookingHead}
                              onChange={(e) => setAbB((x) => ({ ...x, bookingHead: e.target.value }))}
                              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                            <input placeholder="Deposit headline" value={abB.depositHead}
                              onChange={(e) => setAbB((x) => ({ ...x, depositHead: e.target.value }))}
                              className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
                          </div>
                          <div>
                            <button
                              onClick={() => {
                                const override: Record<string, string> = {};
                                for (const k of ["headline", "sub", "congrats", "offer", "bookingHead", "depositHead"] as const) {
                                  if (abB[k].trim()) override[k] = abB[k].trim();
                                }
                                if (!Object.keys(override).length) { setToast("Give Version B at least one difference"); return; }
                                void abAct(f.slug, {
                                  action: "create", slug: f.slug, name: "Funnel versions",
                                  variants: [
                                    { vkey: "a", label: "Version A (current)", kind: "onebox", weight: 50 },
                                    { vkey: "b", label: abB.label.trim() || "Version B", kind: "onebox", weight: 50, config_override: override },
                                  ],
                                });
                              }}
                              disabled={abBusy}
                              className="text-xs rounded-lg px-3 py-2 bg-[#0e9c9c] text-white font-medium disabled:opacity-60">
                              Start 50/50 version test
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <b className="text-xs text-[#1c2b3a]">{ab[f.slug].experiment!.name}</b>
                        <span className={cn("text-[10px] font-semibold rounded-full px-2 py-0.5 border",
                          ab[f.slug].experiment!.status === "running"
                            ? "bg-[#e7f6ec] text-[#15803d] border-[#bfe3cd]"
                            : "bg-[#fff3e6] text-[#c2410c] border-[#fdba74]")}>
                          {ab[f.slug].experiment!.status.toUpperCase()}
                        </span>
                        <span className="text-[11px] text-[#697a91]">
                          since {new Date(ab[f.slug].experiment!.startedAt).toLocaleDateString()}
                          {ab[f.slug].spendWindow
                            ? ` · spend: ${ab[f.slug].spendWindow}${ab[f.slug].spendOwner ? ` (${ab[f.slug].spendOwner})` : ""}`
                            : " · no spend data — set the ad-spend owner name in Extras"}
                        </span>
                        <div className="flex-1" />
                        <button onClick={() => void loadAb(f.slug)} disabled={abBusy}
                          className="text-xs border border-[#e4ebf2] rounded-lg px-2.5 py-1 hover:bg-[#f6f9fc]">
                          {abBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : "Refresh"}
                        </button>
                        <button onClick={() => {
                          const exp = ab[f.slug].experiment!;
                          if (exp.status === "running") {
                            setEndTest({ slug: f.slug, id: exp.id });
                            setEndChoice("onebox");
                            setEndVerify(null);
                          } else {
                            void abAct(f.slug, { action: "status", id: exp.id, status: "running" });
                          }
                        }}
                          disabled={abBusy}
                          className="text-xs border border-[#e4ebf2] rounded-lg px-2.5 py-1 hover:bg-[#f6f9fc]">
                          {ab[f.slug].experiment!.status === "running" ? "Pause test" : "Resume"}
                        </button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="text-[#697a91]">
                            <tr className="text-left">
                              <th className="py-1 pr-3 font-medium">Variant</th>
                              <th className="py-1 pr-3 font-medium">Visitors</th>
                              <th className="py-1 pr-3 font-medium">Leads</th>
                              <th className="py-1 pr-3 font-medium">Lead rate</th>
                              <th className="py-1 pr-3 font-medium">{f.template === "b2b" ? "Booked calls" : "Picked time"}</th>
                              {/* Deposits are a client-funnel concept — the B2B test books free calls. */}
                              {f.template !== "b2b" && (<>
                                <th className="py-1 pr-3 font-medium">Deposits</th>
                                <th className="py-1 pr-3 font-medium">AI deposits</th>
                              </>)}
                              <th className="py-1 pr-3 font-medium">{f.template === "b2b" ? "Call rate" : "Pick rate"}</th>
                              {f.template === "b2b" && (<>
                                <th className="py-1 pr-3 font-medium">Showed</th>
                                <th className="py-1 pr-3 font-medium">Closed</th>
                                <th className="py-1 pr-3 font-medium">Close rate</th>
                              </>)}
                              <th className="py-1 pr-3 font-medium">Spend</th>
                              <th className="py-1 pr-3 font-medium">{f.template === "b2b" ? "Cost / call" : "Cost / booking"}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {ab[f.slug].variants.map((v) => {
                              const best = ab[f.slug].variants
                                .filter((x) => x.costPerBooking != null)
                                .sort((a, b) => (a.costPerBooking! - b.costPerBooking!))[0];
                              const isBest = !!best && best.vkey === v.vkey && ab[f.slug].variants.filter((x) => x.costPerBooking != null).length > 1;
                              return (
                                <tr key={v.vkey} className="border-t border-[#eef2f6]">
                                  <td className="py-1.5 pr-3">
                                    <span className="text-[#1c2b3a] font-medium">{v.label}</span>
                                    {isBest && <span className="ml-1.5 text-[10px] font-semibold text-[#15803d]">best</span>}
                                    {v.kind === "onebox" && (
                                      <a href={`${f.url}?ob_e=${ab[f.slug].experiment!.id}&ob_v=${v.vkey}`} target="_blank" rel="noopener"
                                        className="ml-1.5 text-[10px] text-[#0e9c9c] hover:underline">preview</a>
                                    )}
                                    {!!v.overrides?.length && (
                                      <div className="text-[10px] text-[#697a91]">changes: {v.overrides.join(", ")}</div>
                                    )}
                                  </td>
                                  <td className="py-1.5 pr-3">{v.visitors}</td>
                                  <td className="py-1.5 pr-3">
                                    {v.leads != null ? v.leads
                                      : v.kind === "external" ? <span className="text-[10px] text-[#97a5b8]" title="This side's form-fills live in GHL contacts — not visible from here (not zero)">in GHL</span> : "—"}
                                  </td>
                                  <td className="py-1.5 pr-3">{v.leadRate != null ? `${v.leadRate}%` : "—"}</td>
                                  <td className="py-1.5 pr-3">{v.picked ?? "—"}</td>
                                  {f.template !== "b2b" && (<>
                                    <td className="py-1.5 pr-3">
                                      {v.deposits != null ? v.deposits
                                        : v.kind === "external" ? <span className="text-[10px] text-[#97a5b8]" title="This side's deposits live in Commas — not visible from here (not zero)">in Commas</span> : "—"}
                                    </td>
                                    <td className="py-1.5 pr-3 text-[#7c3aed] font-medium">{v.aiDeposits != null ? v.aiDeposits : "—"}</td>
                                  </>)}
                                  <td className="py-1.5 pr-3">{v.pickRate != null ? `${v.pickRate}%` : "—"}</td>
                                  {f.template === "b2b" && (<>
                                    <td className="py-1.5 pr-3">{v.outcomes ? v.outcomes.showed : "—"}</td>
                                    <td className="py-1.5 pr-3 font-semibold text-[#15803d]" title={v.outcomes?.closedNames?.join(", ") || undefined}>
                                      {v.outcomes ? v.outcomes.closed : "—"}
                                    </td>
                                    <td className="py-1.5 pr-3">
                                      {v.outcomes && v.outcomes.calls ? `${Math.round((v.outcomes.closed / v.outcomes.calls) * 1000) / 10}%` : "—"}
                                    </td>
                                  </>)}
                                  <td className="py-1.5 pr-3">{v.spend != null ? `$${v.spend}` : "—"}</td>
                                  <td className="py-1.5 pr-3 font-semibold text-[#1c2b3a]">
                                    {v.costPerBooking != null ? `$${v.costPerBooking}` : "—"}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

            </div>
            </Fragment>
          ))}
          {/* Optimizer lives at the very bottom of the tab (user, 2026-09-14) —
              the funnels themselves come first. Admins only. */}
          {isAdmin && (
          <div className="border border-[#f0c987] rounded-xl bg-white p-4">
            <button onClick={() => setOptimizerOpen(!optimizerOpen)}
              className="w-full flex flex-wrap items-center gap-2 text-sm font-medium text-[#1c2b3a]">
              🧠 Optimizer — B2C funnels
              {insights && insights.open.length > 0 && (
                <span className="text-[11px] font-semibold rounded-full px-2 py-0.5 bg-[#fff3e6] text-[#c2410c] border border-[#fdba74]">
                  {insights.open.length} flag{insights.open.length === 1 ? "" : "s"} waiting for you
                </span>
              )}
              <span className="ml-auto text-[#697a91]">{optimizerOpen ? "▲" : "▼"}</span>
            </button>
            {optimizerOpen && (<>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <p className="text-[11px] text-[#697a91]">
                Watches every live B2C funnel daily, optimizing for deposits. Once a client has enough data it flags the
                problem, the evidence, and a fix. Approving records the plan — it does not run the fix; a person (or Claude, when asked) does.
              </p>
              <div className="flex-1" />
              <button onClick={() => void scanNow()} disabled={scanBusy}
                className="text-xs border border-[#e4ebf2] rounded-lg px-2.5 py-1 hover:bg-[#f6f9fc] inline-flex items-center gap-1.5 disabled:opacity-50">
                {scanBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Scan now
              </button>
            </div>
            {insights === null ? (
              <div className="mt-2 text-xs text-[#697a91]"><Loader2 className="w-3.5 h-3.5 animate-spin inline" /></div>
            ) : insights.open.length === 0 ? (
              <div className="mt-2 text-xs text-[#697a91]">No open flags — every funnel is inside its normal range right now.</div>
            ) : (
              <div className="mt-2 space-y-2">
                {insights.open.map((ins) => (
                  <div key={ins.id} className="border border-[#f4dcb8] rounded-lg bg-[#fffcf6] p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="text-sm text-[#1c2b3a]">{ins.clientName}</b>
                      <span className="text-[13px] font-medium text-[#b45309]">{ins.problem}</span>
                    </div>
                    <div className="text-xs text-[#425466] mt-1"><b className="text-[#697a91]">Why:</b> {ins.why}</div>
                    <div className="text-xs text-[#425466] mt-1"><b className="text-[#0b7f7f]">Fix I suggest:</b> {ins.solution}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button onClick={() => void decideInsight(ins.id, "approve")} disabled={decideBusy === ins.id}
                        className="text-xs bg-[#0e9c9c] text-white rounded-md px-3 py-1 hover:bg-[#0b8383] disabled:opacity-50 inline-flex items-center gap-1">
                        {decideBusy === ins.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} Approve
                      </button>
                      <button onClick={() => { setDenyFor(denyFor === ins.id ? null : ins.id); setDenyReason(""); setDenySuggestion(""); }}
                        className={cn("text-xs border rounded-md px-3 py-1",
                          denyFor === ins.id ? "border-[#fca5a5] bg-[#fef2f2] text-[#b91c1c]" : "border-[#e4ebf2] hover:bg-white text-[#697a91]")}>
                        Deny…
                      </button>
                    </div>
                    {denyFor === ins.id && (
                      <div className="mt-2 grid gap-1.5">
                        <input placeholder="Why deny? (required if no suggestion)" value={denyReason}
                          onChange={(e) => setDenyReason(e.target.value)}
                          className="border border-[#e4ebf2] rounded-md px-2.5 py-1.5 text-xs" />
                        <input placeholder="Or suggest a different fix — we'll do yours instead (optional)" value={denySuggestion}
                          onChange={(e) => setDenySuggestion(e.target.value)}
                          className="border border-[#e4ebf2] rounded-md px-2.5 py-1.5 text-xs" />
                        <button onClick={() => void decideInsight(ins.id, "deny", denyReason, denySuggestion)}
                          disabled={decideBusy === ins.id || (!denyReason.trim() && !denySuggestion.trim())}
                          className="justify-self-start text-xs border border-[#fca5a5] text-[#b91c1c] rounded-md px-3 py-1 hover:bg-[#fef2f2] disabled:opacity-40">
                          Confirm deny
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {insights && insights.decided.length > 0 && (
              <div className="mt-2">
                <button onClick={() => setShowDecided(!showDecided)} className="text-[11px] text-[#697a91] hover:underline">
                  {showDecided ? "▲ hide" : "▼ show"} recent decisions ({insights.decided.length})
                </button>
                {showDecided && (
                  <div className="mt-1 space-y-1">
                    {insights.decided.map((ins) => (
                      <div key={ins.id} className="text-[11px] text-[#697a91]">
                        <span className={ins.status === "approved" ? "text-[#15803d]" : "text-[#b91c1c]"}>
                          {ins.status === "approved" ? "✓ approved" : "✗ denied"}
                        </span>{" "}
                        <b className="text-[#425466]">{ins.clientName}</b> — {ins.problem}
                        {ins.deny_reason ? <span className="italic"> · “{ins.deny_reason}”</span> : null}
                        {ins.user_suggestion ? <span className="italic"> · your fix: “{ins.user_suggestion}”</span> : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            </>)}
          </div>
          )}
        </div>
      )}

      {endTest && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setEndTest(null)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-lg w-full p-5 grid gap-3"
            onClick={(e) => e.stopPropagation()}>
            <b className="text-sm text-[#1c2b3a]">Pause this split test — where should traffic go?</b>

            <label className={cn("flex items-start gap-2.5 border rounded-xl p-3 cursor-pointer",
              endChoice === "onebox" ? "border-[#0e9c9c] bg-[#f0fafa]" : "border-[#e4ebf2]")}>
              <input type="radio" className="mt-0.5" checked={endChoice === "onebox"}
                onChange={() => { setEndChoice("onebox"); setEndVerify(null); }} />
              <span className="text-xs text-[#697a91]">
                <b className="block text-[#1c2b3a]">Everything to the one-box</b>
                No GHL changes needed. With the test paused, the splitter sends 100% of visitors
                (new and returning) to the one-box funnel — the ad link keeps working as is.
              </span>
            </label>

            <label className={cn("flex items-start gap-2.5 border rounded-xl p-3 cursor-pointer",
              endChoice === "original" ? "border-[#0e9c9c] bg-[#f0fafa]" : "border-[#e4ebf2]")}>
              <input type="radio" className="mt-0.5" checked={endChoice === "original"}
                onChange={() => { setEndChoice("original"); setEndVerify(null); }} />
              <span className="text-xs text-[#697a91]">
                <b className="block text-[#1c2b3a]">Back to the original GHL funnel</b>
                Do the two GHL steps first — <b>1)</b> delete the URL Redirect on the ad path,
                then <b>2)</b> rename the page back (remove <code>-ab-ghl</code>).
                Both are checked live before you can pause.
              </span>
            </label>

            {endChoice === "original" && (
              <div className="border border-[#e4ebf2] rounded-xl p-3 grid gap-1.5 text-xs">
                {!endVerify && (
                  <button onClick={() => void verifyRevert(endTest.id)}
                    className="justify-self-start border border-[#e4ebf2] rounded-lg px-2.5 py-1 hover:bg-[#f6f9fc]">
                    Check GHL now
                  </button>
                )}
                {endVerify?.loading && <span className="text-[#697a91]">Checking the ad link…</span>}
                {endVerify?.error && <span className="text-[#b91c1c]">{endVerify.error}</span>}
                {endVerify && !endVerify.loading && !endVerify.error && (
                  endVerify.applicable === false ? (
                    <span className="text-[#697a91]">
                      This test has no original-funnel side (it compares two one-box versions) — nothing to verify in GHL.
                    </span>
                  ) : (
                    <>
                      <span className={endVerify.redirectGone ? "text-[#15803d]" : "text-[#b91c1c]"}>
                        {endVerify.redirectGone
                          ? "✓ Step 1 — URL Redirect deleted"
                          : "✗ Step 1 — the ad link still lands on the splitter. Delete the redirect in GHL → Sites → URL Redirects, then re-check."}
                      </span>
                      <span className={endVerify.pageBack ? "text-[#15803d]" : endVerify.redirectGone ? "text-[#b91c1c]" : "text-[#697a91]"}>
                        {endVerify.pageBack
                          ? "✓ Step 2 — the original page is back on the ad path"
                          : endVerify.redirectGone
                            ? "✗ Step 2 — the ad link is a dead 404: ad clicks are being wasted right now. Rename the page path back (remove -ab-ghl), then re-check."
                            : "· Step 2 — checked once step 1 passes"}
                      </span>
                      <span className="text-[#697a91] break-all">checked: {endVerify.adUrl}</span>
                      <button onClick={() => void verifyRevert(endTest.id)}
                        className="justify-self-start border border-[#e4ebf2] rounded-lg px-2.5 py-1 hover:bg-[#f6f9fc]">
                        Re-check
                      </button>
                    </>
                  )
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button onClick={() => setEndTest(null)}
                className="text-xs border border-[#e4ebf2] rounded-lg px-3 py-1.5 hover:bg-[#f6f9fc]">
                Cancel
              </button>
              <button
                disabled={abBusy || (endChoice === "original"
                  && !(endVerify && !endVerify.loading && !endVerify.error
                    && (endVerify.applicable === false || (endVerify.redirectGone && endVerify.pageBack))))}
                onClick={() => { void abAct(endTest.slug, { action: "status", id: endTest.id, status: "paused" }); setEndTest(null); }}
                className="text-xs bg-[#0e9c9c] text-white rounded-lg px-3 py-1.5 hover:bg-[#0b8383] disabled:opacity-40 disabled:cursor-not-allowed">
                Confirm &amp; pause
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
