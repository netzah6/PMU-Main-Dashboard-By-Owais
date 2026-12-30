"use client";
import { useState, useMemo, useCallback } from "react";
import { useTableData } from "@/lib/hooks/useTableData";
import { useUser } from "@/lib/hooks/useUser";
import { ClientList } from "@/components/clients/ClientList";
import { MergeClients } from "@/components/clients/MergeClients";
import { ClientProfile } from "@/components/clients/ClientProfile";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  normalizeClient, normalizeDeposit, normalizeBooking,
  normalizeLead, normalizeCall, normalizePerformance,
} from "@/lib/normalizers";
import { usePayments, lookupPayment, programOf } from "@/lib/hooks/usePayments";
import type { ClientRecord } from "@/lib/types";
import { aliasName, buildBusinessAliases } from "@/lib/business-aliases";
import { collapseClients } from "@/lib/client-list-collapse";

export default function ClientsPage() {
  const { role } = useUser();
  const { data: rawClients, loading: loadingClients } = useTableData<Record<string, unknown>>({
    table: "clients_master",
    realtimeEnabled: true,
  });
  const { data: rawDeposits } = useTableData<Record<string, unknown>>({ table: "deposits" });
  const { data: rawBookings } = useTableData<Record<string, unknown>>({ table: "bookings" });
  const { data: rawLeads } = useTableData<Record<string, unknown>>({ table: "leads_master" });
  const { data: rawCalls } = useTableData<Record<string, unknown>>({ table: "outgoing_calls" });
  const { data: rawPerformance } = useTableData<Record<string, unknown>>({ table: "performance_tracking" });

  // One row per studio (owner 12/30/2026, INBOX 390): copies of the same
  // studio — same owner + business, same GHL contact, or same email + business
  // — are folded into one row. Rules and examples: lib/client-list-collapse.ts.
  const clients = useMemo(
    () => collapseClients(rawClients.map(normalizeClient) as ClientRecord[]),
    [rawClients]);
  /* Renamed studios (owner, 12/22/2026): rows typed under a studio's OLD
     name are shown under its current name, when the same pay product proves
     it is the same studio. See business-aliases.ts. */
  const aliases = useMemo(() => buildBusinessAliases(
    rawDeposits.map((r) => ({ business: String(r["Business Name"] ?? ""), productId: String(r["Product ID"] ?? "") })),
    rawClients.map((c) => String(c["Business Name"] ?? "")),
  ), [rawDeposits, rawClients]);
  const deposits = useMemo(() => rawDeposits.map(normalizeDeposit).map((r) => ({ ...r, client_name: aliasName(aliases, r.client_name) })), [rawDeposits, aliases]);
  const bookings = useMemo(() => rawBookings.map(normalizeBooking).map((r) => ({ ...r, client_name: aliasName(aliases, r.client_name) })), [rawBookings, aliases]);
  const leads = useMemo(() => rawLeads.map(normalizeLead).map((r) => ({ ...r, business: aliasName(aliases, r.business) })), [rawLeads, aliases]);
  const calls = useMemo(() => rawCalls.map(normalizeCall).map((r) => ({ ...r, client_name: aliasName(aliases, r.client_name) })), [rawCalls, aliases]);
  const performance = useMemo(() => rawPerformance.map(normalizePerformance), [rawPerformance]);

  const payments = usePayments();
  const [selectedClient, setSelectedClient] = useState<ClientRecord | null>(null);

  // Program per client for the list rows (PPS vs Standard) — shared with the
  // profile badge and the Reports tab so the three can never disagree.
  const clientProgram = useCallback(
    (c: ClientRecord) => programOf(lookupPayment(payments, c.owner_name)),
    [payments]);

  const selectedPayment = useMemo(
    () => (selectedClient ? lookupPayment(payments, selectedClient.owner_name) : null),
    [selectedClient, payments]);

  return (
    <div className="flex h-full">
      {/* Left Panel — full-width list on mobile; hidden there once a client is open */}
      <div className={`w-full md:w-[22%] md:min-w-[200px] md:max-w-[300px] border-r border-[#e4ebf2] flex-col h-full ${selectedClient ? "hidden md:flex" : "flex"}`}>
        {loadingClients ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        ) : (
          <ClientList
            clients={clients}
            programOf={clientProgram}
            selectedId={selectedClient
              ? String(selectedClient._id ?? selectedClient.row_number ?? "")
              : null}
            onSelect={setSelectedClient}
          />
        )}
      </div>

      {/* Right Panel — full-screen profile on mobile with a back button */}
      <div className={`flex-1 h-full overflow-hidden ${!selectedClient ? "hidden md:block" : ""}`}>
        {selectedClient ? (
          <div className="h-full flex flex-col">
            <div className="md:hidden flex items-center px-3 py-2 border-b border-[#e4ebf2] bg-white">
              <button
                onClick={() => setSelectedClient(null)}
                className="flex items-center gap-1 text-sm font-semibold text-[#0e8f88]"
              >
                ‹ All clients
              </button>
            </div>
            <div className="flex-1 overflow-hidden">
              <ClientProfile
                key={String(selectedClient._id ?? selectedClient.business_name ?? Math.random())}
                client={selectedClient}
                role={role}
                deposits={deposits}
                bookings={bookings}
                leads={leads}
                calls={calls}
                performance={performance}
                payment={selectedPayment}
                onUpdate={(updated) => setSelectedClient(updated)}
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-center px-8">
            <div
              className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4"
              style={{ background: "#15B7AE20" }}
            >
              <span className="text-3xl" style={{ color: "#15B7AE" }}>P</span>
            </div>
            <p className="text-[#34568a] font-medium">Select a client</p>
            <p className="text-[#8595a8] text-sm mt-1">
              Choose a client from the list to view their profile
            </p>
            {/* Duplicate cleanup lives on the empty panel: it is admin work,
                not something to trip over while reading a client. */}
            {role === "admin" && (
              <div className="w-full max-w-[640px] mt-6 text-left">
                <MergeClients rows={rawClients} onDone={() => window.location.reload()} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
