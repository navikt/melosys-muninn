// Ordsøket som reserve når hele søketeksten ikke står noe sted. Alt innhold er oppdiktet.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagFixtur } from "./wiki-sok-fixtur.ts";
import { kravAntall, MAKS_SVAR_BYTE, søk, søkeord } from "./wiki-sok-kjerne.ts";

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "wiki-sok-ord-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const ROT = path.join(tmp, "wikis", "melosys-fagwiki");
const env = { WIKI_MODEL_ROOTS: ROT, WIKI_READONLY_ROOTS: ROT };
const skriv = (rel: string, tekst: string) => writeFileSync(path.join(ROT, rel), tekst);

beforeAll(() => {
  lagFixtur(ROT, 10);
  skriv("begreper/Fløyteregelen.md", "# Fløyteregelen\n\nFor pliktige fløytister holdes all inntekt i skattepliktige perioder utenfor.\n\nMinstefløytebeløpet gjelder også.\n");
  skriv("begreper/Bare fløyte.md", "# Bare fløyte\n\nHer står bare fløyteregelen.\n");
  skriv("begreper/Bare perioder.md", "# Perioder\n\nSkattepliktige perioder for trommeslagere.\n");
  mkdirSync(path.join(ROT, ".quiz"));
  skriv(".quiz/x.md", "fløyteregelen skattepliktige perioder minstefløytebeløpet\n");
});

describe("søkeord", () => {
  test("fjerner fyllord, korte ord og bøyningsendelser, men beholder bindestrek og tall", () => {
    expect(søkeord("Tas næringsinntekten med når Nav vurderer minstebeløpet og 25-prosentregelen?")).toEqual([
      "næringsinntekt",
      "vurder",
      "minstebeløp",
      "25-prosentregel",
    ]);
    expect(søkeord("skattepliktige perioder")).toEqual(["skattepliktig", "period"]);
    expect(søkeord("A1 for EU")).toEqual(["a1"]);
    expect(søkeord("og i på")).toEqual([]);
  });
  test("en side må ha alle av ett eller to ord, ellers minst halvparten og minst to", () => {
    expect([1, 2, 3, 4, 5, 6].map(kravAntall)).toEqual([1, 2, 2, 2, 3, 3]);
  });
});

describe("fagwiki_sok med ordsøk som reserve", () => {
  test("en bøyd form uten treff på hele teksten finner siden med de andre formene", () => {
    const svar = søk(ROT, env, { tekst: "skattepliktig periode" });
    expect(svar.feil).toBe(false);
    expect(svar.tekst).toStartWith("Ingen treff for hele teksten «skattepliktig periode». Sider med flest av ordene «skattepliktig», «period»");
    expect(svar.tekst).toContain("begreper/Fløyteregelen.md — 2 av 2 ord");
    expect(svar.tekst).toContain("begreper/Fløyteregelen.md:3: For pliktige fløytister");
    expect(svar.tekst).toContain("lenke: /wiki?wiki=melosys-fagwiki&relPath=begreper%2FFl%C3%B8yteregelen.md");
  });

  test("sidene med flest av ordene kommer først, og en side med for få er ikke med", () => {
    const svar = søk(ROT, env, { tekst: "Gjelder fløyteregelen for trommeslagere i skattepliktige perioder?" });
    const sider = [...svar.tekst.matchAll(/^(\S.*\.md) — (\d) av 5 ord/gm)].map((m) => [m[1], m[2]]);
    // Krav: 3 av 5. Fløyteregelen.md har fire av ordene, Bare perioder.md tre, Bare fløyte.md bare ett.
    expect(sider).toEqual([
      ["begreper/Fløyteregelen.md", "4"],
      ["begreper/Bare perioder.md", "3"],
    ]);
  });

  test("med to ord må begge stå på siden", () => {
    const svar = søk(ROT, env, { tekst: "trommeslagere fløyteregelen" });
    expect(svar.tekst).toStartWith("Ingen treff for «trommeslagere fløyteregelen» i fagwikien.");
  });

  test("står hele teksten et sted, svarer søket som før, linje for linje", () => {
    const svar = søk(ROT, env, { tekst: "skattepliktige perioder" });
    expect(svar.tekst).toStartWith("2 treff for «skattepliktige perioder» i fagwikien:");
  });

  test("bare fyllord, og ett ord uten endelse, gir «ingen treff» uten ordsøk", () => {
    expect(søk(ROT, env, { tekst: "og i på" }).tekst).toStartWith("Ingen treff for «og i på» i fagwikien.");
    expect(søk(ROT, env, { tekst: "fagott" }).tekst).toStartWith("Ingen treff for «fagott» i fagwikien.");
  });

  test("ordsøket ser aldri quizbanken", () => {
    const svar = søk(ROT, env, { tekst: "fløyteregelen minstefløytebeløpet perioder" });
    expect(svar.tekst).not.toContain(".quiz");
  });

  test("maks begrenser antall sider, og resten telles", () => {
    const svar = søk(ROT, env, { tekst: "fløyteregelen skattepliktige perioden", maks: 1 });
    expect(svar.tekst.match(/\n {2}lenke: /g)?.length).toBe(1);
    expect(svar.tekst).toEndWith("…og 1 side til. Søk mer presist for å se dem.");
  });

  test("svaret holder seg under grensen også med mange lange sider", () => {
    const rot = path.join(tmp, "mange");
    lagFixtur(rot, 10);
    for (let i = 0; i < 60; i++) writeFileSync(path.join(rot, "begreper", `Lang ${i}.md`), `alfaord betaord ${"ø".repeat(1000)}\n`.repeat(3));
    const svar = søk(rot, { WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot }, { tekst: "betaord alfaord", maks: 50 });
    expect(Buffer.byteLength(svar.tekst)).toBeLessThanOrEqual(MAKS_SVAR_BYTE);
    expect(svar.tekst).toMatch(/…og \d+ sider til\. Søk mer presist for å se dem\.$/);
  });
});
