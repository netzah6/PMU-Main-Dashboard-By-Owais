/* Renamed studios (owner, 12/22/2026). Deposits, leads, bookings and calls are
   matched to a client by the business name typed on each row. When a studio is
   renamed in the same GHL account, the older rows keep the OLD name, so the
   Clients tab and the Coach Report showed only the rows under the new name
   (example: 10 deposits + 314 leads under the old name were missing).

   Safe rule, proven by the pay product: deposits under two names that share
   ONE pay product (Fanbasis "Product ID"), where exactly one of the names is a
   client today and the other is not a client at all → the old name belongs to
   that client. A pay product reused by two real clients (a recycled account)
   is skipped, so nobody gets another client's rows. Display only: billing
   reads its own list and is not changed. */

export const bizNorm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export type AliasRow = { business: string; productId: string };

/* Renames that share no pay product, proven by hand (owner order 12/22/2026,
   display only). Each was checked live in GHL on 12/22: a lead filed under the
   OLD name was searched for in the studio's own GHL account and found there.
   Old name → current Business Name on the client list. */
export const KNOWN_RENAMES: Array<[string, string]> = [
  // One old-name lead found in this studio's own GHL account; the
  // tracking list also shows "Wake Up Beautiful - Ad Account" for that same account.
  ["Wake Up Beautiful", "Shera Maher Taos Brow Artistry"],
  ["Wake Up Beautiful - Ad Account", "Shera Maher Taos Brow Artistry"],
  // One old-name lead found in this studio's own GHL account (12/22).
  ["PMU Spot On Brows Microblading - Ad", "PMU Spot On Brows Microblading."],
  // One old-name lead found in this studio's own GHL account (12/22).
  ["KW Artistry LLC", "KW Artistry LLC - Ad Account"],
  // One old-name lead found in this studio's own GHL account (12/22).
  ["Leila Beauty", "Leila Beauty - Ad Account"],
  // One old-name lead found in this studio's own GHL account (12/22).
  ["CC Styling N.", "CC Styling Studio"],
  // One old-name lead found in this studio's own GHL account (12/22).
  ["Ink Beauty FX LLC", "Ink Beauty FX"],
  // One old-name lead found in this studio's own GHL account (12/22).
  ["Nu You Spa By Vicky Le PMU", "Nu You Spa By Vicky Le"],
];

/** Old business name (normalized) → the current client's business name. */
export function buildBusinessAliases(deposits: AliasRow[], clientNames: string[]): Map<string, string> {
  const clients = new Map<string, string>();
  for (const n of clientNames) { const k = bizNorm(n); if (k && !clients.has(k)) clients.set(k, n.trim()); }
  const byProduct = new Map<string, Set<string>>();
  for (const d of deposits) {
    const pid = String(d.productId ?? "").trim(), k = bizNorm(d.business);
    if (!pid || !k) continue;
    (byProduct.get(pid) ?? byProduct.set(pid, new Set()).get(pid)!).add(k);
  }
  const out = new Map<string, string>();
  for (const names of byProduct.values()) {
    if (names.size < 2) continue;
    const current = [...names].filter((k) => clients.has(k));
    if (current.length !== 1) continue;
    const to = clients.get(current[0])!;
    for (const k of names) if (!clients.has(k) && !out.has(k)) out.set(k, to);
  }
  // Hand-proven renames: only when the old name is not a client itself and
  // the current name is still on the client list.
  for (const [from, to] of KNOWN_RENAMES) {
    const k = bizNorm(from), t = clients.get(bizNorm(to));
    if (k && t && !clients.has(k) && !out.has(k)) out.set(k, t);
  }
  return out;
}

/** The client name a row belongs to: its own, or the current name if renamed. */
export const aliasName = (aliases: Map<string, string>, name: unknown): string => {
  const s = String(name ?? "");
  return aliases.get(bizNorm(s)) ?? s;
};
