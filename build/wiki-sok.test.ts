import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagFixtur, sideNavn, SØKEORD } from "./wiki-sok-fixtur.ts";
import {
  AVVIST_LENKEBASE,
  AVVIST_ROT,
  AVVIST_STI,
  IKKE_SIDE,
  LASTES,
  MAKS_LINJELENGDE,
  MAKS_LINJER,
  MAKS_TREFF,
  VERKTØY,
  finnSider,
  lenkebase,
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

  test("rotsjekken kommer først, som i fagwiki_sok", () => {
    expect(les(ROT, {}, { relPath: "/etc/passwd" }).tekst).toBe(AVVIST_ROT);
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
  test(`gir 20 treff som standard, høyst ${MAKS_TREFF}, og sier hvor mange flere det var`, () => {
    const svar = søk(ROT, env(ROT), { tekst: "Avsnitt" });
    expect(svar.tekst).toStartWith("1200 treff");
    expect(svar.tekst.match(/\n {2}lenke: /g)?.length).toBe(20);
    expect(svar.tekst).toContain(`og ${1200 - 20} treff til`);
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

test("lenken koder parenteser, så chatten ikke avslutter lenken ved første )", () => {
  const relPath = "rare/side (utkast) !'*.md";
  for (const base of [null, "https://example.invalid"]) {
    const lenke = sideLenke(relPath, base);
    expect(lenke).toEndWith("relPath=rare%2Fside%20%28utkast%29%20%21%27%2A.md");
    expect(new URL(lenke, "https://example.invalid").searchParams.get("relPath")).toBe(relPath);
  }
});

describe("absolutte lenker fra WIKI_READER_BASE_URL", () => {
  const side = sideNavn(10);
  const kodet = "relPath=enheter%2F%C3%98velse%20p%C3%A5%20s%C3%A6rregler%2010.md";
  const medBase = (base: string) => ({ ...env(ROT), WIKI_READER_BASE_URL: base });

  test.each([
    ["https://example.invalid/", "https://example.invalid"],
    ["https://example.invalid", "https://example.invalid"],
    ["http://127.0.0.1:3197", "http://127.0.0.1:3197"],
    ["https://example.invalid/muninn//", "https://example.invalid/muninn"],
    ["HTTPS://Example.Invalid:443/", "https://example.invalid"],
    ["https://:@example.invalid", "https://example.invalid"],
  ])("%s gir basen %s", (verdi, base) => {
    expect(lenkebase({ WIKI_READER_BASE_URL: verdi })).toEqual({ base });
  });

  test("uten innstillingen er lenken relativ", () => {
    expect(lenkebase({})).toEqual({ base: null });
  });

  // Hver avvist verdi står med ordene i AVVIST_LENKEBASE som sier hvorfor den avvises.
  test.each([
    ["", "tom"],
    ["example.invalid", "http:// eller https://"],
    ["/wiki", "http:// eller https://"],
    ["ftp://example.invalid", "http:// eller https://"],
    ["javascript:alert(1)", "http:// eller https://"],
    ["https://example.invalid/?a=1", "?"],
    ["https://example.invalid/?", "?"],
    ["https://example.invalid/#top", "#"],
    ["https:example.invalid", "http:// eller https://"],
    ["https:\\\\example.invalid", "http:// eller https://"],
    ["http:///example.invalid", "rett fulgt av et vertsnavn"],
    ["https://\\example.invalid", "rett fulgt av et vertsnavn"],
    ["https://bruker:passord@example.invalid", "brukernavn eller passord"],
    ["https://bruker@example.invalid", "brukernavn eller passord"],
    ["https://:pw@example.invalid", "brukernavn eller passord"],
    ["https://example.invalid/ mellomrom", "mellomrom"],
    ["https://melosys-muninn.ansatt.nav.no ", "heller ikke til slutt"],
    ["https://melosys-muninn.ansatt.nav.no\n", "linjeskift"],
    ["https://", "vertsnavn"],
  ])("avviser %p, og feilmeldingen nevner %p", (verdi, ord) => {
    expect(lenkebase({ WIKI_READER_BASE_URL: verdi })).toBe("ugyldig");
    expect(AVVIST_LENKEBASE).toContain(ord);
  });

  test("fagwiki_sok og fagwiki_les gir absolutte lenker som peker tilbake til siden", () => {
    const sok = søk(ROT, medBase("https://example.invalid/"), { tekst: "Øvelse på særregler 10" });
    expect(sok.feil).toBe(false);
    expect(sok.tekst).toContain(`lenke: https://example.invalid/wiki?wiki=melosys-fagwiki&${kodet}`);
    const lest = les(ROT, medBase("http://127.0.0.1:3197"), { relPath: side.relPath });
    expect(lest.feil).toBe(false);
    const lenke = /^lenke: (.*)$/m.exec(lest.tekst)?.[1] ?? "";
    expect(lenke).toBe(`http://127.0.0.1:3197/wiki?wiki=melosys-fagwiki&${kodet}`);
    expect(new URL(lenke).searchParams.get("relPath")).toBe(side.relPath);
  });

  test("en ugyldig verdi gjør begge verktøyene utilgjengelige i stedet for å gi relative lenker", () => {
    for (const svar of [
      søk(ROT, medBase("example.invalid"), { tekst: SØKEORD }),
      les(ROT, medBase("example.invalid"), { relPath: side.relPath }),
    ]) {
      expect(svar).toEqual({ tekst: AVVIST_LENKEBASE, feil: true });
    }
  });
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

test("miljøvasken lar bare de to rotlistene og leserens adresse stå igjen", () => {
  const probe = `await import(${JSON.stringify(path.join(import.meta.dir, "wiki-sok-env.ts"))}); console.log(JSON.stringify(Object.keys(process.env).sort()));`;
  const r = Bun.spawnSync([process.execPath, "-e", probe], {
    env: { ...process.env, WIKI_MODEL_ROOTS: "/a", WIKI_READONLY_ROOTS: "/b", WIKI_READER_BASE_URL: "https://example.invalid", DB_URL: "postgresql://x", HEMMELIG_NØKKEL: "y" },
  });
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout.toString())).toEqual(["WIKI_MODEL_ROOTS", "WIKI_READER_BASE_URL", "WIKI_READONLY_ROOTS"]);
});

describe("svarets størrelse", () => {
  // muninn tar vare på høyst 16 KB verktøyutdata i sporene.
  const GRENSE = 16 * 1024;
  const byte = (s: string) => Buffer.byteLength(s, "utf8");

  test("fagwiki_les holder svaret under 16 KB, kutter lange linjer synlig og peker til neste fra", () => {
    const rot = path.join(tmp, "svaer-side");
    lagFixtur(rot, 10);
    const linjer = Array.from({ length: 400 }, (_, i) => `linje ${i + 1} ${"x".repeat(10_000)}`);
    writeFileSync(path.join(rot, "begreper", "Side 001.md"), linjer.join("\n"));
    const svar = les(rot, env(rot), { relPath: "begreper/Side 001.md" });
    expect(svar.feil).toBe(false);
    expect(byte(svar.tekst)).toBeLessThanOrEqual(GRENSE);
    expect(svar.tekst).toContain("[linjen er kuttet");
    const neste = Number(/les videre med fra=(\d+)\./.exec(svar.tekst)?.[1]);
    expect(neste).toBeGreaterThan(1);
    expect(svar.tekst).toContain(`(linje 1–${neste - 1} av 400)`);
    const videre = les(rot, env(rot), { relPath: "begreper/Side 001.md", fra: neste });
    expect(videre.tekst).toContain(`(linje ${neste}–`);
    expect(videre.tekst).toContain(`: linje ${neste} xxx`);
    expect(byte(videre.tekst)).toBeLessThanOrEqual(GRENSE);
  });

  test("fagwiki_les leser en hel side i biter under 16 KB uten å miste linjer", () => {
    const rot = path.join(tmp, "lange-linjer");
    lagFixtur(rot, 10);
    const linjer = Array.from({ length: 400 }, (_, i) => `linje ${i + 1} ${"æ".repeat(1000)}`);
    writeFileSync(path.join(rot, "begreper", "Side 001.md"), linjer.join("\n"));
    const sett: string[] = [];
    let fra: number | undefined = 1;
    for (let runde = 0; fra !== undefined && runde < 100; runde++) {
      const svar = les(rot, env(rot), { relPath: "begreper/Side 001.md", fra });
      expect(byte(svar.tekst)).toBeLessThanOrEqual(GRENSE);
      for (const m of svar.tekst.matchAll(/^ *\d+: (linje .*)$/gm)) sett.push(m[1]!);
      const neste = /les videre med fra=(\d+)\./.exec(svar.tekst)?.[1];
      fra = neste === undefined ? undefined : Number(neste);
    }
    expect(sett).toEqual(linjer);
  });

  test("fagwiki_les kutter en lang linje uten å dele et tegn", () => {
    const rot = path.join(tmp, "les-emoji");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Side 001.md"), `${"x".repeat(3999)}👍🏽${"y".repeat(5000)}\n`);
    const svar = les(rot, env(rot), { relPath: "begreper/Side 001.md" });
    expect(svar.tekst).toContain("[linjen er kuttet");
    expect(svar.tekst.isWellFormed()).toBe(true);
    expect(svar.tekst).toEndWith(`\n1: ${"x".repeat(3999)} … [linjen er kuttet, 9001 tegn]`);
  });

  test("fagwiki_sok holder svaret under 16 KB og teller treffene det ikke viser", () => {
    const rot = path.join(tmp, "mange-lange-treff");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Side 001.md"), Array.from({ length: 60 }, () => `treffer ${"ø".repeat(400)}`).join("\n"));
    const svar = søk(rot, env(rot), { tekst: "treffer", maks: 50 });
    expect(byte(svar.tekst)).toBeLessThanOrEqual(GRENSE);
    expect(svar.tekst).toStartWith("60 treff");
    const vist = svar.tekst.match(/\n {2}lenke: /g)?.length ?? 0;
    expect(vist).toBeGreaterThan(0);
    expect(vist).toBeLessThan(50);
    expect(svar.tekst).toContain(`og ${60 - vist} treff til`);
  });

  test("søketeksten gjentas med høyst 100 tegn", () => {
    const ingen = søk(ROT, env(ROT), { tekst: "q".repeat(200_000) });
    expect(ingen.tekst).toBe(`Ingen treff for «${"q".repeat(100)}…» i fagwikien.`);
    const rot = path.join(tmp, "lang-nål");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Side 001.md"), `${"w".repeat(500)}\n`);
    const funnet = søk(rot, env(rot), { tekst: "w".repeat(500) });
    expect(funnet.tekst.split("\n")[0]).toBe(`1 treff for «${"w".repeat(100)}…» i fagwikien:`);
  });

  const grafemLinje = (rot: string, slutt: string) => {
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Side 001.md"), `start ${"x".repeat(MAKS_LINJELENGDE - 7)}${slutt}zzz\n`);
    const svar = søk(rot, env(rot), { tekst: "start x" });
    return svar.tekst.split("\n").find((l) => l.startsWith("begreper/Side 001.md:1: "))!;
  };

  test("fagwiki_sok deler ikke en emoji når linjen kuttes", () => {
    const linje = grafemLinje(path.join(tmp, "grafem-emoji"), "👍🏽");
    expect(linje.isWellFormed()).toBe(true);
    expect(linje.endsWith("x…")).toBe(true);
  });

  test("fagwiki_sok skiller ikke en aksent fra bokstaven når linjen kuttes", () => {
    const linje = grafemLinje(path.join(tmp, "grafem-aksent"), "e\u0301");
    expect(linje.endsWith("x…")).toBe(true);
  });
});

describe("sidenavn slik speilet på Linux har dem", () => {
  test("et navn som begynner med bokstav og kolon, er en vanlig side inne i roten", () => {
    const rot = path.join(tmp, "kolon");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "A: x.md"), "kolonside\n");
    const svar = les(rot, env(rot), { relPath: "A: x.md" });
    expect(svar.feil).toBe(false);
    expect(svar.tekst).toContain("1: kolonside");
  });
  test("en sti stavet i NFD leser NFC-filen, og svaret viser NFC-stien", () => {
    const side = sideNavn(10);
    const nfd = side.relPath.normalize("NFD");
    expect(nfd).not.toBe(side.relPath);
    const svar = les(ROT, env(ROT), { relPath: nfd });
    expect(svar.feil).toBe(false);
    expect(svar.tekst.normalize("NFC")).toStartWith(`${side.relPath} (linje 1–14 av 14)`);
    // APFS åpner også NFD-stavemåten og viser den; på Linux, som poden, finnes bare NFC-navnet.
    if (process.platform === "linux") {
      expect(svar.tekst).toStartWith(`${side.relPath} (linje 1–14 av 14)`);
      expect(svar.tekst).toContain(`lenke: ${sideLenke(side.relPath)}`);
    }
  });
  test("finnes den eksakte stavemåten, leses den først", () => {
    const rot = path.join(tmp, "nfd-fil");
    lagFixtur(rot, 10);
    const nfd = "begreper/Åpen side på tvers.md".normalize("NFD");
    expect(nfd).not.toBe(nfd.normalize("NFC"));
    writeFileSync(path.join(rot, nfd), "nfd på disk\n");
    const svar = les(rot, env(rot), { relPath: nfd });
    expect(svar.feil).toBe(false);
    expect(svar.tekst).toContain("1: nfd på disk");
  });
  test(".mdx-sider teller ikke som til stede i lastesjekken og samles ikke", () => {
    const rot = path.join(tmp, "mdx");
    lagFixtur(rot, 10, new Set([3, 4]));
    for (const i of [3, 4]) writeFileSync(path.join(rot, sideNavn(i).relPath.replace(/\.md$/, ".mdx")), "mdx\n");
    expect(søk(rot, env(rot), { tekst: "Avsnitt" }).tekst).toStartWith(`${LASTES} (8 av 10`);
    expect(finnSider(realpathSync(rot)).sider.filter((s) => s.endsWith(".mdx"))).toEqual([]);
  });
});
