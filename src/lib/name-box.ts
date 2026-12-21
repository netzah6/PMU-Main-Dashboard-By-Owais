/* "Client check: N contacts only share a client's name" (weekly client guard,
   lib/client-match). Owner yes 12/21/2026 ("Yes, take it off"):
   - not on his own Alerts list or the count badge: it sits in the team view
     (Alerts → Coaches → "No coach"), like the 📣 ad problems did;
   - one copy only: the newest week's box (the weekly job also closes last
     week's box when it opens a new one);
   - plain words: "N contacts have a client's name, no action needed".
   Nothing is labelled or changed on those contacts. */
type Box = { type: string; source_key?: string | null; title?: string | null; detail?: string | null; created_at?: string | null; meta?: unknown };

export const NAME_BOX_PREFIX = "names:";
export const isNameBox = (a: Box) => a.type === "client_guard" && String(a.source_key ?? "").startsWith(NAME_BOX_PREFIX);

export const NAME_BOX_NOTE = "Same name only (no phone, email or contact id match), so nothing was labelled. No action needed: our sales AI and texts skip a contact only when it truly matches a client.";
export const nameBoxTitle = (n: number) => `${n} contact${n === 1 ? "" : "s"} ha${n === 1 ? "s" : "ve"} a client's name, no action needed`;

/** Plain words on an older box too (its saved text still says "add the label by hand"). */
export function plainNameBox<T extends Box>(a: T): T {
  const list = ((a.meta ?? {}) as { nameOnly?: unknown[] }).nameOnly;
  const n = Array.isArray(list) ? list.length : Number(/(\d+) contact/.exec(String(a.title ?? ""))?.[1] ?? 0);
  const detail = String(a.detail ?? "").replace(/\n\nSame name only[\s\S]*$/, "") + `\n\n${NAME_BOX_NOTE}`;
  return { ...a, title: nameBoxTitle(n), detail };
}

/** Keep only the newest open name box; every other box unchanged. */
export function oneNameBox<T extends Box>(list: T[]): T[] {
  const names = list.filter(isNameBox).sort((x, y) => String(y.created_at ?? "").localeCompare(String(x.created_at ?? "")));
  const keep = names[0];
  return list.filter((a) => !isNameBox(a) || a === keep).map((a) => (a === keep ? plainNameBox(a) : a));
}
