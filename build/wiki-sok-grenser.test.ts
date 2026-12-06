import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagFixtur, SØKEORD } from "./wiki-sok-fixtur.ts";
import { AVVIST_ROT, AVVIST_STI, AVVIST_SYMLENKEROT, IKKE_SIDE, LASTES, les, søk } from "./wiki-sok-kjerne.ts";

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "wiki-sok-grenser-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const env = (rot: string) => ({ WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot });
const HEMMELIG = "hemmelig innhold utenfor wikien";

let spioner: { mockRestore(): void }[] = [];
afterEach(() => {
  for (const s of spioner) s.mockRestore();
  spioner = [];
});

/** Kjører `handling` én gang, rett etter kall nummer `nr` til `fs[navn]` (også når kallet kaster). */
function mellom(navn: "readdirSync" | "realpathSync" | "openSync", handling: () => void, nr = 1) {
  const original = fs[navn] as (...a: unknown[]) => unknown;
  let kall = 0;
  const spion = spyOn(fs, navn).mockImplementation(((...a: unknown[]) => {
    try {
      return original(...a);
    } finally {
      if (++kall === nr) handling();
    }
  }) as never);
  spioner.push(spion);
}

/** Kjører `handling` rett etter de første `ganger` kallene til openSync på en sti som slutter med `slutt`. */
function etterÅpning(slutt: string, handling: () => void, ganger = 1) {
  const original = fs.openSync as (...a: unknown[]) => number;
  let igjen = ganger;
  const spion = spyOn(fs, "openSync").mockImplementation(((...a: unknown[]) => {
    const fd = original(...a);
    if (igjen > 0 && String(a[0]).endsWith(slutt)) {
      igjen--;
      handling();
    }
    return fd;
  }) as never);
  spioner.push(spion);
}

/** Skriver en ny versjon av siden slik speilet gjør: midlertidig punktum-fil i samme mappe, så rename over. */
function speilSkriv(fil: string, tekst: string) {
  const midlertidig = path.join(path.dirname(fil), `.${path.basename(fil)}.tmp-${Math.random().toString(36).slice(2)}`);
  writeFileSync(midlertidig, tekst);
  renameSync(midlertidig, fil);
}

describe("rekkefølgen i fagwiki_les når roten mangler", () => {
  test("en rot som mangler og ikke står i listene, avvises, svarer ikke «lastes»", () => {
    const rot = path.join(tmp, "finnes-ikke-uten-godkjenning");
    const svar = les(rot, {}, { relPath: "begreper/Side 003.md" });
    expect(svar.tekst).toBe(AVVIST_ROT);
    expect(svar.feil).toBe(true);
  });
  test("en godkjent rot som mangler: en sti som ikke er en wikiside, avvises som søket avviser tom tekst før lastesjekken", () => {
    const rot = path.join(tmp, "finnes-ikke-godkjent");
    for (const relPath of ["notat.txt", ".lås/x.md"]) {
      const svar = les(rot, env(rot), { relPath });
      expect(svar.tekst).toBe(IKKE_SIDE);
      expect(svar.feil).toBe(true);
    }
    expect(les(rot, env(rot), { relPath: "begreper/Side 003.md" }).tekst).toBe(LASTES);
  });
});

describe("speilet skriver en ny versjon av siden mens den leses", () => {
  test("en rename over siden rett etter åpningen gir ny eller gammel tekst, aldri «Avvist»", () => {
    const rot = path.join(tmp, "rename-en-gang");
    lagFixtur(rot, 10);
    const fil = path.join(rot, "begreper", "Side 003.md");
    writeFileSync(fil, "gammel versjon\n");
    etterÅpning("Side 003.md", () => speilSkriv(fil, "ny versjon\n"));
    const svar = les(rot, env(rot), { relPath: "begreper/Side 003.md" });
    expect(svar.tekst).not.toBe(AVVIST_STI);
    expect(svar.feil).toBe(false);
    expect(svar.tekst).toMatch(/1: (ny|gammel) versjon/);
  });
  test("en sti som ender på «(deleted)» fordi siden ble byttet under kallet, gir siden, ikke «Fant ingen side»", () => {
    const rot = path.join(tmp, "realpath-deleted");
    lagFixtur(rot, 10);
    // Kjernen gir stien halen « (deleted)» når filen bak håndtaket er erstattet. På Linux kommer stien fra
    // readlinkSync(/proc/self/fd/<fd>), ellers fra realpathSync. Bare kallet etter at siden er åpnet endres.
    let åpnet = false;
    etterÅpning("Side 003.md", () => (åpnet = true));
    let igjen = 1;
    for (const navn of ["realpathSync", "readlinkSync"] as const) {
      const original = fs[navn] as (...a: unknown[]) => string;
      const spion = spyOn(fs, navn).mockImplementation(((...a: unknown[]) => {
        const ekte = original(...a);
        if (åpnet && igjen > 0 && String(ekte).endsWith("Side 003.md")) {
          igjen--;
          return `${ekte} (deleted)`;
        }
        return ekte;
      }) as never);
      spioner.push(spion);
    }
    const svar = les(rot, env(rot), { relPath: "begreper/Side 003.md" });
    expect(svar.tekst).toContain("1: # Side 003");
    expect(svar.feil).toBe(false);
  });
  test("byttes siden etter hver åpning, svarer den «lastes» etter ett nytt forsøk", () => {
    const rot = path.join(tmp, "rename-hver-gang");
    lagFixtur(rot, 10);
    const fil = path.join(rot, "begreper", "Side 003.md");
    let n = 0;
    etterÅpning("Side 003.md", () => speilSkriv(fil, `versjon ${++n}\n`), Infinity);
    const svar = les(rot, env(rot), { relPath: "begreper/Side 003.md" });
    expect(svar).toEqual({ tekst: LASTES, feil: false });
    expect(n).toBe(2);
  });
  test("en mappe byttet mot en symlenke ut rett etter åpningen avvises fortsatt", () => {
    const utenfor = path.join(tmp, "utenfor-d");
    mkdirSync(utenfor);
    writeFileSync(path.join(utenfor, "x.md"), `${HEMMELIG}\n`);
    const rot = path.join(tmp, "rot-d");
    lagFixtur(rot, 10);
    mkdirSync(path.join(rot, "d"));
    writeFileSync(path.join(rot, "d", "x.md"), "ekte side\n");
    etterÅpning("d/x.md", () => {
      renameSync(path.join(rot, "d"), path.join(tmp, "ekte-d"));
      symlinkSync(utenfor, path.join(rot, "d"));
    });
    const svar = les(rot, env(rot), { relPath: "d/x.md" });
    expect(svar.tekst).not.toContain(HEMMELIG);
    expect(svar).toEqual({ tekst: AVVIST_STI, feil: true });
  });
});

describe("på Linux avgjør håndtaket om filen ligger innenfor roten", () => {
  const påLinux = process.platform === "linux";
  function procSvarer(svar: (ekte: string) => string) {
    const original = fs.readlinkSync as (...a: unknown[]) => string;
    const spion = spyOn(fs, "readlinkSync").mockImplementation(((...a: unknown[]) => {
      const ekte = original(...a);
      return String(a[0]).startsWith("/proc/self/fd/") && String(ekte).endsWith("Side 003.md") ? svar(String(ekte)) : ekte;
    }) as never);
    spioner.push(spion);
  }
  test.skipIf(!påLinux)("en fil som /proc/self/fd viser utenfor roten, avvises selv om stien er innenfor", () => {
    const rot = path.join(tmp, "proc-utenfor");
    lagFixtur(rot, 10);
    procSvarer(() => path.join(tmp, "hemmelig.md"));
    expect(les(rot, env(rot), { relPath: "begreper/Side 003.md" })).toEqual({ tekst: AVVIST_STI, feil: true });
  });
  test.skipIf(!påLinux)("kan /proc/self/fd ikke leses, avvises filen", () => {
    const rot = path.join(tmp, "proc-mangler");
    lagFixtur(rot, 10);
    procSvarer(() => {
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    });
    expect(les(rot, env(rot), { relPath: "begreper/Side 003.md" })).toEqual({ tekst: AVVIST_STI, feil: true });
  });
  test.skipIf(!påLinux)("en relativ sti fra /proc/self/fd avvises, også når arbeidsmappen er roten", () => {
    const rot = path.join(tmp, "proc-relativ");
    lagFixtur(rot, 10);
    procSvarer(() => "(unreachable)/begreper/Side 003.md");
    const før = process.cwd();
    process.chdir(rot);
    try {
      expect(les(rot, env(rot), { relPath: "begreper/Side 003.md" })).toEqual({ tekst: AVVIST_STI, feil: true });
    } finally {
      process.chdir(før);
    }
  });
});

describe("på Linux følges ikke en forelder til roten som byttes mot en symlenke", () => {
  const påLinux = process.platform === "linux";
  const MARKØR = "UTENFOR-MARKØR";
  /** `par/rot` er wikien; `ondpar/rot` er en komplett wiki der d/x.md har markøren. */
  function lagForeldre(navn: string) {
    const base = path.join(tmp, navn);
    for (const [forelder, tekst] of [["par", "ekte side\n"], ["ondpar", `${MARKØR}\n`]] as const) {
      const rot = path.join(base, forelder, "rot");
      lagFixtur(rot, 10);
      mkdirSync(path.join(rot, "d"));
      writeFileSync(path.join(rot, "d", "x.md"), tekst);
    }
    const par = path.join(base, "par");
    const ekte = path.join(base, "par-ekte");
    return {
      rot: path.join(par, "rot"),
      tilSymlenke: () => {
        renameSync(par, ekte);
        symlinkSync(path.join(base, "ondpar"), par);
      },
      tilbake: () => {
        rmSync(par);
        renameSync(ekte, par);
      },
    };
  }

  test.skipIf(!påLinux)("en rot som nås gjennom en symlenke, avvises synlig", () => {
    const f = lagForeldre("forelder-fast");
    f.tilSymlenke();
    try {
      expect(les(f.rot, env(f.rot), { relPath: "d/x.md" })).toEqual({ tekst: AVVIST_SYMLENKEROT, feil: true });
      expect(søk(f.rot, env(f.rot), { tekst: MARKØR })).toEqual({ tekst: AVVIST_SYMLENKEROT, feil: true });
    } finally {
      f.tilbake();
    }
  });

  test.skipIf(!påLinux)("forelderen byttes etter hvert realpath-kall i lesingen: filen i det andre treet leses aldri", () => {
    const f = lagForeldre("forelder-bytte");
    const svar: string[] = [];
    for (let k = 0; k < 12; k++) {
      const original = fs.realpathSync as (...a: unknown[]) => unknown;
      let kall = 0;
      const spion = spyOn(fs, "realpathSync").mockImplementation(((...a: unknown[]) => {
        try {
          return original(...a);
        } finally {
          if (++kall === k) f.tilSymlenke();
        }
      }) as never);
      try {
        if (k === 0) f.tilSymlenke();
        svar.push(les(f.rot, env(f.rot), { relPath: "d/x.md" }).tekst);
      } finally {
        spion.mockRestore();
        if (kall >= k) f.tilbake();
      }
    }
    expect(svar.filter((t) => t.includes(MARKØR))).toEqual([]);
    expect(svar.at(-1)).toContain("1: ekte side");
  });
});

describe("en FIFO i wikimappen", () => {
  // En åpning uten O_NONBLOCK blokkerer til noen skriver til FIFO-en, og den
  // låser hele serveren. Kjøres i en egen prosess, så en henging kan drepes.
  test("fagwiki_les på en FIFO svarer «Fant ingen side» straks og henger ikke", () => {
    const rot = path.join(tmp, "fifo");
    lagFixtur(rot, 10);
    expect(Bun.spawnSync(["mkfifo", path.join(rot, "begreper", "x.md")]).exitCode).toBe(0);
    const skript = `import { les } from ${JSON.stringify(path.join(import.meta.dir, "wiki-sok-kjerne.ts"))};
const rot = process.env.FIFO_ROT;
console.log(JSON.stringify(les(rot, { WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot }, { relPath: "begreper/x.md" })));`;
    const r = Bun.spawnSync([process.execPath, "-e", skript], { env: { ...process.env, FIFO_ROT: rot }, timeout: 5000 });
    expect(r.signalCode ?? null).toBeNull();
    expect(r.exitCode).toBe(0);
    const svar = JSON.parse(r.stdout.toString());
    expect(svar.tekst).toStartWith("Fant ingen side «begreper/x.md»");
    expect(svar.feil).toBe(true);
  }, 15_000);
});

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
    // avgrens sin sjekk av roten er første realpath-kall, på Linux det andre etter symlenkesjekken av roten.
    // Roten finnes ennå ikke; speilet legger den på plass rett etter.
    mellom("realpathSync", () => renameSync(ferdig, rot), process.platform === "linux" ? 2 : 1);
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

  test("en mappe som byttes ut før åpningen og tilbake etter: filen utenfor roten leses aldri", () => {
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
    // På Linux viser håndtaket at den åpnede filen ligger utenfor roten. Stisjekken ellers ser
    // en annen fil innenfor roten og prøver én gang til, gjennom den ekte mappen.
    if (process.platform === "linux") expect(svar).toEqual({ tekst: AVVIST_STI, feil: true });
    else expect(svar.tekst).toContain("1: ekte side");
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

  test("nøyaktig 20 000 sider: ingen merknad; 20 001: merknad", () => {
    const rot = path.join(tmp, "akkurat");
    lagFixtur(rot, 10);
    const mappe = path.join(rot, "mange");
    mkdirSync(mappe);
    // Fixturen har 10 sider og index.md.
    for (let i = 0; i < 20_000 - 11; i++) writeFileSync(path.join(mappe, `s${i}.md`), "x\n");
    const lenker = Array.from({ length: 100 }, (_, i) => `- [[mange/s${i}]]`).join("\n");
    writeFileSync(path.join(rot, "index.md"), `${fs.readFileSync(path.join(rot, "index.md"), "utf8")}${lenker}\n`);
    const svar = søk(rot, env(rot), { tekst: "finnes ikke noe sted" });
    expect(svar.tekst).toContain("Ingen treff");
    expect(svar.tekst).not.toContain("stoppet etter");
    writeFileSync(path.join(mappe, "ekstra.md"), "x\n");
    expect(søk(rot, env(rot), { tekst: "finnes ikke noe sted" }).tekst).toContain("stoppet etter 20 000 sider");
  });

  test("uten noe hoppet over sier søket ingenting om grenser", () => {
    const rot = path.join(tmp, "vanlig");
    lagFixtur(rot, 100);
    const svar = søk(rot, env(rot), { tekst: SØKEORD });
    expect(svar.tekst).not.toContain("ikke søkt i");
    expect(svar.tekst).not.toContain("stoppet etter");
  });
});
