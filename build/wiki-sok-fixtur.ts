/**
 * Syntetisk fagwiki for testene av wiki-sok og sjekken i imaget: index.md og
 * `antall` sider med oppdiktet tekst. Ingen tekst er hentet fra den ekte wikien.
 * Annenhver lenke i index.md er et filnavn (`[[Side]]`), resten er en sti
 * (`[[mappe/Side]]`), som i fagwikien.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SØKEORD = "trekkspillregelen";
export const MAPPER = ["begreper", "enheter", "analyser"] as const;

const ORD = ["medlemskap", "trygdeavgift", "lovvalg", "utsending", "periode", "vedtak", "søknad", "arbeidsgiver", "bosted", "unntak", "attest", "avregning"];

export interface FixturSide {
  relPath: string;
  tittel: string;
}

export function sideNavn(i: number): FixturSide {
  const mappe = MAPPER[i % MAPPER.length]!;
  // Hver tiende side har æøå og mellomrom i navnet.
  const tittel = i % 10 === 0 ? `Øvelse på særregler ${i}` : `Side ${String(i).padStart(3, "0")}`;
  return { relPath: `${mappe}/${tittel}.md`, tittel };
}

/** Lager fixturen. `fraværende` er sideindekser som lenkes fra index.md uten å skrives. */
export function lagFixtur(rot: string, antall = 100, fraværende: Set<number> = new Set()): FixturSide[] {
  mkdirSync(rot, { recursive: true });
  const sider: FixturSide[] = [];
  const indeks = ["# Indeks over øvingswikien", ""];
  for (let i = 1; i <= antall; i++) {
    const side = sideNavn(i);
    sider.push(side);
    const lenke = i % 2 === 0 ? side.tittel : side.relPath.replace(/\.md$/, "");
    indeks.push(`- [[${lenke}]] — oppdiktet side nummer ${i}`);
    if (fraværende.has(i)) continue;
    mkdirSync(path.join(rot, path.dirname(side.relPath)), { recursive: true });
    const linjer = [`# ${side.tittel}`, ""];
    for (let l = 0; l < 12; l++) {
      linjer.push(`Avsnitt ${l + 1}: ${ORD[(i + l) % ORD.length]} og ${ORD[(i * 3 + l) % ORD.length]} henger sammen i øvelse ${i}.`);
    }
    if (i % 25 === 0) linjer.push(`Her gjelder ${SØKEORD} for side ${i}.`);
    writeFileSync(path.join(rot, side.relPath), `${linjer.join("\n")}\n`);
  }
  writeFileSync(path.join(rot, "index.md"), `${indeks.join("\n")}\n`);
  return sider;
}
