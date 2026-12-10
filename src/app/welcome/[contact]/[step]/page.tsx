import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/server";
import { agencyToken, fetchContact, findLaunchCall, formDone, isContactId, loadOrCreate, markDone, TOTAL_STEPS, type LaunchCall } from "@/lib/ppa-onboarding";
import { WelcomeStep } from "./WelcomeStep";

/* Pay-per-appointment onboarding, step <n> of 10, by her personal link
   (src/lib/ppa-onboarding.ts). Public: the link is the access. */
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "New Client Onboarding · PMU Bookings On Demand",
  robots: { index: false, follow: false },
};

/* Look-only preview: a sample call so the thank-you box shows. */
const SAMPLE_CALL = { at: "2026-12-14T21:30:00.000Z", end: "2026-12-14T22:15:00.000Z", zoom: "https://zoom.us/" };

export default async function WelcomeStepPage({ params }: { params: { contact: string; step: string } }) {
  const n = Number(params.step);
  /* /welcome/preview/<n>: the same page with nobody's data and nothing
     saved — for the team and the owner to look at it. */
  if (params.contact === "preview") {
    if (!Number.isInteger(n) || n < 1 || n > TOTAL_STEPS) redirect("/welcome/preview/1");
    return <WelcomeStep contactId="preview" step={n} name="" email="" phone="" launchCallAt={null} watched={{}} formDone={false} call={n === 10 ? SAMPLE_CALL : null} />;
  }
  if (!isContactId(params.contact)) notFound();
  if (!Number.isInteger(n) || n < 1 || n > TOTAL_STEPS) redirect(`/welcome/${params.contact}/1`);
  const svc = createServiceClient();
  const got = await loadOrCreate(svc, params.contact).catch(() => null);
  if (!got) notFound();
  const r = got.row;
  const id = r.contact_id;

  /* Locks (owner 12/10): no step after 3 before the onboarding form is really
     sent, and no step 10 before a real launch call is booked — both proven
     on her GHL contact, so a typed-in link can't skip them. */
  let contact = got.contact;
  const needForm = n >= 4 && !r.steps?.["3"]?.done;
  const needCall = n === 10 && !r.launch_call_at;
  let call: LaunchCall | null = null; // step 10 = her thank-you page: time + Zoom + add-to-calendar
  if (needForm || n === 10 || ((n === 3 || n === 9) && !contact)) {
    const tok = await agencyToken();
    if (tok && !contact && (n === 3 || n === 9)) contact = await fetchContact(tok, id); // fresh name/email/phone to fill in
    if (needForm) {
      if (tok && await formDone(tok, id)) r.steps = await markDone(svc, r, 3);
      else redirect(`/welcome/${id}/3`);
    }
    if (n === 10) call = tok ? await findLaunchCall(tok, id) : null;
    if (needCall) {
      if (!call) redirect(`/welcome/${id}/9`);
      const now = new Date().toISOString();
      const patch = { launch_call_at: call.at, launch_checked_at: now, launch_booked_at: r.launch_booked_at ?? call.booked ?? now };
      r.steps = await markDone(svc, r, 9, patch);
      r.launch_call_at = call.at;
    }
  }
  return (
    <WelcomeStep
      contactId={r.contact_id}
      step={n}
      name={(contact?.name || r.name || "").replace(/\s+/g, " ").trim()}
      email={contact?.email || r.email || ""}
      phone={contact?.phone || r.phone || ""}
      formDone={Boolean(r.steps?.["3"]?.done)}
      launchCallAt={r.launch_call_at}
      call={call ? { at: call.at, end: call.end, zoom: call.zoom } : null}
      watched={Object.fromEntries(Object.entries(r.videos ?? {}).map(([k, v]) => [k, Math.round(v?.pct ?? 0)]))}
    />
  );
}
