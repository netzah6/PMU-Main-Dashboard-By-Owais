import { usernameFromLink } from "@/lib/ig-fetch";

/* "Instagram on her page?" Yes / No (owner, 12/27/2026, INBOX #276): some
   studios have no Instagram on purpose ("it will just do worse"), so the team
   picks per studio on the Funnels tab.
     yes → the Instagram link box shows; a box on the Alerts tab only when the
           link does not work or her page shows no pictures.
     no  → the team chose no Instagram for her: never an Instagram alert.
   Saved in extras.igChoice only when someone clicks. Until then the choice is
   worked out (team default, logged): a real Instagram link saved → yes;
   nothing saved, or text that is not a link ("Don't add it") → no. */
export type IgChoice = "yes" | "no";

export function igChoiceOf(link: string | null | undefined, extras: { igChoice?: unknown } | null | undefined): IgChoice {
  const saved = extras?.igChoice;
  if (saved === "yes" || saved === "no") return saved;
  return usernameFromLink(link) ? "yes" : "no";
}
