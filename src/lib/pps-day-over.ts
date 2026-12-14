// PPS: a visit is billable only from the DAY AFTER the appointment, in the
// studio's own time (owner, 12/14/2026): "we only want to charge the
// permanent makeup artist the day after, so we can know it is a session done
// for sure." Same rule as pps_visit_day_over() in
// supabase/pps-charge-day-after.sql (the deposit path); this copy guards the
// calendar-booked path, which is filtered here in code.
//
// The local day comes from the appointment's own GHL start time, which
// carries the studio's UTC offset ("2026-12-07T13:00:00-05:00"). Without an
// offset, Hawaii (-10:00) is used: the latest midnight in the US, so a
// missing offset can only make us wait longer, never bill early.

const FALLBACK_OFFSET_MIN = -10 * 60;

export function offsetMinutes(raw: string | null | undefined): number {
  const m = String(raw ?? "").match(/([+-])(\d{2}):(\d{2})$/);
  if (!m) return FALLBACK_OFFSET_MIN;
  const v = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === "-" ? -v : v;
}

function localDay(ms: number, offMin: number): string {
  return new Date(ms + offMin * 60_000).toISOString().slice(0, 10);
}

/** True once the appointment's local calendar day is over. */
export function visitDayOver(startIso: string | null | undefined, raw: string | null | undefined, nowMs = Date.now()): boolean {
  if (!startIso) return false;
  const st = Date.parse(startIso);
  if (!Number.isFinite(st)) return false;
  const off = offsetMinutes(raw);
  return localDay(st, off) < localDay(nowMs, off);
}

type Svc = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** GHL start times (with offset) for calendar-booked appointment ids ("cal:<id>" or "<id>"). */
export async function calendarStartRaw(svc: Svc, apptIds: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const ids = [...new Set(apptIds.map((a) => a.replace(/^cal:/, "")))];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await svc.from("ghl_appointments").select("id, start_raw:raw->>startTime").in("id", ids.slice(i, i + 200));
    for (const r of (data ?? []) as Array<{ id: string; start_raw: string | null }>) {
      out.set(r.id, r.start_raw);
      out.set(`cal:${r.id}`, r.start_raw);
    }
  }
  return out;
}
