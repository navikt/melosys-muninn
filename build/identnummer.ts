/**
 * Finner og maskerer identnumre i Jira-tekst: fødselsnummer, D-nummer og numre
 * for testpersoner (måned + 40 i Dolly, måned + 80 i Tenor). Regelen for
 * kontrollsifre er den i navikt/fnr-guard, som også kjenner de som kommer i 2032.
 *
 * `harIdentnummer` leter bredt og svarer bare ja eller nei. `maskerIdentnumre`
 * bytter ut de som er skrevet som seks og fem sifre, der stedet i teksten er kjent.
 */
import { normaliserLinje, skannJson } from "../scripts/publiser-felles-wiki.ts";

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

/** Teksten slik den står, og med `%22`, `\u0022` og `\x22` gjort om til tegnet. En lenke i en lenke er kodet flere ganger. */
function* dekodet(tekst: string): Generator<string> {
  const tegn = (_: string, a?: string, b?: string, c?: string) => String.fromCharCode(parseInt((a ?? b ?? c)!, 16));
  for (let i = 0; i < 4; i++) {
    yield tekst;
    const neste = tekst.replace(/%([0-9a-f]{2})|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, tegn);
    if (neste === tekst) return;
    tekst = neste;
  }
}

/** Koder fra Jira og HTML, og adressen i en lenke. De kan stå midt i et nummer. */
const OPPMERKING = /<[^<>]{0,200}>|\{[^{}\n]{0,80}\}|\]\([^()\s]{0,300}\)/g;
/** Et klokkeslett mellom to tall er ikke en del av noe nummer. */
const KLOKKESLETT = /(?:T|(?<!\d))(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:[.,]\d{1,9})?(?!\d)Z?/g;
/**
 * Også uten sekunder og med tidssone. Uten tidssone regnes bare tre sifre bak
 * sekundene som brøk, siden seks eller åtte sifre kan være en fødselsdato i neste kolonne.
 */
const KLOKKESLETT_VIDT = /(?:T|(?<!\d))(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:[.,](?:\d{3}(?!\d)|\d{1,9}(?=Z|[+-]\d\d:?\d\d(?!\d))))?)?(?!\d)(?:Z|[+-]\d\d:?\d\d(?!\d))?/g;

/** Teksten uten klokkeslett. To utgaver, for det som ligner et klokkeslett, kan være en del av en dato. */
export const utenKlokkeslett = (t: string) => new Set([t.replace(KLOKKESLETT, " "), t.replace(KLOKKESLETT_VIDT, " ")]);

/** Et helt tidsstempel, som i en logg. */
const TIDSSTEMPEL = /(?<!\d)\d{4}-\d\d-\d\d[T ]\d\d:\d\d:(\d\d(?:[.,]\d{1,9})?(?:Z|[+-]\d\d:?\d\d)?)(?!\d)/g;

const wikiskanner = (t: string) => skannJson(t).some((f) => !f.ident);

/**
 * Wikienes skanner slår sammen sifrene i et tidsstempel, og omtrent hvert 200.
 * blir da et gyldig nummer. Et slikt tidsstempel mister alt foran sekundene, og
 * det letes en gang til. Resten blir stående, for et nummer kan begynne der.
 */
function wikitreff(t: string): boolean {
  if (!wikiskanner(t)) return false;
  return wikiskanner(t.replace(TIDSSTEMPEL, (hele, rest: string) => {
    if (!wikiskanner(hele)) return hele;
    // Sekunder med ni desimaler er elleve sifre alene. Med tidssone bak er det sikkert et tidsstempel.
    return ` x ${/^\d\d\.\d{9}[Z+-]/.test(rest) ? rest.replace(/[.Z+-]/g, " x ") : rest}`;
  }));
}

interface Gruppe { tall: string; start: number; slutt: number }

/** Inntil `maks` tegn uten bokstaver. */
const nær = (mellom: string, maks: number) => mellom.length <= maks && !/\p{L}/u.test(mellom);
const ORD_FOR_NUMMER = /p\.?\s?n\.?r|f\.?\s?n\.?r|person|fødsel|ident/i;

/** Datoene som begynner i gruppe `i`, som dag, måned og to sifre av året. `rest` er sifre i samme gruppe bak datoen. */
function* datoer(g: Gruppe[], i: number, mellom: (i: number) => string): Generator<{ dato: string; siste: number; rest: string; heltÅr: boolean }> {
  const t = g[i]!.tall;
  if (t.length === 6 || t.length === 11) yield { dato: t.slice(0, 6), siste: i, rest: t.slice(6), heltÅr: false };
  if (t.length === 8 || t.length === 13) {
    if (/^\d{4}(19|20)/.test(t)) yield { dato: t.slice(0, 4) + t.slice(6, 8), siste: i, rest: t.slice(8), heltÅr: true };
    if (/^(19|20)/.test(t)) yield { dato: t.slice(6, 8) + t.slice(4, 6) + t.slice(2, 4), siste: i, rest: t.slice(8), heltÅr: true };
  }
  const [b, c] = [g[i + 1]?.tall, g[i + 2]?.tall];
  if (!b || !c || b.length > 2 || !nær(mellom(i), 3) || !nær(mellom(i + 1), 3)) return;
  const to = (s: string) => s.padStart(2, "0");
  if (t.length <= 2) {
    if (/^(19|20)\d\d(\d{5})?$/.test(c)) yield { dato: to(t) + to(b) + c.slice(2, 4), siste: i + 2, rest: c.slice(4), heltÅr: true };
    if (c.length === 2 || c.length === 7) yield { dato: to(t) + to(b) + c.slice(0, 2), siste: i + 2, rest: c.slice(2), heltÅr: false };
  }
  if (/^(19|20)\d\d$/.test(t)) {
    if (c.length <= 2) yield { dato: to(c) + to(b) + t.slice(2), siste: i + 2, rest: "", heltÅr: true };
    if (c.length === 7) yield { dato: c.slice(0, 2) + to(b) + t.slice(2), siste: i + 2, rest: c.slice(2), heltÅr: true };
  }
}

/** Alle sett med elleve sifre som kan være et nummer: dato og personnummer, og det regneark gjør med dem. */
export function* kandidater(tekst: string): Generator<string> {
  const g: Gruppe[] = [...tekst.matchAll(/\d+/g)].map((m) => ({ tall: m[0], start: m.index, slutt: m.index + m[0].length }));
  const mellom = (i: number) => tekst.slice(g[i]!.slutt, g[i + 1]!.start);
  for (let i = 0; i < g.length; i++) {
    for (const { dato, siste, rest, heltÅr } of datoer(g, i, mellom)) {
      if (rest) yield dato + rest;
      if (rest || siste + 1 >= g.length) continue;
      const m = mellom(siste);
      if (!nær(m, 10) && !(m.length <= 30 && (!heltÅr || ORD_FOR_NUMMER.test(m)))) continue;
      const p = g[siste + 1]!.tall;
      if (p.length === 5) yield dato + p;
      const q = g[siste + 2]?.tall;
      if (q && p.length + q.length === 5 && nær(mellom(siste + 1), 3)) yield dato + p + q;
    }
    // Regneark og tallfelt fjerner nullen foran når dagen er 1 til 9.
    const t = g[i]!;
    if (t.tall.length === 10 && !/\d\.$/.test(tekst.slice(Math.max(0, t.start - 2), t.start)) && !/^\.\d*[1-9]/.test(tekst.slice(t.slutt, t.slutt + 20))) yield `0${t.tall}`;
  }
}

/**
 * Om det står et identnummer i teksten. Leter først med wikienes skanner, og
 * deretter etter en dato og et personnummer med andre ting mellom. Et tilfeldig tall kan også ha gyldig dato og kontrollsifre.
 */
export function harIdentnummer(tekst: string): boolean {
  for (const t of dekodet(tekst)) {
    if (wikitreff(t)) return true;
    for (const u of new Set([t, t.split(/\r?\n/).map(normaliserLinje).join("\n")])) {
      // Med og uten oppmerkingen: et nummer kan også stå inne i den, som i et JSON-objekt.
      for (const v of new Set([u, u.replace(OPPMERKING, " ")])) {
        for (const w of utenKlokkeslett(v)) for (const k of kandidater(w)) if (erIdentnummer(k)) return true;
      }
    }
  }
  return false;
}
