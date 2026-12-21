/**
 * Leser junit-rapporten fra `bun test --reporter=junit` og feiler når en annen
 * test enn de tre tillatte ble hoppet over. De tillatte trenger en
 * muninn-arbeidskopi (MUNINN_KILDE), som CI ikke har; alle andre skal kjøre,
 * så en hoppet test ikke skjuler at noe mangler på maskinen.
 *
 *   bun scripts/hoppede-tester.ts <junit.xml>
 */
import { readFileSync } from "node:fs";
import path from "node:path";

export const TILLATT = [
  { fil: "publiser-felles-wiki.datafiler.test.ts", navn: "fasiten er lik muninns kopi (MUNINN_KILDE)" },
  { fil: "publiser-felles-wiki.omradekart.test.ts", navn: "formsjekken er lik muninns areasMapSchema på toppnivå (MUNINN_KILDE)" },
  { fil: "publiser-felles-wiki.innsatsfil.test.ts", navn: "innsatsfasiten er lik muninns kopi (MUNINN_KILDE)" },
];

const xmlTekst = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function attributt(attrs: string, navn: string): string {
  return xmlTekst(new RegExp(`\\s${navn}="([^"]*)"`).exec(attrs)?.[1] ?? "");
}

export interface Hoppet {
  fil: string;
  navn: string;
}

export function hoppedeTester(xml: string): { kjørt: number; hoppet: Hoppet[] } {
  const hoppet: Hoppet[] = [];
  let kjørt = 0;
  for (const m of xml.matchAll(/<testcase\b((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>(\s*<skipped\b)?/g)) {
    kjørt++;
    if (m[3]) hoppet.push({ fil: path.basename(attributt(m[1]!, "file")), navn: attributt(m[1]!, "name") });
  }
  return { kjørt, hoppet };
}

export function ikkeTillatt(hoppet: Hoppet[]): Hoppet[] {
  return hoppet.filter((h) => !TILLATT.some((t) => t.fil === h.fil && t.navn === h.navn));
}

if (import.meta.main) {
  const fil = process.argv[2];
  if (!fil) {
    console.log("bruk: bun scripts/hoppede-tester.ts <junit.xml>");
    process.exit(2);
  }
  const { kjørt, hoppet } = hoppedeTester(readFileSync(fil, "utf8"));
  console.log(`${kjørt} tester i rapporten, ${hoppet.length} hoppet over:`);
  for (const h of hoppet) console.log(`  ${h.fil}: ${h.navn}`);
  if (kjørt === 0) {
    console.log("::error::junit-rapporten har ingen tester");
    process.exit(1);
  }
  const feil = ikkeTillatt(hoppet);
  for (const h of feil) console.log(`::error::hoppet over uten å være tillatt: ${h.fil}: ${h.navn}`);
  process.exit(feil.length ? 1 : 0);
}
