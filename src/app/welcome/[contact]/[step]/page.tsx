import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/server";
import { isContactId, loadOrCreate, TOTAL_STEPS } from "@/lib/ppa-onboarding";
import { WelcomeStep } from "./WelcomeStep";

/* Pay-per-appointment onboarding, step <n> of 10, by her personal link
   (src/lib/ppa-onboarding.ts). Public: the link is the access. */
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "New Client Onboarding · PMU Bookings On Demand",
  robots: { index: false, follow: false },
};

export default async function WelcomeStepPage({ params }: { params: { contact: string; step: string } }) {
  const n = Number(params.step);
  /* /welcome/preview/<n>: the same page with nobody's data and nothing
     saved — for the team and the owner to look at it. */
  if (params.contact === "preview") {
    if (!Number.isInteger(n) || n < 1 || n > TOTAL_STEPS) redirect("/welcome/preview/1");
    return <WelcomeStep contactId="preview" step={n} name="" email="" phone="" launchCallAt={null} watched={{}} />;
  }
  if (!isContactId(params.contact)) notFound();
  if (!Number.isInteger(n) || n < 1 || n > TOTAL_STEPS) redirect(`/welcome/${params.contact}/1`);
  const got = await loadOrCreate(createServiceClient(), params.contact).catch(() => null);
  if (!got) notFound();
  const r = got.row;
  return (
    <WelcomeStep
      contactId={r.contact_id}
      step={n}
      name={got.contact?.name ?? r.name ?? ""}
      email={got.contact?.email ?? r.email ?? ""}
      phone={got.contact?.phone ?? r.phone ?? ""}
      launchCallAt={r.launch_call_at}
      watched={Object.fromEntries(Object.entries(r.videos ?? {}).map(([k, v]) => [k, Math.round(v?.pct ?? 0)]))}
    />
  );
}
