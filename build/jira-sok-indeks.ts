/**
 * Ordsøk i Jira-sakene, i minnet. Hver sak er ett dokument, rangert med BM25.
 * Ordene deles og forkortes som i fagwikisøket (wiki-sok-kjerne.ts). Et søkeord
 * på minst fem tegn treffer også inne i lengre ord («avregning» i
 * «årsavregning»), med lavere vekt.
 */
import type { JiraFil, Sak } from "./jira-fil.ts";
import { STOPPORD, stamme } from "./wiki-sok-kjerne.ts";

const K1 = 1.2;
const B = 0.75;
/** Et ord i tittelen teller som så mange i teksten. */
const TITTELVEKT = 5;
const DELORDVEKT = 0.5;
const MINSTE_DELORD = 5;

const ORD = /[\p{L}\p{N}]+/gu;

/** Ordene i teksten, med gjentakelser, uten fyllord og enkelttegn. */
export function ordene(tekst: string): string[] {
  const alle = tekst.normalize("NFC").toLowerCase().match(ORD) ?? [];
  return alle.filter((o) => o.length >= 2 && !STOPPORD.has(o)).map(stamme);
}

/** Hvor mye `ord` teller for et søkeord: helt ord, del av et ord, eller ingenting. */
export const ordvekt = (søkeord: string, ord: string) => (ord === søkeord ? 1 : søkeord.length >= MINSTE_DELORD && ord.includes(søkeord) ? DELORDVEKT : 0);

export interface Indeks {
  sisteEndring: string;
  saker: Sak[];
  nummer: Map<string, number>;
  statuser: string[];
  /** For hvert ord: sakene det står i, og hvor mange ganger, vektet. */
  poster: Map<string, Map<number, number>>;
  lengder: number[];
  snittlengde: number;
}

export function lagIndeks(fil: JiraFil): Indeks {
  const poster: Indeks["poster"] = new Map();
  const lengder: number[] = [];
  const nummer = new Map<string, number>();
  fil.saker.forEach((s, i) => {
    nummer.set(s.sak, i);
    let lengde = 0;
    const legg = (tekst: string, vekt: number) => {
      for (const o of ordene(tekst)) {
        let p = poster.get(o);
        if (!p) poster.set(o, (p = new Map()));
        p.set(i, (p.get(i) ?? 0) + vekt);
        lengde++;
      }
    };
    legg(s.tekst, 1);
    legg(s.tittel, TITTELVEKT);
    legg([s.epicTittel ?? "", ...s.etiketter].join(" "), 1);
    lengder.push(lengde);
  });
  return {
    sisteEndring: fil.sisteEndring,
    saker: fil.saker,
    nummer,
    statuser: [...new Set(fil.saker.map((s) => s.status))].sort((a, b) => a.localeCompare(b, "nb")),
    poster,
    lengder,
    snittlengde: lengder.reduce((a, b) => a + b, 0) / lengder.length,
  };
}

export interface Treff {
  sak: Sak;
  poeng: number;
}

/** Sakene som har minst ett av søkeordene og går gjennom `filter`, de beste først. */
export function finnSaker(indeks: Indeks, søkeord: string[], filter: (s: Sak) => boolean): Treff[] {
  const poeng = new Map<number, number>();
  const n = indeks.saker.length;
  for (const ord of søkeord) {
    const antall = new Map<number, number>();
    for (const [o, p] of indeks.poster) {
      const vekt = ordvekt(ord, o);
      if (vekt > 0) for (const [i, a] of p) antall.set(i, (antall.get(i) ?? 0) + a * vekt);
    }
    const idf = Math.log(1 + (n - antall.size + 0.5) / (antall.size + 0.5));
    for (const [i, a] of antall) {
      const tf = (a * (K1 + 1)) / (a + K1 * (1 - B + (B * indeks.lengder[i]!) / indeks.snittlengde));
      poeng.set(i, (poeng.get(i) ?? 0) + idf * tf);
    }
  }
  return [...poeng]
    .map(([i, p]) => ({ sak: indeks.saker[i]!, poeng: p }))
    .filter((t) => filter(t.sak))
    .sort((a, b) => b.poeng - a.poeng || (a.sak.sak < b.sak.sak ? -1 : 1));
}
