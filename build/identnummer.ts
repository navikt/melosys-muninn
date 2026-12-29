/**
 * Finner og maskerer identnumre i Jira-tekst: fødselsnummer, D-nummer og numre
 * for testpersoner (måned + 40 i Dolly, måned + 80 i Tenor). Regelen for
 * kontrollsifre er den i navikt/fnr-guard, som også kjenner de som kommer i 2032.
 *
 * `antallIdentnumre` brukes til å stoppe og skjule, og leter bredt: hvordan
 * numrene kan være skrevet, står ved hver regel under. `maskerIdentnumre` bytter
 * ut bare de som er skrevet som seks og fem sifre, der stedet i teksten er kjent.
 */
import { normaliserLinje, skannTekst } from "../scripts/publiser-felles-wiki.ts";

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

// ── Maskering ────────────────────────────────────────────────────

/** Ikke i vinkelparenteser: da ville chatten lest den som en HTML-tag og skjult den. */
export const MASKE = "[fjernet identnummer]";

/** Seks sifre, inntil tre mellomrom, linjeskift, punktum eller bindestreker, og fem sifre. */
const SEKS_OG_FEM = /(?<!\d)(\d{6})[\s.\u002d\u2010-\u2015\u2212]{0,3}(\d{5})(?!\d)/g;

/** Teksten med hvert identnummer byttet ut, og hvor mange det var. */
export function maskerIdentnumre(tekst: string): { tekst: string; antall: number } {
  let antall = 0;
  const maskert = tekst.replace(SEKS_OG_FEM, (hele, a: string, b: string) => {
    if (!erIdentnummer(a + b)) return hele;
    antall++;
    return MASKE;
  });
  return { tekst: maskert, antall };
}

// ── Leting ───────────────────────────────────────────────────────

/** Tegnet bak `%22`, `\u0022` og `\x22`. Sifrene i koden ville ellers blitt lest som en del av nummeret. */
function dekod(tekst: string): string {
  const tegn = (_: string, hex: string) => String.fromCodePoint(parseInt(hex, 16));
  // To ganger: en lenke i en lenke har `%2522`.
  const prosent = (t: string) => t.replace(/%([0-9a-f]{2})/gi, tegn);
  return prosent(prosent(tekst.replace(/\\u([0-9a-f]{4})/gi, tegn).replace(/\\x([0-9a-f]{2})/gi, tegn)));
}

/** Klokkeslett gir tilfeldige elleve sifre sammen med tallene ved siden av. */
const KLOKKESLETT = /(?<!\d)(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:[.,]\d{1,9})?(?!\d)/g;

/** `150385 pnr 12345`, `150385{color}12345`, `[150385](lenke) 12345`: seks og fem sifre med inntil 20 andre tegn mellom. */
const MED_ORD_MELLOM = /(?<!\d)(\d{6})\D{1,20}(\d{5})(?!\d)/g;
/** Mellom en hel dato og personnummeret: noen få tegn, eller «pnr» og lignende. En dato foran et vanlig femsifret tall er for ofte gyldig. */
const FØR_PERSONNUMMER = String.raw`(?:[^\d\p{L}]{1,5}|\D{0,12}?(?:pnr|personnr|personnummer)\D{0,5})`;
/** `15.03.1985 12345`, `15.3.1985 12345` og `15031985 12345`. */
const MED_HELT_ÅR = new RegExp(String.raw`(?<!\d)(?:(\d{1,2})([./-])(\d{1,2})\2|(\d\d)(\d\d))(?:19|20)(\d\d)${FØR_PERSONNUMMER}(\d{5})(?!\d)`, "giu");
/** `1985-03-15 12345`. */
const MED_ISO_DATO = new RegExp(String.raw`(?<!\d)(?:19|20)(\d\d)-(\d\d)-(\d\d)${FØR_PERSONNUMMER}(\d{5})(?!\d)`, "giu");
const to = (s: string) => s.padStart(2, "0");

/** Hvor mange identnumre teksten har, i alle skrivemåtene over og de `skannTekst` kjenner. */
export function antallIdentnumre(tekst: string): number {
  const funnet = new Set<string>();
  let fraSkanneren = 0;
  const prøv = (nummer: string) => {
    if (erIdentnummer(nummer)) funnet.add(nummer);
  };
  for (const t of new Set([tekst, dekod(tekst)])) {
    const ren = t.split(/\r?\n/).map(normaliserLinje).join("\n").replace(KLOKKESLETT, "x");
    for (const m of ren.matchAll(SEKS_OG_FEM)) prøv(m[1]! + m[2]!);
    for (const m of ren.matchAll(MED_ORD_MELLOM)) prøv(m[1]! + m[2]!);
    for (const m of ren.matchAll(MED_HELT_ÅR)) prøv(to(m[1] ?? m[4]!) + to(m[3] ?? m[5]!) + m[6]! + m[7]!);
    for (const m of ren.matchAll(MED_ISO_DATO)) prøv(m[3]! + m[2]! + m[1]! + m[4]!);
    fraSkanneren = Math.max(fraSkanneren, skannTekst(ren).filter((f) => !f.ident).length);
  }
  return Math.max(funnet.size, fraSkanneren);
}
