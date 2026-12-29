import { getSheetsClient } from "@/lib/sheets";

// Resolve the "PMU Bookings On Demand" sub-account (locationId + private token)
// from the "Private Integrations - GHL" keys sheet. Tasks are read from this
// account only.
// Cached per warm instance (10 min): the keys sheet changes rarely and every
// AI-tab request (chat list, thread, draft, send) re-read it from Google
// Sheets, ~0.5–1 s each (speed-up, owner 10/19/2026).
let acctCache: { at: number; value: { locationId: string; token: string } | null } | null = null;
export async function getPmuTasksAccount(): Promise<{ locationId: string; token: string } | null> {
  if (acctCache && Date.now() - acctCache.at < 10 * 60_000 && acctCache.value) return acctCache.value;
  const value = await readPmuTasksAccount();
  if (value) acctCache = { at: Date.now(), value };
  return value;
}
async function readPmuTasksAccount(): Promise<{ locationId: string; token: string } | null> {
  const sheetId = process.env.GHL_KEYS_SHEET_ID;
  if (!sheetId) return null;
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: "Sheet1" });
  const rows = (res.data.values ?? []) as string[][];
  if (rows.length < 2) return null;
  const header = (rows[0] ?? []).map((h) => String(h ?? "").toLowerCase());
  const nameIdx = header.findIndex((h) => /^name/.test(h.trim()));
  const bizIdx = header.findIndex((h) => /business/.test(h));
  const locIdx = header.findIndex((h) => /location/.test(h));
  const tokIdx = header.findIndex((h) => /integration|private|key|token/.test(h));

  for (const r of rows.slice(1)) {
    const hay = `${r[nameIdx] ?? ""} ${bizIdx >= 0 ? r[bizIdx] ?? "" : ""}`.toLowerCase();
    if (hay.includes("bookings on demand") || hay.includes("pmu bookings")) {
      const locationId = String(r[locIdx] ?? "").trim();
      const token = String(r[tokIdx] ?? "").trim();
      if (locationId && token) return { locationId, token };
    }
  }
  return null;
}

export const GHL_BASE = "https://services.leadconnectorhq.com";
export const GHL_VERSION = "2021-07-28";

// The GHL user whose email matches a dashboard login, for scoping the Tasks
// tab: non-admins only see (and may only update) tasks assigned to their own
// GHL user. Matching is by email, case-insensitively — the coaches log in to
// the dashboard and to GHL with the same address.
/* A dashboard login whose email changed keeps its OLD email in GHL (the GHL
   user is not touched). List the old email(s) here so the new login still
   finds its GHL user and the tasks it wrote ("… by <old email>").
   Marie, owner 12/29/2026 (INBOX 354 + 358): new sign-in, same GHL user. */
export const LOGIN_EMAIL_ALIASES: Record<string, string[]> = {
  "maritesmedequiso8@gmail.com": ["anquillanomarie08@gmail.com"],
};
/** The login's own email plus its old ones, lower case, no blanks. */
export function loginEmails(email: string | null | undefined): string[] {
  const me = String(email ?? "").trim().toLowerCase();
  if (!me) return [];
  return [me, ...(LOGIN_EMAIL_ALIASES[me] ?? []).map((e) => e.trim().toLowerCase())];
}
/** True when the task body names this login (or one of its old emails) as author. */
export function bodyByLogin(body: unknown, email: string | null | undefined): boolean {
  const b = String(body ?? "").toLowerCase();
  return loginEmails(email).some((e) => b.includes(e));
}

export async function ghlUserIdForEmail(
  acct: { locationId: string; token: string },
  email: string | null | undefined
): Promise<string | null> {
  if (!email) return null;
  const r = await fetch(`${GHL_BASE}/users/?locationId=${acct.locationId}`, {
    headers: { Authorization: `Bearer ${acct.token}`, Version: GHL_VERSION, Accept: "application/json" },
  });
  if (!r.ok) return null;
  const j = (await r.json()) as { users?: Array<{ id?: string; email?: string }> };
  const users = j.users ?? [];
  for (const want of loginEmails(email)) {
    const hit = users.find((u) => String(u.email ?? "").trim().toLowerCase() === want);
    if (hit?.id) return String(hit.id);
  }
  return null;
}
