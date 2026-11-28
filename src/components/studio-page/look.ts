import { Inter, Montserrat } from "next/font/google";

/* The funnel look (owner 11/28/2026: "same branding colors like the funnel
   page so it will look matching"). The client's booking funnel and its
   thank-you card use these exact values (public/onebox.js, #onebox-root):
     teal #17c3c3 (top bar, borders) · teal-deep #0e9c9c (headings, links)
     ink #111315 · muted #6f777d · line #e4e7e9 · mint box #f0fbfa
     button: linear-gradient(100deg,#5adbd4,#17c3c3 60%,#0e9c9c), text #0d2b33
     fonts: Montserrat (headings), Inter (text and buttons).
   The pages use these as Tailwind classes; keep them in step with onebox.js
   if the funnel ever changes color.

   Fonts are bundled with the page (next/font), so the client's phone makes
   no request to Google for them. */

export const headline = Montserrat({ subsets: ["latin"], weight: ["400", "700"], display: "swap" });
export const form = Inter({ subsets: ["latin"], weight: ["400", "600", "700"], display: "swap" });
