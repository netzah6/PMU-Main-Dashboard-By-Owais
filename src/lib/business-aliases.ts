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
  return out;
}

/** The client name a row belongs to: its own, or the current name if renamed. */
export const aliasName = (aliases: Map<string, string>, name: unknown): string => {
  const s = String(name ?? "");
  return aliases.get(bizNorm(s)) ?? s;
};
