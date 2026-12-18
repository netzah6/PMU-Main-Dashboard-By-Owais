/* Facebook datasets that sit in the CLIENT'S OWN business, not in any of
   our three (Task 19, owner 12/18/2026: "Yes, close it" — no client is asked
   to share). Facebook keeps refusing our server copy for these; the page's
   own report to Facebook (browser pixel) still runs as before.

   Keyed by dataset NUMBER, not by studio, on purpose:
   - a studio that starts working (Facebook accepts our copy) shows OK again,
     because only a refusal is quieted here;
   - a studio whose page gets a NEW number is checked again from scratch.

   Proof per number: never accepted by any of our 3 keys since the first
   send, and still refused after the owner gave our helper "all datasets"
   in all 3 of his businesses on 12/16/2026 (team/reports/
   task-19-which-business-12-18.md). Candy: owner saw it in her own
   business manager (12/18). Yeni (protected) and Alluring are NOT here. */
export const CLIENT_OWN_DATASETS = new Set<string>([
  "1132788819329826", // Absolutelash
  "1103688005950657", // Annie Eyelash & Permanent Make Up Salon
  "985329607951413",  // Beauty By Ari
  "1427935559036359", // BeautyPros
  "1529799382028356", // BLM Cosmetic Artistry
  "1269089438730134", // Candy Beauty Studio (owner saw it in her business, 12/18)
  "1404119711611412", // Eve Beauty
  "1178943045310269", // GlamourEyes & More
  "1423962702537441", // GLOW by Sophia Lou
  "1535438985135430", // inkbybritt (both pages)
  "1619841735800612", // INKredible Body Art
  "28402637886095245", // It's Preeddy Beauty Services
  "1595318582226984", // Kenia Beauty Studio
  "2027839577934673", // Kim O'Kelly Brows
  "3189758637852108", // Lineas & Colour
  "2244661176425660", // Lush Haus Studio
  "776558781814162",  // Nakkid Skinn Studio
  "382319143301877",  // Nu U Beauty Studio (not connected by choice, Task 92)
  "1415280766422412", // Ombre Beauties PMU
  "2958900917826682", // Perfection Beauty Spa (number since 12/17)
  "754567034367167",  // Sally Nails And Spa
  "1658312988811629", // Serafina Ink Studio
  "1128769643219123", // Shape and Shade by Sarah
  "2889481231423415", // Skinsation Medspa
  "1156855940597459", // SMP by Rosell
  "1130834812968417", // Solo Brows
  "1165364969489041", // Sudbury Med Spa
  "999540239572961",  // The Brow and Ink Atelier
  "124964791442132",  // The Wellness Place
  "1414776606693445", // Valeria Vidal
  "1600484560838978", // VSB Makeup Aesthetics
  "1570621298041345", // VY Tatlock Beauty Studio
]);

export function isClientOwnDataset(px: string | null | undefined): boolean {
  return CLIENT_OWN_DATASETS.has(String(px ?? "").replace(/\D/g, ""));
}
