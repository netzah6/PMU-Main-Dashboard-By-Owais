"use client";
import { useEffect, useState } from "react";
import type { BoardFlow as Flow } from "@/lib/board-flow";
import { BoardFlow } from "./BoardFlow";
import { BoardMap } from "./BoardMap";

/* Sales tab: the sales board as a MAP (owner 12/23/2026, INBOX #113), with
   the old list view one click away. The choice is remembered on this device. */
export function BoardViews({ f }: { f: Flow }) {
  const [v, setV] = useState<"map" | "list">("map");
  useEffect(() => { if (localStorage.getItem("salesBoardView") === "list") setV("list"); }, []);
  const pick = (x: "map" | "list") => { setV(x); localStorage.setItem("salesBoardView", x); };
  const b = (x: "map" | "list", label: string) => (
    <button type="button" onClick={() => pick(x)}
      className={`px-3 py-1 rounded-lg text-sm font-semibold border ${v === x ? "bg-[#22304f] text-white border-[#22304f]" : "bg-white text-[#34568a] border-[#d7e0ea] hover:bg-[#f6f9fc]"}`}>{label}</button>
  );
  return (
    <div>
      <div className="flex items-center gap-2 mt-3">
        <b className="text-[#22304f] text-base mr-1">Sales board</b>{b("map", "🗺 Map")}{b("list", "☰ List")}
      </div>
      {v === "map" ? <BoardMap f={f} /> : <BoardFlow f={f} />}
    </div>
  );
}
