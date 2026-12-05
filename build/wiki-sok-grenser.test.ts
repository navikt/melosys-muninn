import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagFixtur, SØKEORD } from "./wiki-sok-fixtur.ts";
import { AVVIST_STI, LASTES, les, søk } from "./wiki-sok-kjerne.ts";

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "wiki-sok-grenser-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const env = (rot: string) => ({ WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot });
const HEMMELIG = "hemmelig innhold utenfor wikien";

let spioner: { mockRestore(): void }[] = [];
afterEach(() => {
  for (const s of spioner) s.mockRestore();
  spioner = [];
});

/** Kjører `handling` én gang, rett etter første kall til `fs[navn]` (eller rett før, når kallet kaster). */
function mellom(navn: "readdirSync" | "realpathSync" | "openSync", handling: () => void) {
  const original = fs[navn] as (...a: unknown[]) => unknown;
  let gjort = false;
  const spion = spyOn(fs, navn).mockImplementation(((...a: unknown[]) => {
    try {
      return original(...a);
    } finally {
      if (!gjort) {
        gjort = true;
        handling();
      }
    }
  }) as never);
  spioner.push(spion);
}

describe("index.md uten wikilenker", () => {
  test("en tom index.md lastes, svarer ikke «ingen treff»", () => {
    const rot = path.join(tmp, "tom-indeks");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "index.md"), "");
    const svar = søk(rot, env(rot), { tekst: "finnes ikke noe sted" });
    expect(svar.tekst).toStartWith(LASTES);
    expect(les(rot, env(rot), { relPath: "begreper/Side 003.md" }).tekst).toStartWith(LASTES);
  });
  test("en index.md med bare markdown-lenker lastes", () => {
    const rot = path.join(tmp, "md-lenker");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "index.md"), "# Indeks\n\n- [Side 003](begreper/Side%20003.md)\n");
    expect(søk(rot, env(rot), { tekst: "finnes ikke noe sted" }).tekst).toStartWith(LASTES);
  });
});

describe("speilet bytter filer mellom sjekk og lesing", () => {
  test("en rot som mangler ved sjekken og dukker opp før lesingen, leses ikke forbi realpath", () => {
    const utenfor = path.join(tmp, "utenfor-a");
    mkdirSync(utenfor);
    writeFileSync(path.join(utenfor, "x.md"), `${HEMMELIG}\n`);
    const ferdig = path.join(tmp, "ferdig-a");
    lagFixtur(ferdig, 10);
    symlinkSync(utenfor, path.join(ferdig, "a"));
    const rot = path.join(tmp, "rot-a");
    // Første realpath er avgrens sin sjekk av roten, som ennå ikke finnes; speilet legger den på plass rett etter.
    mellom("realpathSync", () => renameSync(ferdig, rot));
    const svar = les(rot, env(rot), { relPath: "a/x.md" });
    expect(svar.tekst).not.toContain(HEMMELIG);
    expect(svar.tekst).toBe(LASTES);
  });

  test("en mappe som byttes mot en symlenke ut etter sjekken, følges ikke", () => {
    const utenfor = path.join(tmp, "utenfor-b");
    mkdirSync(utenfor);
    writeFileSync(path.join(utenfor, "x.md"), `${HEMMELIG}\n`);
    const rot = path.join(tmp, "rot-b");
    lagFixtur(rot, 10);
    mkdirSync(path.join(rot, "b"));
    writeFileSync(path.join(rot, "b", "x.md"), "ekte side\n");
    // Første readdir er lastesjekkens gjennomgang, som kommer etter avgrens og før siden leses.
    mellom("readdirSync", () => {
      rmSync(path.join(rot, "b"), { recursive: true });
      symlinkSync(utenfor, path.join(rot, "b"));
    });
    const svar = les(rot, env(rot), { relPath: "b/x.md" });
    expect(svar.tekst).not.toContain(HEMMELIG);
    expect(svar.tekst).toBe(AVVIST_STI);
  });

  test("en mappe som byttes ut før åpningen og tilbake etter, avvises fordi den åpnede filen er en annen", () => {
    const utenfor = path.join(tmp, "utenfor-c");
    mkdirSync(utenfor);
    writeFileSync(path.join(utenfor, "x.md"), `${HEMMELIG}\n`);
    const rot = path.join(tmp, "rot-c");
    lagFixtur(rot, 10);
    mkdirSync(path.join(rot, "c"));
    writeFileSync(path.join(rot, "c", "x.md"), "ekte side\n");
    const ekte = path.join(tmp, "ekte-c");
    mellom("readdirSync", () => {
      renameSync(path.join(rot, "c"), ekte);
      symlinkSync(utenfor, path.join(rot, "c"));
      // Første open etter dette er siden, åpnet gjennom symlenken; så legges den ekte mappen tilbake før etterkontrollen.
      mellom("openSync", () => {
        rmSync(path.join(rot, "c"));
        renameSync(ekte, path.join(rot, "c"));
      });
    });
    const svar = les(rot, env(rot), { relPath: "c/x.md" });
    expect(svar.tekst).not.toContain(HEMMELIG);
    expect(svar.tekst).toBe(AVVIST_STI);
  });
});

describe("grensene sier fra når de hopper over sider", () => {
  test("en side over 4 MB: søket sier at den ble hoppet over, lesingen sier at den er for stor", () => {
    const rot = path.join(tmp, "stor");
    lagFixtur(rot, 10);
    writeFileSync(path.join(rot, "begreper", "Stor.md"), `${SØKEORD}\n${"a".repeat(4 * 1024 * 1024)}\n`);
    const svar = søk(rot, env(rot), { tekst: "finnes ikke noe sted" });
    expect(svar.tekst).toContain("Ingen treff");
    expect(svar.tekst).toContain("1 side over 4 MB");
    const lest = les(rot, env(rot), { relPath: "begreper/Stor.md" });
    expect(lest.tekst).toContain("for stor");
    expect(lest.tekst).not.toContain("Fant ingen side");
    expect(lest.feil).toBe(true);
  });

  test("sider dypere enn 20 mapper: søket sier at de ble hoppet over", () => {
    const rot = path.join(tmp, "dyp");
    lagFixtur(rot, 10);
    const dyp = path.join(rot, ...Array.from({ length: 22 }, (_, i) => `m${i}`));
    mkdirSync(dyp, { recursive: true });
    writeFileSync(path.join(dyp, "Dyp.md"), "dyp side\n");
    const svar = søk(rot, env(rot), { tekst: "finnes ikke noe sted" });
    expect(svar.tekst).toContain("Ingen treff");
    expect(svar.tekst).toContain("dypere enn 20 mapper");
  });

  test("flere enn 20 000 sider: søket sier at det stoppet", () => {
    const rot = path.join(tmp, "mange");
    lagFixtur(rot, 10);
    const mappe = path.join(rot, "mange");
    mkdirSync(mappe);
    for (let i = 0; i < 20_000; i++) writeFileSync(path.join(mappe, `s${i}.md`), "x\n");
    // index.md lenker også til 100 av dem, så wikien er lastet uansett hvilke 10 sider readdir-rekkefølgen lar falle bort.
    const lenker = Array.from({ length: 100 }, (_, i) => `- [[mange/s${i}]]`).join("\n");
    writeFileSync(path.join(rot, "index.md"), `${fs.readFileSync(path.join(rot, "index.md"), "utf8")}${lenker}\n`);
    const svar = søk(rot, env(rot), { tekst: "finnes ikke noe sted" });
    expect(svar.tekst).toContain("Ingen treff");
    expect(svar.tekst).toContain("stoppet etter 20 000 sider");
  });

  test("uten noe hoppet over sier søket ingenting om grenser", () => {
    const rot = path.join(tmp, "vanlig");
    lagFixtur(rot, 100);
    const svar = søk(rot, env(rot), { tekst: SØKEORD });
    expect(svar.tekst).not.toContain("ikke søkt i");
    expect(svar.tekst).not.toContain("stoppet etter");
  });
});
