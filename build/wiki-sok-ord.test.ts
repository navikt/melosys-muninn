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

describe("fix-runde 1", () => {
  test("en svært lang søketekst holder svaret under grensen og viser likevel siden", () => {
    const svar = søk(ROT, env, { tekst: `skattepliktig periode ${"zz".repeat(9000)}` });
    expect(Buffer.byteLength(svar.tekst)).toBeLessThanOrEqual(MAKS_SVAR_BYTE);
    expect(svar.tekst).toContain("begreper/Fløyteregelen.md — ");
    expect(svar.tekst).toContain("\n  lenke: ");
  });

  test("et ord som står inne i et annet ord på siden, telles ikke for seg", () => {
    // «pliktig» står bare inne i «skattepliktige»: siden har to av ordene, ikke tre.
    const svar = søk(ROT, env, { tekst: "pliktig skattepliktige perioder trompet" });
    expect(svar.tekst).toContain("begreper/Bare perioder.md — 2 av 4 ord (skattepliktig, period)");
  });

  test("en lang oversiktsside med alle ordene spredt rangeres under en kort side om temaet", () => {
    const rot = path.join(tmp, "rangering");
    lagFixtur(rot, 10);
    const fyll = Array.from({ length: 200 }, (_, i) => `Linje ${i} om noe helt annet.`);
    fyll[10] = "Her nevnes klarinettregelen.";
    fyll[90] = "Her nevnes en egen grense.";
    fyll[180] = "Her nevnes klarinettregelen igjen, med en grense.";
    writeFileSync(path.join(rot, "begreper", "Aaa oversikt.md"), `${fyll.join("\n")}\n`);
    writeFileSync(path.join(rot, "begreper", "Klarinettregelen.md"), "# Klarinettregelen\n\nKlarinettregelen har en egen grense.\n");
    const svar = søk(rot, { WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot }, { tekst: "klarinettregelen grense" });
    const sider = [...svar.tekst.matchAll(/^(\S.*\.md) — /gm)].map((m) => m[1]);
    expect(sider).toEqual(["begreper/Klarinettregelen.md", "begreper/Aaa oversikt.md"]);
  });
});

describe("fix-runde 2", () => {
  test("et kort ord som også står for seg selv på siden, telles selv om et lengre søkeord inneholder det", () => {
    const rot = path.join(tmp, "fritt-ord");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Pliktig medlem.md"), "# Medlem\n\nEt pliktig medlem betaler avgift.\nInntekten er skattepliktig til Norge.\n");
    const svar = søk(rot, { WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot }, { tekst: "pliktig skattepliktig" });
    expect(svar.tekst).toContain("begreper/Pliktig medlem.md — 2 av 2 ord (pliktig, skattepliktig)");
  });

  test("sier fra når søketeksten har flere ord enn søket bruker", () => {
    const rot = path.join(tmp, "mange-ord");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Pliktig medlem.md"), "Et pliktig medlem.\n");
    const fyll = Array.from({ length: 20 }, (_, i) => `blabla${String.fromCharCode(97 + i)}zz`).join(" ");
    const svar = søk(rot, { WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot }, { tekst: `${fyll} pliktig medlem` });
    expect(svar.tekst).toContain("Bare de 20 første av 22 søkeord ble brukt.");
  });

  test("ved like mange ord og like lange sider kommer siden med mest av det sjeldne ordet først", () => {
    const rot = path.join(tmp, "idf");
    lagFixtur(rot, 10);
    const side = (sjelden: number, vanlig: number) =>
      [...Array(sjelden).fill("om sjeldenord her"), ...Array(vanlig).fill("om vanligord her")].join("\n") + "\n";
    writeFileSync(path.join(rot, "begreper", "Aaa vanlig.md"), side(1, 3));
    writeFileSync(path.join(rot, "begreper", "Zzz sjelden.md"), side(3, 1));
    for (let i = 0; i < 8; i++) writeFileSync(path.join(rot, "enheter", `Vanlig ${i}.md`), "vanligord\n");
    const svar = søk(rot, { WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot }, { tekst: "sjeldenord vanligord" });
    const sider = [...svar.tekst.matchAll(/^(\S.*\.md) — /gm)].map((m) => m[1]);
    expect(sider).toEqual(["begreper/Zzz sjelden.md", "begreper/Aaa vanlig.md"]);
  });
});

describe("klassesjekk: ord inne i ord, per ord på linjen", () => {
  const lagRot = (navn: string, sider: Record<string, string>) => {
    const rot = path.join(tmp, navn);
    lagFixtur(rot, 10);
    for (const [rel, tekst] of Object.entries(sider)) writeFileSync(path.join(rot, "begreper", rel), tekst);
    return { rot, env: { WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot } };
  };

  test("et kort ord som står fritt senere på samme linje, telles", () => {
    const { rot, env } = lagRot("samme-linje", { "A.md": "Inntekten er skattepliktig for et pliktig medlem.\n" });
    expect(søk(rot, env, { tekst: "pliktig skattepliktig" }).tekst).toContain("begreper/A.md — 2 av 2 ord (pliktig, skattepliktig)");
  });

  test("ett ord inne i et annet på flere nivåer (lov ⊂ lovvalg ⊂ lovvalgsregel)", () => {
    const { rot, env } = lagRot("nestet", { "A.md": "lovvalgsregel og lovvalg\n", "B.md": "bare lovvalgsregelen\n" });
    const svar = søk(rot, env, { tekst: "lov lovvalg lovvalgsregel" }).tekst;
    expect(svar).toContain("begreper/A.md — 2 av 3 ord (lovvalg, lovvalgsregel)");
    expect(svar).not.toContain("begreper/B.md");
  });

  test("en svært lang linje søkes på kort tid", () => {
    const { rot, env } = lagRot("lang-linje", { "A.md": `${"skattepliktig ".repeat(30_000)}\n` });
    const start = performance.now();
    søk(rot, env, { tekst: "pliktighet skattepliktig pliktig" });
    expect(performance.now() - start).toBeLessThan(300);
  });

  test("merknaden om utelatte ord står også i et svar med treff", () => {
    const fyll = Array.from({ length: 20 }, (_, i) => `blabla${String.fromCharCode(97 + i)}zz`);
    // Siden har ti av de 20 ordene som brukes (kravet), i motsatt rekkefølge så hele teksten ikke står der.
    const { rot, env } = lagRot("mange-ord-treff", { "A.md": `${fyll.slice(0, 10).reverse().join(" ")}\n` });
    const svar = søk(rot, env, { tekst: `${fyll.join(" ")} pliktig medlem` }).tekst;
    expect(svar).toContain("begreper/A.md — 10 av 20 ord");
    expect(svar).toContain("Bare de 20 første av 22 søkeord ble brukt.");
  });
});
