import { describe, expect, test } from "bun:test";
import { antallIdentnumre, erIdentnummer, MASKE, maskerIdentnumre } from "./identnummer.ts";
import { lagNummer, lagNummer2032 } from "./identnummer-fixtur.ts";

const FNR = lagNummer("150385");

describe("erIdentnummer", () => {
  test.each([
    ["fødselsnummer", lagNummer("150385")],
    ["D-nummer", lagNummer("550385")],
    ["testperson i Dolly (måned + 40)", lagNummer("154385")],
    ["testperson i Tenor (måned + 80)", lagNummer("158385")],
    ["D-nummer for testperson", lagNummer("558385")],
    ["født 29. februar", lagNummer("290284")],
    ["kontrollsifre fra 2032", lagNummer2032("150385")],
  ])("%s godtas", (_, n) => {
    expect(erIdentnummer(n)).toBe(true);
  });

  test("et galt kontrollsiffer avvises, i begge posisjoner", () => {
    const siste = FNR.slice(0, 10) + String((Number(FNR[10]) + 1) % 10);
    expect(erIdentnummer(siste)).toBe(false);
    // Fire av elleve rester er gyldige for det første kontrollsifferet, og det andre avhenger av det.
    const gyldige = [...Array(100).keys()].filter((k) => erIdentnummer(FNR.slice(0, 9) + String(k).padStart(2, "0")));
    expect(gyldige.length).toBeGreaterThan(0);
    expect(gyldige.length).toBeLessThanOrEqual(4);
  });

  test("det første kontrollsifferet er gyldig med rest 0, 1, 2 og 3, og ingen andre", () => {
    const rester = new Set<number>();
    for (let k = 0; k < 100_000; k++) {
      const n = `150385${String(k).padStart(5, "0")}`;
      if (!erIdentnummer(n)) continue;
      rester.add([3, 7, 6, 1, 8, 9, 4, 5, 2, 1].reduce((sum, v, i) => sum + v * Number(n[i]), 0) % 11);
    }
    expect([...rester].sort()).toEqual([0, 1, 2, 3]);
  });

  test("datoer som ikke finnes, avvises for alle kontrollsifre", () => {
    for (const dato of ["000185", "320185", "310485", "300285", "151385", "150085", "155385", "159385", "720185", "154085", "158085"]) {
      const treff = [...Array(100_000).keys()].filter((k) => erIdentnummer(dato + String(k).padStart(5, "0")));
      expect([dato, treff.length]).toEqual([dato, 0]);
    }
  });

  test("bare elleve sifre godtas", () => {
    for (const n of ["", FNR.slice(1), `${FNR}0`, `${FNR.slice(0, 6)} ${FNR.slice(6)}`]) expect(erIdentnummer(n)).toBe(false);
  });
});

describe("maskerIdentnumre", () => {
  const [a, b] = [FNR.slice(0, 6), FNR.slice(6)];
  test.each([
    ["alene", FNR],
    ["med mellomrom", `${a} ${b}`],
    ["med hardt mellomrom", `${a}\u00a0${b}`],
    ["med bindestrek", `${a}-${b}`],
    ["med tankestrek og mellomrom", `${a} – ${b}`],
    ["med punktum", `${a}.${b}`],
    ["delt over to linjer", `${a}\r\n${b}`],
  ])("%s", (_, skrevet) => {
    expect(maskerIdentnumre(`før ${skrevet} etter`)).toEqual({ tekst: `før ${MASKE} etter`, antall: 1 });
    expect(maskerIdentnumre(`https://eksempel.no/person/${skrevet}/sak`)).toEqual({ tekst: `https://eksempel.no/person/${MASKE}/sak`, antall: 1 });
  });

  test("flere numre telles hver for seg", () => {
    expect(maskerIdentnumre(`${FNR}, ${lagNummer("550385")} og ${FNR}`)).toEqual({ tekst: `${MASKE}, ${MASKE} og ${MASKE}`, antall: 3 });
  });

  test.each([
    ["en del av et lengre tall", `1${FNR}`],
    ["et lengre tall", `${FNR}1`],
    ["for stor avstand, som bare antallIdentnumre tar", `${a}    ${b}`],
    ["et ord mellom", `${a} og ${b}`],
    ["saksnøkkel, dato og beløp", "MELOSYS-1234 endret 2026-12-18, 123 456 kroner"],
  ])("lar stå: %s", (_, tekst) => {
    expect(maskerIdentnumre(tekst)).toEqual({ tekst, antall: 0 });
  });
});

describe("antallIdentnumre", () => {
  const TYPER = [
    ["fødselsnummer", lagNummer("150385")],
    ["D-nummer", lagNummer("550385")],
    ["testperson i Dolly", lagNummer("154385")],
    ["testperson i Tenor", lagNummer("158385")],
    ["kontrollsifre fra 2032", lagNummer2032("150385")],
  ] as const;
  /** Skrivemåter for et nummer med dag, måned, år og personnummer. */
  const SKREVET: [string, (d: string, m: string, å: string, p: string) => string][] = [
    ["alene", (d, m, å, p) => d + m + å + p],
    ["i en lenke", (d, m, å, p) => `https://eksempel.no/#/${d}${m}${å}${p}/sak`],
    ["mellomrom", (d, m, å, p) => `${d}${m}${å} ${p}`],
    ["linjeskift", (d, m, å, p) => `${d}${m}${å}\n${p}`],
    ["pnr", (d, m, å, p) => `${d}${m}${å} pnr ${p}`],
    ["pnr i parentes", (d, m, å, p) => `${d}${m}${å} (pnr: ${p})`],
    ["fargekode fra Jira", (d, m, å, p) => `${d}${m}${å}{color}${p}`],
    ["lenket dato", (d, m, å, p) => `[${d}${m}${å}](http://x) ${p}`],
    ["%22", (d, m, å, p) => `?q=%22${d}${m}${å}${p}%22`],
    ["%20 foran", (d, m, å, p) => `fnr%20${d}${m}${å}${p}`],
    ["%20 mellom", (d, m, å, p) => `${d}${m}${å}%20${p}`],
    ["rett bak et prosenttegn", (d, m, å, p) => `50 %${d}${m}${å}${p}`],
    ["%2522", (d, m, å, p) => `?q=%2522${d}${m}${å}${p}%2522`],
    ["\\u0022", (d, m, å, p) => `\\u0022${d}${m}${å}${p}\\u0022`],
    ["\\x22", (d, m, å, p) => `\\x22${d}${m}${å}${p}\\x22`],
    ["helt år", (d, m, å, p) => `${d}.${m}.19${å} ${p}`],
    ["helt år, bindestrek før personnummeret", (d, m, å, p) => `${d}.${m}.20${å}-${p}`],
    ["helt år uten skilletegn", (d, m, å, p) => `${d}${m}19${å} ${p}`],
    ["helt år og personnummer", (d, m, å, p) => `født ${d}/${m}/19${å}, personnummer ${p}`],
    ["år først", (d, m, å, p) => `19${å}-${m}-${d} ${p}`],
    ["år først, og pnr", (d, m, å, p) => `19${å}-${m}-${d}, pnr. ${p}`],
    ["ved siden av et klokkeslett", (d, m, å, p) => `10:11:12.345 ${d}${m}${å}${p} 10:11:12`],
  ];
  test.each(hverMåteForHverType(TYPER, SKREVET))("finner %s: %s", (_, __, tekst) => {
    expect(antallIdentnumre(`Før. ${tekst} etter.`)).toBeGreaterThan(0);
  });

  test.each([
    ["tabellceller", (a: string, b: string) => `| ${a}    | ${b} |`],
    ["brede sifre", (a: string, b: string) => (a + b).replace(/\d/g, (s) => String.fromCodePoint(0xff10 + Number(s)))],
    ["usynlig tegn", (a: string, b: string) => `${a.slice(0, 3)}\u200b${a.slice(3)}${b}`],
  ])("finner fødselsnummer: %s", (_, skriv) => {
    const n = lagNummer("150385");
    expect(antallIdentnumre(skriv(n.slice(0, 6), n.slice(6)))).toBe(1);
  });

  test("dag og måned uten null foran, i en dato med hele året", () => {
    const n = lagNummer("050385");
    expect(antallIdentnumre(`5.3.1985 ${n.slice(6)}`)).toBe(1);
  });

  test("teller forskjellige numre", () => {
    expect(antallIdentnumre(TYPER.map(([, n]) => n).join(", "))).toBe(TYPER.length);
  });

  test.each([
    ["datoer og tall", "Endret 15.03.2026 (12345 rader), 2026-03-15 i MELOSYS-1234 og MELOSYS-5678"],
    ["maskert nummer", "150385***** og ***********"],
    ["et langt tall", "1234567890123456"],
  ])("lar stå: %s", (_, tekst) => {
    expect(antallIdentnumre(tekst)).toBe(0);
  });

  test("klokkeslett blir ikke til et nummer", () => {
    // Alle sekunder i et døgn med faste millisekunder, slik de står i en logg.
    let treff = 0;
    for (let s = 0; s < 86_400; s += 7) {
      const t = new Date(s * 1000).toISOString();
      treff += antallIdentnumre(`${t.slice(0, 10)} ${t.slice(11, 23)}`) + antallIdentnumre(t);
    }
    expect(treff).toBe(0);
  });
});

function hverMåteForHverType(typer: readonly (readonly [string, string])[], måter: [string, (d: string, m: string, å: string, p: string) => string][]): [string, string, string][] {
  return typer.flatMap(([type, n]) => måter.map(([navn, skriv]): [string, string, string] => [type, navn, skriv(n.slice(0, 2), n.slice(2, 4), n.slice(4, 6), n.slice(6))]));
}
