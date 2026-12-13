/* "Copy message" on the Sales tab "Stuck after call" box (owner 12/13/2026).
   Copy only — nothing is sent. Kept apart from stuck-after-call.ts so the
   page can import it without server code. */

export type StuckName = { name: string; assigned: string | null; callEndedAt: string };

export const firstName = (n: string | null) => (n ?? "").trim().split(/\s+/)[0] || "";
export const nameCase = (n: string) => n.trim().replace(/\s+/g, " ").replace(/(^|\s)(\p{L})/gu, (_, sp: string, c: string) => sp + c.toUpperCase());

/** Stuck deals grouped by assigned team member (biggest group first, "Not assigned" last). */
export function groupByMember<T extends StuckName>(items: T[]): { member: string | null; items: T[] }[] {
  const m = new Map<string | null, T[]>();
  for (const i of items) m.set(i.assigned?.trim() || null, [...(m.get(i.assigned?.trim() || null) ?? []), i]);
  return [...m.entries()]
    .map(([member, xs]) => ({ member, items: [...xs].sort((a, b) => new Date(a.callEndedAt).getTime() - new Date(b.callEndedAt).getTime()) }))
    .sort((a, b) => (a.member === null ? 1 : b.member === null ? -1 : b.items.length - a.items.length));
}

/** Exact text the owner asked for, one client per line. */
export function copyMessage(member: string, items: StuckName[]): string {
  const names = [...new Set(items.map((i) => nameCase(i.name)))];
  return [`Hey ${firstName(member)}, please do not forget to update the status of those clients:`, ...names].join("\n");
}
