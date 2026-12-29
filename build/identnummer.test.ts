import { describe, expect, test } from "bun:test";
import { erIdentnummer, MASKE, maskerIdentnumre } from "./identnummer.ts";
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
    ["for stor avstand", `${a}    ${b}`],
    ["et ord mellom", `${a} og ${b}`],
    ["saksnøkkel, dato og beløp", "MELOSYS-1234 endret 2026-12-18, 123 456 kroner"],
  ])("lar stå: %s", (_, tekst) => {
    expect(maskerIdentnumre(tekst)).toEqual({ tekst, antall: 0 });
  });
});
