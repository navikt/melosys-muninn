import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagFixtur, sideNavn, SØKEORD } from "./wiki-sok-fixtur.ts";
import {
  AVVIST_ROT,
  AVVIST_STI,
  IKKE_SIDE,
  LASTES,
  MAKS_LINJELENGDE,
  MAKS_LINJER,
  MAKS_TREFF,
  VERKTØY,
  les,
  sideLenke,
  søk,
  wikilenker,
} from "./wiki-sok-kjerne.ts";

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "wiki-sok-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const env = (rot: string) => ({ WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot });

const ROT = path.join(tmp, "wikis", "melosys-fagwiki");
const UTENFOR = path.join(tmp, "hemmelig.md");

beforeAll(() => {
  lagFixtur(ROT);
  writeFileSync(UTENFOR, "hemmelig innhold\n");
  symlinkSync(UTENFOR, path.join(ROT, "begreper", "lenke-ut.md"));
  symlinkSync(tmp, path.join(ROT, "mappe-ut"));
  writeFileSync(path.join(ROT, ".bucket-mirror"), "source: gs://eksempel\n");
  writeFileSync(path.join(ROT, ".bucket-mirror.lock"), "");
  writeFileSync(path.join(ROT, "begreper", `.Side 004.md.bmtmp-${"0".repeat(36)}`), `${SØKEORD} i en halvskrevet fil\n`);
});

describe("fagwiki_les holder stien innenfor roten", () => {
  const forsøk = [
    ["../", "../"],
    ["../../../app/nais-entrypoint.ts", "../../../app/nais-entrypoint.ts"],
    ["en absolutt sti inn i roten", () => path.join(ROT, "index.md")],
    ["/etc/passwd", "/etc/passwd"],
    ["en symlenke ut av roten", "begreper/lenke-ut.md"],
    ["en mappe-symlenke ut av roten", "mappe-ut/hemmelig.md"],
    ["en sti som går ut og inn igjen gjennom en annen mappe", "../melosys-fagwiki-kopi/index.md"],
  ] as const;
  for (const [navn, sti] of forsøk) {
    test(`avviser ${navn}`, () => {
      const relPath = typeof sti === "function" ? sti() : sti;
      const svar = les(ROT, env(ROT), { relPath });
      expect(svar.tekst).toBe(AVVIST_STI);
      expect(svar.feil).toBe(true);
    });
  }

  test("avviser før lastesjekken: en tom rot gir avvisning, ikke «lastes»", () => {
    const tom = path.join(tmp, "tom-rot");
    mkdirSync(tom);
    for (const relPath of ["../", "../../../app/nais-entrypoint.ts", "/etc/passwd"]) {
      expect(les(tom, env(tom), { relPath }).tekst).toBe(AVVIST_STI);
    }
    expect(les(tom, env(tom), { relPath: "index.md" }).tekst).toBe(LASTES);
  });

  test("avviser også når roten ikke finnes ennå", () => {
    const mangler = path.join(tmp, "finnes-ikke");
    expect(les(mangler, env(mangler), { relPath: "../../../app/nais-entrypoint.ts" }).tekst).toBe(AVVIST_STI);
  });

  test("avviser før rotsjekken", () => {
    expect(les(ROT, {}, { relPath: "/etc/passwd" }).tekst).toBe(AVVIST_STI);
  });

  test("speilets markør, lås og midlertidige filer er ingen sider", () => {
    for (const relPath of [".bucket-mirror", ".bucket-mirror.lock", `begreper/.Side 004.md.bmtmp-${"0".repeat(36)}`]) {
      expect(les(ROT, env(ROT), { relPath }).tekst).toBe(IKKE_SIDE);
    }
  });

  test("en sti som ikke er en streng avvises", () => {
    expect(les(ROT, env(ROT), { relPath: 42 }).tekst).toBe(AVVIST_STI);
    expect(les(ROT, env(ROT), {}).tekst).toBe(AVVIST_STI);
  });
});

describe("roten må stå i begge listene", () => {
  test("står den i begge, svarer søket", () => {
    expect(søk(ROT, env(ROT), { tekst: SØKEORD }).feil).toBe(false);
  });
  test("mangler den i WIKI_MODEL_ROOTS, avvises den", () => {
    expect(søk(ROT, { WIKI_READONLY_ROOTS: ROT }, { tekst: SØKEORD }).tekst).toBe(AVVIST_ROT);
    expect(les(ROT, { WIKI_READONLY_ROOTS: ROT }, { relPath: "index.md" }).tekst).toBe(AVVIST_ROT);
  });
  test("mangler den i WIKI_READONLY_ROOTS, avvises den", () => {
    expect(søk(ROT, { WIKI_MODEL_ROOTS: ROT }, { tekst: SØKEORD }).tekst).toBe(AVVIST_ROT);
  });
  test("står den i en liste med flere røtter, godtas den", () => {
    const flere = `/tmp/annen, ${ROT} ,/tmp/tredje`;
    expect(søk(ROT, { WIKI_MODEL_ROOTS: flere, WIKI_READONLY_ROOTS: `${ROT}/` }, { tekst: SØKEORD }).feil).toBe(false);
  });
  test("er den stavet annerledes i en liste, avvises den", () => {
    const alias = path.join(tmp, "alias-rot");
    symlinkSync(ROT, alias);
    expect(søk(ROT, { WIKI_MODEL_ROOTS: alias, WIKI_READONLY_ROOTS: ROT }, { tekst: SØKEORD }).tekst).toBe(AVVIST_ROT);
    expect(søk(ROT, { WIKI_MODEL_ROOTS: ROT.toUpperCase(), WIKI_READONLY_ROOTS: ROT }, { tekst: SØKEORD }).tekst).toBe(AVVIST_ROT);
    expect(søk(ROT, { WIKI_MODEL_ROOTS: `${ROT}-2`, WIKI_READONLY_ROOTS: ROT }, { tekst: SØKEORD }).tekst).toBe(AVVIST_ROT);
  });
  test("uten rot-argument avvises alt", () => {
    expect(søk(undefined, env(ROT), { tekst: SØKEORD }).tekst).toBe(AVVIST_ROT);
    expect(les(undefined, env(ROT), { relPath: "index.md" }).tekst).toBe(AVVIST_ROT);
  });
});

describe("wikien lastes til index.md og 90 % av sidene den lenker til finnes", () => {
  test("en rot som mangler, lastes", () => {
    const mangler = path.join(tmp, "ikke-her");
    expect(søk(mangler, env(mangler), { tekst: SØKEORD }).tekst).toBe(LASTES);
  });
  test("en rot uten index.md lastes, selv med sider", () => {
    const rot = path.join(tmp, "uten-indeks");
    lagFixtur(rot);
    rmSync(path.join(rot, "index.md"));
    expect(søk(rot, env(rot), { tekst: SØKEORD }).tekst).toBe(LASTES);
  });
  test("en halvfylt rot lastes og svarer aldri «ingen treff»", () => {
    const rot = path.join(tmp, "halvfylt");
    lagFixtur(rot, 100, new Set(Array.from({ length: 50 }, (_, i) => i + 51)));
    const svar = søk(rot, env(rot), { tekst: "finnes ikke noe sted" });
    expect(svar.tekst).toStartWith(LASTES);
    expect(svar.tekst).toContain("50 av 100");
    expect(les(rot, env(rot), { relPath: sideNavn(1).relPath }).tekst).toStartWith(LASTES);
  });
  test("grensen følger wikiens størrelse: 89 av 100 og 8 av 10 lastes, 90 av 100 er lastet", () => {
    const under = path.join(tmp, "89");
    lagFixtur(under, 100, new Set(Array.from({ length: 11 }, (_, i) => i + 1)));
    expect(søk(under, env(under), { tekst: "x" }).tekst).toStartWith(LASTES);
    const over = path.join(tmp, "90");
    lagFixtur(over, 100, new Set(Array.from({ length: 10 }, (_, i) => i + 1)));
    expect(søk(over, env(over), { tekst: "finnes ikke noe sted" }).tekst).toContain("Ingen treff");
    const liten = path.join(tmp, "liten");
    lagFixtur(liten, 10, new Set([3, 7]));
    expect(søk(liten, env(liten), { tekst: "x" }).tekst).toStartWith(LASTES);
  });
  test("lenker leses som i muninn: alias, anker og escape fjernes, et rent anker er ingen lenke", () => {
    expect(wikilenker("[[A]] [[mappe/B|tekst]] [[C#del]] [[#bare]] [[D\\]] [[uavsluttet\n[[E]]")).toEqual(["A", "mappe/B", "C", "D", "E"]);
  });
});

describe("fagwiki_sok", () => {
  test("finner et ord uten hensyn til store og små bokstaver, med sti, linje og lenke", () => {
    const svar = søk(ROT, env(ROT), { tekst: SØKEORD.toUpperCase() });
    expect(svar.feil).toBe(false);
    expect(svar.tekst).toStartWith(`4 treff for «${SØKEORD.toUpperCase()}»`);
    const side = sideNavn(25);
    expect(svar.tekst).toContain(`${side.relPath}:15: Her gjelder ${SØKEORD} for side 25.`);
    expect(svar.tekst).toContain(`lenke: ${sideLenke(side.relPath)}`);
    // Den halvskrevne punktum-filen og symlenkene leses ikke.
    expect(svar.tekst).not.toContain("halvskrevet");
  });
  test("søker bokstavelig, ikke som regex", () => {
    expect(søk(ROT, env(ROT), { tekst: "Avsnitt .*" }).tekst).toContain("Ingen treff");
    expect(søk(ROT, env(ROT), { tekst: "Avsnitt 1:" }).feil).toBe(false);
  });
  test(`gir høyst ${MAKS_TREFF} treff og sier hvor mange flere det var`, () => {
    const svar = søk(ROT, env(ROT), { tekst: "Avsnitt" });
    expect(svar.tekst).toStartWith("1200 treff");
    expect(svar.tekst.match(/\n {2}lenke: /g)?.length).toBe(MAKS_TREFF);
    expect(svar.tekst).toContain(`og ${1200 - MAKS_TREFF} treff til`);
    expect(søk(ROT, env(ROT), { tekst: "Avsnitt", maks: 3 }).tekst.match(/\n {2}lenke: /g)?.length).toBe(3);
    expect(søk(ROT, env(ROT), { tekst: "Avsnitt", maks: 999 }).tekst.match(/\n {2}lenke: /g)?.length).toBe(MAKS_TREFF);
  });
  test(`kutter linjen ved ${MAKS_LINJELENGDE} tegn`, () => {
    const rot = path.join(tmp, "lang");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Side 001.md"), `start ${"x".repeat(1000)}\n`);
    const svar = søk(rot, env(rot), { tekst: "start xx" });
    const linje = svar.tekst.split("\n").find((l) => l.startsWith("begreper/Side 001.md:1: "))!;
    expect(linje.length).toBe("begreper/Side 001.md:1: ".length + MAKS_LINJELENGDE + 1);
    expect(linje.endsWith("…")).toBe(true);
  });
  test("en tom tekst avvises", () => {
    expect(søk(ROT, env(ROT), { tekst: "  " }).feil).toBe(true);
  });
});

describe("fagwiki_les", () => {
  test("leser en side med linjenummer og lenke", () => {
    const side = sideNavn(25);
    const svar = les(ROT, env(ROT), { relPath: side.relPath });
    expect(svar.feil).toBe(false);
    expect(svar.tekst).toContain(`${side.relPath} (linje 1–15 av 15)`);
    expect(svar.tekst).toContain(`lenke: ${sideLenke(side.relPath)}`);
    expect(svar.tekst).toContain(`15: Her gjelder ${SØKEORD} for side 25.`);
    expect(svar.tekst).not.toContain("Siden fortsetter");
  });
  test(`leser høyst ${MAKS_LINJER} linjer og sier at siden fortsetter`, () => {
    const rot = path.join(tmp, "lang-side");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Side 001.md"), Array.from({ length: 1000 }, (_, i) => `linje ${i + 1}`).join("\n"));
    const svar = les(rot, env(rot), { relPath: "begreper/Side 001.md", antall: 5000 });
    expect(svar.tekst).toContain(`(linje 1–${MAKS_LINJER} av 1000)`);
    expect(svar.tekst).toContain(`Siden fortsetter: les videre med fra=${MAKS_LINJER + 1}.`);
    const neste = les(rot, env(rot), { relPath: "begreper/Side 001.md", fra: 990, antall: 50 });
    expect(neste.tekst).toContain("(linje 990–1000 av 1000)");
    expect(neste.tekst).toContain("1000: linje 1000");
    expect(neste.tekst).not.toContain("Siden fortsetter");
  });
  test("en side som ikke finnes, gir en feil som peker til søket", () => {
    expect(les(ROT, env(ROT), { relPath: "begreper/Finnes ikke.md" }).tekst).toContain("fagwiki_sok");
  });
});

test("lenken til leseren koder en sti med æøå og mellomrom", () => {
  expect(sideLenke("begreper/Øvelse på særregler 10.md")).toBe(
    "/wiki?wiki=melosys-fagwiki&relPath=begreper%2F%C3%98velse%20p%C3%A5%20s%C3%A6rregler%2010.md",
  );
});

test("skjemaene har bare type, properties og required, ingen $schema eller additionalProperties", () => {
  const nøkler = (o: unknown): string[] =>
    o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => [k, ...nøkler(v)]) : [];
  for (const v of VERKTØY) {
    expect(Object.keys(v.inputSchema).sort()).toEqual(["properties", "required", "type"]);
    expect(nøkler(v.inputSchema)).not.toContain("$schema");
    expect(nøkler(v.inputSchema)).not.toContain("additionalProperties");
  }
  expect(VERKTØY.map((v) => v.name)).toEqual(["fagwiki_sok", "fagwiki_les"]);
});

test("miljøvasken lar bare de to rotlistene stå igjen", () => {
  const probe = `await import(${JSON.stringify(path.join(import.meta.dir, "wiki-sok-env.ts"))}); console.log(JSON.stringify(Object.keys(process.env).sort()));`;
  const r = Bun.spawnSync([process.execPath, "-e", probe], {
    env: { ...process.env, WIKI_MODEL_ROOTS: "/a", WIKI_READONLY_ROOTS: "/b", DB_URL: "postgresql://x", HEMMELIG_NØKKEL: "y" },
  });
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout.toString())).toEqual(["WIKI_MODEL_ROOTS", "WIKI_READONLY_ROOTS"]);
});
