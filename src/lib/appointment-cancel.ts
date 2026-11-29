/* "The last booking wins" (owner rule, 2026-11-05): when a lead ends up with
   two appointments for one session — the AI's chat booking and the funnel's
   — the older one is cancelled by the system, not by a person.

   A plain API cancel does not hold. Any API change to an appointment
   re-fires the account's "Customer Booked Appointment" workflow, which turns
   it back into a hold 10 minutes later and then confirms it again, with a
   second "your appointment is confirmed" text (13 cancels reverted,
   2026-10-25). Taking the contact out of that workflow a few seconds after
   the cancel stops it: 17 cancels done this way stayed cancelled and sent
   no text. Cancelling never texts the lead. */
const GHL = "https://services.leadconnectorhq.com";
const BOOKED_WORKFLOW = /customer booked appointment/i;

export async function cancelAppointmentQuietly(
  token: string, locationId: string, contactId: string, appointmentId: string,
  opts: { alsoLeave?: RegExp[] } = {},
): Promise<boolean> {
  const H = { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" };
  let cancelled = false;
  for (let attempt = 0; attempt < 3 && !cancelled; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, attempt === 1 ? 400 : 1200));
    cancelled = await fetch(`${GHL}/calendars/events/appointments/${encodeURIComponent(appointmentId)}`, {
      method: "PUT", headers: { ...H, Version: "2021-04-15" }, body: JSON.stringify({ appointmentStatus: "cancelled" }),
    }).then((r) => r.ok).catch(() => false);
  }
  if (!cancelled) return false;
  await new Promise((r) => setTimeout(r, 5000));
  // Cancelled, but the workflow may bring it back: the caller keeps its alert open.
  return leaveBookingWorkflow(token, locationId, contactId, opts.alsoLeave);
}

/* Take a contact out of the account's "Customer Booked Appointment" workflow.
   That workflow waits 10 minutes and then turns a booking with no deposit
   into a hold ("invalid"). Out of it, the appointment stays as it is.
   true = nothing can change the appointment any more (the contact was taken
   out, or the account has no such workflow). */
export async function leaveBookingWorkflow(token: string, locationId: string, contactId: string, alsoLeave: RegExp[] = []): Promise<boolean> {
  // alsoLeave: other workflows that would act on this appointment later
  // (the AI-hold cleanup also leaves "Appointment Status Invalid -> Confirm").
  const r = await leaveWorkflows(token, locationId, contactId, [BOOKED_WORKFLOW, ...alsoLeave]);
  // No such workflow on the account = nothing can bring the appointment back.
  if (r.listed && !r.found.length) return true;
  return r.found.length > 0 && r.failed.length === 0;
}

export type LeaveResult = {
  listed: boolean;                                  // the account's workflow list could be read
  found: { id: string; name: string }[];            // workflows whose name matched (and the filter kept)
  removed: string[];                                // workflow ids GHL said OK to
  failed: { id: string; status: number }[];         // workflow ids GHL refused (status 0 = no answer)
};

/* Take a contact out of every workflow of the account whose NAME matches one
   of `names` (live list, never hard-coded ids). `keep` can narrow the matches
   further (e.g. only the workflow that runs on one calendar). The DELETE is
   per contact, not per run: every active run of that workflow for her ends.
   It never changes an appointment and never texts anyone. */
export async function leaveWorkflows(
  token: string, locationId: string, contactId: string, names: RegExp[],
  keep: (w: { id: string; name: string }) => boolean = () => true,
): Promise<LeaveResult> {
  const H = { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" };
  // Every call has a time limit: a hung GHL call fails (status 0) instead of holding the caller past its own deadline.
  const wr = await fetch(`${GHL}/workflows/?locationId=${encodeURIComponent(locationId)}`, { headers: { ...H, Version: "2021-07-28" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const wfs = wr?.ok ? ((((await wr.json().catch(() => null)) as { workflows?: Array<{ id?: string; name?: string }> } | null)?.workflows) ?? []) : [];
  const found = wfs
    .filter((w) => w.id && names.some((re) => re.test(String(w.name ?? ""))))
    .map((w) => ({ id: String(w.id), name: String(w.name ?? "") }))
    .filter(keep);
  const res: LeaveResult = { listed: !!wr?.ok, found, removed: [], failed: [] };
  for (const w of found) {
    const status = await fetch(`${GHL}/contacts/${encodeURIComponent(contactId)}/workflow/${encodeURIComponent(w.id)}`, {
      method: "DELETE", headers: { ...H, Version: "2021-07-28" }, signal: AbortSignal.timeout(20_000),
    }).then((r) => (r.ok ? 200 : r.status)).catch(() => 0);
    if (status === 200) res.removed.push(w.id);
    else res.failed.push({ id: w.id, status });
  }
  return res;
}
