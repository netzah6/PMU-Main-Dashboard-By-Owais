import type { Metadata } from "next";
import { ProfitsPage } from "../[contact]/[step]/WelcomeStep";

export const metadata: Metadata = { title: "How Pricing Multiplies Profits | PMU Bookings On Demand", robots: { index: false } };

export default function Page() {
  return <ProfitsPage />;
}
