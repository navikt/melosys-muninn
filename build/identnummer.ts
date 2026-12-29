/**
 * Finner og maskerer identnumre i Jira-tekst: fødselsnummer, D-nummer og numre
 * for testpersoner (måned + 40 i Dolly, måned + 80 i Tenor).
 *
 * Strengere enn `skannTekst` i publiser-felles-wiki.ts, som slipper måned + 80
 * gjennom, ikke kjenner kontrollsifrene som kommer i 2032, og leser hver linje
 * for seg. `skannTekst` finner til gjengjeld numre delt opp på andre måter, så
 * Jira-koden bruker begge. Regelen for kontrollsifre er den i navikt/fnr-guard.
 */

/** Seks sifre, inntil tre mellomrom, linjeskift, punktum eller bindestreker, og fem sifre. */
const KANDIDAT = /(?<!\d)(\d{6})[\s.\u002d\u2010-\u2015\u2212]{0,3}(\d{5})(?!\d)/g;

const DAGER_I_MÅNED = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const VEKTER_1 = [3, 7, 6, 1, 8, 9, 4, 5, 2];
const VEKTER_2 = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

const vektet = (sifre: number[], vekter: number[]) => vekter.reduce((sum, v, i) => sum + v * sifre[i]!, 0) % 11;

/** Datoen finnes og kontrollsifrene stemmer. 29. februar godtas i alle år, for århundret er ukjent. */
export function erIdentnummer(nummer: string): boolean {
  if (!/^\d{11}$/.test(nummer)) return false;
  const sifre = [...nummer].map(Number);
  let dag = Number(nummer.slice(0, 2));
  let måned = Number(nummer.slice(2, 4));
  if (dag > 40) dag -= 40;
  if (måned > 80) måned -= 80;
  else if (måned > 40) måned -= 40;
  const dager = DAGER_I_MÅNED[måned - 1];
  if (dager === undefined || dag < 1 || dag > dager) return false;
  // Fra 2032 er det første kontrollsifferet gyldig med rest 0, 1, 2 og 3; i dag bare 0.
  if ((vektet(sifre, VEKTER_1) + sifre[9]!) % 11 > 3) return false;
  return (vektet(sifre, VEKTER_2) + sifre[10]!) % 11 === 0;
}

export const MASKE = "<fjernet identnummer>";

/** Teksten med hvert identnummer byttet ut, og hvor mange det var. */
export function maskerIdentnumre(tekst: string): { tekst: string; antall: number } {
  let antall = 0;
  const maskert = tekst.replace(KANDIDAT, (hele, a: string, b: string) => {
    if (!erIdentnummer(a + b)) return hele;
    antall++;
    return MASKE;
  });
  return { tekst: maskert, antall };
}
