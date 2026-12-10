"use client";
import { Loader2 } from "lucide-react";
import { useUser } from "@/lib/hooks/useUser";
import { PpaOffer } from "@/components/ppa-offer/PpaOffer";

// 💸 Pay per appointment offer — owner only (admins). See PpaOffer.
export default function PpaOfferPage() {
  const { role, loading } = useUser();
  if (loading) return <div className="p-6"><Loader2 className="w-5 h-5 animate-spin text-[#15B7AE]" /></div>;
  if (role !== "admin") return <div className="p-6 text-sm text-[#4a5a6e]">Owner only.</div>;
  return <PpaOffer />;
}
