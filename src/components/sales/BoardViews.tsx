"use client";
import type { BoardFlow as Flow } from "@/lib/board-flow";
import { BoardMap } from "./BoardMap";

/* Sales tab: the sales board as a MAP (owner 12/23/2026, INBOX #113). The list view
   and the Map / List buttons were taken away (owner 12/28/2026, INBOX 300). */
export function BoardViews({ f }: { f: Flow }) {
  return (
    <div>
      <div className="flex items-center gap-2 mt-3"><b className="text-[#22304f] text-base mr-1">Sales board</b></div>
      <BoardMap f={f} />
    </div>
  );
}
