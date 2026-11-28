import { Inter, Lato, Montserrat } from "next/font/google";

/* The funnel look (owner 11/28/2026: "same branding colors like the funnel
   page so it will look matching"). The client's booking funnel and its
   thank-you card use these exact values (public/onebox.js, #onebox-root):
     teal #17c3c3 (borders, directions top bar) · teal-deep #0e9c9c (headings, map pin)
     ink #111315 · muted #6f777d · line #e4e7e9 · mint box #f0fbfa
     (the Apple button stays black, owner 11/28/2026)
     fonts: Montserrat (headings), Lato (card text, notes), Inter (buttons).
   The pages use these as Tailwind classes; keep them in step with onebox.js
   if the funnel ever changes color.

   Fonts are bundled with the page (next/font), so the client's phone makes
   no request to Google for them. */

export const headline = Montserrat({ subsets: ["latin"], weight: ["400", "700"], display: "swap" });
export const form = Inter({ subsets: ["latin"], weight: ["400", "600", "700"], display: "swap" });
export const content = Lato({ subsets: ["latin"], weight: ["400", "700"], display: "swap" });
