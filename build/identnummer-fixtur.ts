/** Regner ut gyldige numre til testene, så ingen fil i repoet har et 11-sifret nummer. */
import { erIdentnummer } from "./identnummer.ts";

/** Det første gyldige nummeret med `datodel` (seks sifre) og individnummer fra `fra` og oppover. */
export function lagNummer(datodel: string, fra = 100): string {
  for (let individ = fra; individ < 1000; individ++) {
    for (let kontroll = 0; kontroll < 100; kontroll++) {
      const n = `${datodel}${individ}${String(kontroll).padStart(2, "0")}`;
      if (gyldigIDag(n)) return n;
    }
  }
  throw new Error("fant ikke noe gyldig nummer");
}

/** Kontrollsifrene regnet ut direkte, uavhengig av koden som testes. */
function gyldigIDag(n: string): boolean {
  const d = [...n].map(Number) as [number, ...number[]];
  const sum = (v: number[]) => v.reduce((a, x, i) => a + x * d[i]!, 0) % 11;
  const k1 = (11 - sum([3, 7, 6, 1, 8, 9, 4, 5, 2])) % 11;
  const k2 = (11 - sum([5, 4, 3, 2, 7, 6, 5, 4, 3, 2])) % 11;
  return k1 === d[9] && k2 === d[10];
}

/** Et nummer som bare er gyldig med kontrollsifrene som kommer i 2032. */
export function lagNummer2032(datodel: string): string {
  for (let løpenummer = 10_000; løpenummer < 100_000; løpenummer++) {
    const n = `${datodel}${løpenummer}`;
    if (erIdentnummer(n) && !gyldigIDag(n)) return n;
  }
  throw new Error("fant ikke noe gyldig nummer");
}
