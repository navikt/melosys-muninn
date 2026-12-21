// Innsatsfila `.efforts.json`: steg 1–7 mot fasiten (muninn har en kopi i
// src/wiki/work-map/efforts-file.cases.json; testen «innsatsfasiten er lik
// muninns kopi (MUNINN_KILDE)» sammenligner de to), og hver måte
// skriptet laster den opp, sletter den og rapporterer den på. CLI-testene
// kjører `kjør` med en falsk gcloud i minnet som skriver ned hvert kall: en
// test sier nøyaktig hvilke kommandoer en kjøring sender. Ingen test her når
// Google.
//
// Alle stier, navn og id-er er OPPDIKTET.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  byggOgSjekk,
  EXIT_AVVIST,
  EXIT_BRUK,
  EXIT_FEILET,
  EXIT_OK,
  INNSATSFIL,
  kjør,
  lesInnsatsfil,
  sjekkInnsatsfil,
  sjekkSti,
  skannInnsatsfil,
  skannTekst,
  skrivInnsatsfil,
  type GcloudSvar,
  type Innsatsfil,
} from "./publiser-felles-wiki.ts";
import * as skript from "./publiser-felles-wiki.ts";
import fasit from "./publiser-felles-wiki.innsatsfil.cases.json";

type Fasit = {
  parse: { name: string; file?: unknown; text?: string; parses: boolean; refusedAt?: string }[];
  built: { name: string; group: string; kind?: string; input: Record<string, any>; output?: unknown; copyKept?: boolean }[];
  check: { name: string; group: string; input: Record<string, any>; refusedBy: string | null }[];
};
const F = fasit as unknown as Fasit;

// Syntetisk, bygget fra kontrollsifferalgoritmen.
function lagNummer(ddmmyy: string): string {
  const mod11 = (d: number[], w: number[]) => {
    const k = 11 - (w.reduce((a, x, i) => a + x * d[i]!, 0) % 11);
    return k === 11 ? 0 : k === 10 ? null : k;
  };
  for (let ind = 500; ind < 1000; ind++) {
    const ni = ddmmyy + String(ind).padStart(3, "0");
    const d = [...ni].map(Number);
    const k1 = mod11(d, [3, 7, 6, 1, 8, 9, 4, 5, 2]);
    if (k1 === null) continue;
    const k2 = mod11([...d, k1], [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]);
    if (k2 === null) continue;
    return ni + k1 + k2;
  }
  throw new Error("fant ikke et gyldig nummer");
}
const FNR = lagNummer("150385");

const les = (v: unknown): Innsatsfil => {
  const r = lesInnsatsfil(JSON.stringify(v));
  if (!("fil" in r)) throw new Error(`leses ikke: ${JSON.stringify(r.avslag)}`);
  return r.fil;
};
const kopiFra = (inn: Record<string, any>): Innsatsfil | null => {
  if (typeof inn.bucketCopyText === "string") {
    const r = lesInnsatsfil(inn.bucketCopyText);
    return "fil" in r ? r.fil : null;
  }
  return inn.bucketCopy ? les(inn.bucketCopy) : null;
};

describe("steg 1: parse-tilfellene i fasiten", () => {
  for (const c of F.parse) {
    test(`${c.name} → ${c.parses ? "leses" : `avvises ved ${c.refusedAt}`}`, () => {
      const r = lesInnsatsfil(c.text ?? JSON.stringify(c.file));
      expect("fil" in r).toBe(c.parses);
      if (!c.parses) {
        // Hvert avvist tilfelle sier hvor det avvises, og avslaget er der.
        expect(c.refusedAt).toBeString();
        expect("avslag" in r && r.avslag.sti).toBe(c.refusedAt!);
      }
    });
  }

  test("en tidligere innsats uten lastWork leses, og en uten en dag avvises", () => {
    const base = F.parse[0]!.file as any;
    const uten = structuredClone(base);
    delete uten.earlier.entries[0].lastWork;
    expect("fil" in lesInnsatsfil(JSON.stringify(uten))).toBe(true);
    for (const dag of ["2025-02-29", "2025-13-01", "25-11-20", 20251120, null]) {
      const f = structuredClone(base);
      f.earlier.entries[0].lastWork = dag;
      expect(lesInnsatsfil(JSON.stringify(f))).toEqual({ avslag: expect.objectContaining({ sti: "earlier.entries.0.lastWork" }) });
    }
  });

  test("teksten muninn skriver, leses og skrives tilbake byte for byte", () => {
    const fil = les(F.parse[0]!.file);
    const tekst = skrivInnsatsfil(fil);
    expect(skrivInnsatsfil((lesInnsatsfil(tekst) as { fil: Innsatsfil }).fil)).toBe(tekst);
  });
});

describe("steg 2–7: de bygde filene i fasiten", () => {
  for (const c of F.built) {
    test(`${c.kind === "fjern" ? "--fjern: " : ""}${c.name}`, () => {
      const inn = c.input;
      if (Array.isArray(inn.scannerFindings)) {
        // Skanneren her finner det fasiten sier, og ingenting annet i sidesettet.
        expect((inn.pageSet as string[]).filter((n) => skannTekst(n).length > 0)).toEqual(inn.scannerFindings);
      }
      if (c.kind === "fjern") {
        if (c.copyKept) {
          // Kopien leses ikke: --fjern lar den være (CLI-testen under viser linjen).
          expect(kopiFra(inn)).toBeNull();
          return;
        }
        const r = byggOgSjekk(les(inn.bucketCopy), { modus: "fjern", slettet: inn.deleted });
        expect(r.ok).toBe(true);
        expect(r.ok && r.fil).toEqual(c.output as any);
        return;
      }
      const r = byggOgSjekk(les(inn.local), { modus: "kjøring", sidesett: inn.pageSet, kopi: kopiFra(inn), navngitt: inn.named });
      expect(r.ok).toBe(true);
      expect(r.ok && r.fil).toEqual(c.output as any);
      // Samme inndata gir samme byte.
      const igjen = byggOgSjekk(les(inn.local), { modus: "kjøring", sidesett: [...inn.pageSet].reverse(), kopi: kopiFra(inn), navngitt: inn.named });
      expect(igjen.ok && igjen.tekst).toBe(r.ok && r.tekst);
    });
  }
});

describe("steg 6: sjekk-tilfellene i fasiten", () => {
  for (const c of F.check) {
    test(`${c.name} → ${c.refusedBy ?? "godtas"}`, () => {
      const inn = c.input;
      expect(sjekkInnsatsfil(les(inn.file), { sidesett: inn.pageSet, kopi: kopiFra(inn), navngitt: inn.named })).toBe(c.refusedBy as any);
    });
  }
});

describe("fasiten delt med muninn", () => {
  // muninn har en kopi av fasiten i src/wiki/work-map/efforts-file.cases.json og
  // tester skjemaet sitt mot den. Med MUNINN_KILDE satt til en muninn-arbeidskopi
  // sjekkes det at kopien her er lik, byte for byte.
  const kilde = process.env.MUNINN_KILDE?.trim();
  test.skipIf(!kilde)("innsatsfasiten er lik muninns kopi (MUNINN_KILDE)", () => {
    const muninn = path.join(kilde!, "src", "wiki", "work-map", "efforts-file.cases.json");
    expect(existsSync(muninn)).toBe(true);
    expect(readFileSync(path.join(import.meta.dir, "publiser-felles-wiki.innsatsfil.cases.json"), "utf8")).toBe(readFileSync(muninn, "utf8"));
  });
});

describe("steg 7: skanningen av den bygde fila", () => {
  const base = () => structuredClone(F.parse[0]!.file as any);
  const alle = ["plans/alpha-b.mdx", "plans/alpha-c.mdx", "plans/alpha-d.mdx", "plans/alpha.mdx", "plans/beta.mdx", "archive/gamma-r.mdx", "archive/gamma-x.mdx", "archive/gamma.mdx"];
  test("en NAVident i et navn avviser fila, og grunnen viser ikke verdien", () => {
    const f = base();
    f.efforts[1].name = "Beta for Z123456";
    const r = byggOgSjekk(les(f), { modus: "kjøring", sidesett: alle, kopi: null, navngitt: true });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.steg).toBe(7);
    expect(!r.ok && r.grunn).toContain("NAVident i efforts[1].name");
    expect(JSON.stringify(r)).not.toContain("Z123456");
    expect(JSON.stringify(r)).not.toContain("56");
  });
  test("en e-postadresse avviser fila", () => {
    const f = base();
    f.earlier.entries[0].name = "Gamma ola@example.com";
    const r = byggOgSjekk(les(f), { modus: "kjøring", sidesett: alle, kopi: null, navngitt: true });
    expect(!r.ok && r.steg).toBe(7);
  });
});

// Fiksrunde 1 batch 1, punkt 1: en id er en slug med små bokstaver, så en
// NAVident i en id står med liten bokstav. Steg 7 avviser den i alle fire
// id-feltene, uten verdien i grunnen.
describe("steg 7: en NAVident i en id, med liten bokstav", () => {
  const base = () => structuredClone(F.parse[0]!.file as any);
  const alle = ["plans/alpha-b.mdx", "plans/alpha-c.mdx", "plans/alpha-d.mdx", "plans/alpha.mdx", "plans/beta.mdx", "archive/gamma-r.mdx", "archive/gamma-x.mdx", "archive/gamma.mdx"];
  const avvist = (f: unknown, steder: string[]) => {
    const r = byggOgSjekk(les(f), { modus: "kjøring", sidesett: alle, kopi: null, navngitt: true });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.steg).toBe(7);
    for (const s of steder) expect(!r.ok && r.grunn).toContain(`NAVident i ${s}`);
    expect(JSON.stringify(r)).not.toContain("123456");
  };
  test("en innsats sin id", () => {
    const f = base();
    f.efforts[1].id = "z123456";
    avvist(f, ["efforts[1].id"]);
  });
  test("en tidligere innsats sin id", () => {
    const f = base();
    f.earlier.entries[0].id = "team-z123456";
    f.earlier.edges = [];
    avvist(f, ["earlier.entries[0].id"]);
  });
  test("en parent", () => {
    const f = base();
    f.efforts[0].id = "z123456-notat";
    f.efforts[1].parent = "z123456-notat";
    f.earlier.entries[0].parent = "z123456-notat";
    avvist(f, ["efforts[0].id", "efforts[1].parent", "earlier.entries[0].parent"]);
  });
  test("en kantpost sin id", () => {
    const f = base();
    f.earlier.entries[0].id = "q654321";
    f.earlier.edges[0].id = "q654321";
    const r = byggOgSjekk(les(f), { modus: "kjøring", sidesett: alle, kopi: null, navngitt: true });
    expect(!r.ok && r.steg).toBe(7);
    expect(!r.ok && r.grunn).toContain("NAVident i earlier.edges[0].id");
    expect(JSON.stringify(r)).not.toContain("654321");
  });
  test("stor bokstav i en id avvises allerede i steg 1: skjemaet tillater bare små", () => {
    for (const id of ["Z123456", "zZ123456"]) {
      const f = base();
      f.efforts[1].id = id;
      expect(lesInnsatsfil(JSON.stringify(f))).toEqual({ avslag: expect.objectContaining({ sti: "efforts.1.id" }) });
    }
  });
  test("grensene: én bokstav og seks sifre, ikke inntil en annen bokstav eller et siffer", () => {
    const idHarIdent = (skript as any).idHarIdent as (s: string) => boolean;
    for (const ja of ["z123456", "team-z123456", "z123456-notat", "Z123456", "a-b-z123456-c"]) expect([ja, idHarIdent(ja)]).toEqual([ja, true]);
    for (const nei of ["melosys-8308", "a1234567", "ab123456", "z12345", "1z123456", "z123456a", "alpha"]) expect([nei, idHarIdent(nei)]).toEqual([nei, false]);
  });
  test("for navn og sider er skanneren som før: små bokstaver der er ikke en NAVident", () => {
    const f = base();
    f.efforts[1].name = "Beta z123456";
    f.efforts[1].pages[0].id = "plans/z123456.mdx";
    const r = byggOgSjekk(les(f), { modus: "kjøring", sidesett: [...alle, "plans/z123456.mdx"], kopi: null, navngitt: true });
    expect(r.ok).toBe(true);
  });
});

test("stiregelen slipper inn .efforts.json på rotnivå, ikke lenger ned", () => {
  expect(sjekkSti(INNSATSFIL)).toBeNull();
  expect(sjekkSti(`plans/${INNSATSFIL}`)).toBe("skjult fil eller mappe");
});

// ── Kjøringene, med en falsk gcloud i minnet ─────────────────────

const BØTTE = "test-botte";
const BASE = F.parse[0]!.file as any;
const SIDER = ["plans/alpha-b.mdx", "plans/alpha-c.mdx", "plans/alpha-d.mdx", "plans/alpha.mdx", "plans/beta.mdx", "archive/gamma-r.mdx", "archive/gamma-x.mdx", "archive/gamma.mdx"];
const tekst = (f: unknown) => `${JSON.stringify(f, null, 1)}\n`;
/** Rådet på hver linje etter en --fjern som ikke fikk rettet innsatsfila (klassepasset etter fiksrunde 2). */
const RÅD_FJERN =
  "Neste steg er en synk fra wiki-roten denne bøtta er publisert fra, som selv skriver om innsatsfila ble lastet opp eller hvorfor ikke: " +
  `bun scripts/publiser-felles-wiki.ts --synk --bucket ${BØTTE} -- /sti/til/wiki-roten — avviser den fila, er neste forsøk en opplasting ved navn: ` +
  `bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- /sti/til/wiki-roten ${INNSATSFIL}`;

let rot: string;
beforeEach(() => {
  rot = mkdtempSync(path.join(tmpdir(), "felles-innsatsfil-"));
});
afterEach(() => rmSync(rot, { recursive: true, force: true }));

function skriv(rel: string, innhold: string): void {
  const abs = path.join(rot, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, innhold);
}

interface Falsk {
  bøtte: Map<string, string>;
  kall: string[][];
  stdin: Map<number, string>;
  feilPå: (args: string[]) => boolean;
  svar: string | null;
  ut: string[];
  feil: string[];
  spurt: string[];
}

function falsk(objekter: Record<string, string>): Falsk {
  return { bøtte: new Map(Object.entries(objekter)), kall: [], stdin: new Map(), feilPå: () => false, svar: null, ut: [], feil: [], spurt: [] };
}

/** Kjører skriptet med `gcloud` som en funksjon: list, cat, cp og rm mot bøtta i minnet. */
function kjørMed(f: Falsk, args: string[]): number {
  return kjør(["--bucket", BØTTE, ...args], {
    env: {},
    vars: {},
    gcloud: (a: string[], stdin?: Uint8Array): GcloudSvar => {
      f.kall.push(a);
      if (stdin) f.stdin.set(f.kall.length - 1, new TextDecoder().decode(stdin));
      if (f.feilPå(a)) return { exitCode: 1, stdout: "", stderr: "ERROR: falsk feil" };
      const url = a.find((x) => x.startsWith("gs://")) ?? "";
      const navn = url.slice(`gs://${BØTTE}/`.length);
      if (a[1] === "objects" && a[2] === "list") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte.keys()].map((name) => ({ name }))), stderr: "" };
      if (a[1] === "cat") return f.bøtte.has(navn) ? { exitCode: 0, stdout: f.bøtte.get(navn)!, stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
      if (a[1] === "cp") {
        f.bøtte.set(navn, new TextDecoder().decode(stdin));
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (a[1] === "rm") {
        if (!f.bøtte.delete(navn)) return { exitCode: 1, stdout: "", stderr: `The following URLs matched no objects or files:\n${url}` };
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      return { exitCode: 2, stdout: "", stderr: "ukjent kall" };
    },
    spør: (s) => {
      f.spurt.push(s);
      return f.svar;
    },
    ut: (l) => f.ut.push(l),
    feil: (l) => f.feil.push(l),
  });
}
const verb = (f: Falsk) => f.kall.map((a) => (a[1] === "objects" ? "list" : a[1]!));
const alt = (f: Falsk) => [...f.ut, ...f.feil].join("\n");
const sidesInnhold = Object.fromEntries(SIDER.map((s) => [s, `# ${s}\n`]));

/** En wiki med alle sidene og den lokale innsatsfila (eller ingen). */
function wiki(lokal: unknown | null = BASE): void {
  for (const s of SIDER) skriv(s, `# ${s}\n`);
  if (lokal !== null) skriv(INNSATSFIL, typeof lokal === "string" ? lokal : tekst(lokal));
}
const medNy = () => {
  const f = structuredClone(BASE);
  f.efforts.push({ id: "epsilon", name: "Epsilon work", state: "active", pages: [{ id: "plans/epsilon.mdx", role: "plan" }] });
  return f;
};

describe("navngitt: <wiki-rot> .efforts.json", () => {
  test("tørrkjøringen sender bare list og cat, lister hver innsats med merke og tallene", () => {
    wiki(medNy());
    skriv("plans/epsilon.mdx", "# E\n");
    const kopi = structuredClone(BASE);
    kopi.efforts[1].name = "Beta, old name";
    const f = falsk({ ...sidesInnhold, "plans/epsilon.mdx": "x", [INNSATSFIL]: tekst(kopi) });
    expect(kjørMed(f, ["--dry-run", rot, INNSATSFIL])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cat"]);
    const ut = alt(f);
    expect(ut).toContain("INNSATS   epsilon  «Epsilon work»  [ny]");
    expect(ut).toContain("INNSATS   beta  «Beta work»  [nytt navn; i bøtta: «Beta, old name»]");
    expect(ut).toContain("INNSATS   alpha  «Alpha work»\n");
    expect(ut).toContain("TIDLIGERE gamma  «Gamma work»");
    expect(ut).toContain("3 innsats(er) og 1 tidligere innsats(er); 2 er ny(e) eller har nytt navn i forhold til bøtta.");
    expect(ut).toContain("Steg 2 tok ut 0 side(r) som ikke er publisert og 0 med funn i objektnavnet. Sjekken (steg 6) og skanningen (steg 7) gikk gjennom.");
    expect(ut).toContain("Tørrkjøring — ingenting er lastet opp.");
    expect(f.spurt).toEqual([]);
  });

  test("en bøtte uten kopi: hver innsats er ny, og en side som ikke er publisert, tas ut og telles", () => {
    wiki();
    const f = falsk(Object.fromEntries(SIDER.filter((s) => s !== "plans/alpha-c.mdx").map((s) => [s, "x"])));
    expect(kjørMed(f, ["--dry-run", rot, `./${INNSATSFIL}`])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list"]);
    expect(alt(f)).toContain("2 innsats(er) og 1 tidligere innsats(er); 3 er ny(e) eller har nytt navn i forhold til bøtta (bøtta har ingen innsatsfil ennå).");
    expect(alt(f)).toContain("Steg 2 tok ut 1 side(r) som ikke er publisert");
  });

  test("den virkelige kjøringen spør; nei gir ingen opplasting og exit 1, som en avslått --fjern", () => {
    wiki();
    const f = falsk(sidesInnhold);
    f.svar = "n";
    expect(kjørMed(f, [rot, INNSATSFIL])).toBe(EXIT_AVVIST);
    expect(f.spurt).toEqual([`Laste opp ${INNSATSFIL} til gs://${BØTTE}? [j/N]`]);
    expect(verb(f)).toEqual(["list"]);
    expect(alt(f)).toContain("Ikke bekreftet — ingenting er lastet opp.");
    const ingen = falsk(sidesInnhold);
    expect(kjørMed(ingen, [rot, INNSATSFIL])).toBe(EXIT_AVVIST);
    expect(verb(ingen)).toEqual(["list"]);
  });

  test("ja laster opp de bygde byteene; --ja svarer uten å spørre", () => {
    wiki();
    const f = falsk(sidesInnhold);
    f.svar = "j";
    expect(kjørMed(f, [rot, INNSATSFIL])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cp"]);
    expect(f.kall[1]).toEqual(["storage", "cp", "--content-type=application/json; charset=utf-8", "-", `gs://${BØTTE}/${INNSATSFIL}`]);
    expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    const g = falsk(sidesInnhold);
    expect(kjørMed(g, ["--ja", rot, INNSATSFIL])).toBe(EXIT_OK);
    expect(g.spurt).toEqual([]);
    expect(verb(g)).toEqual(["list", "cp"]);
  });

  test("lik kopien: ingenting å laste opp, og ingen spørsmål", () => {
    wiki();
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(f, [rot, INNSATSFIL])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cat"]);
    expect(f.spurt).toEqual([]);
  });

  test("navngitt sammen med en side er feil bruk, og ingenting sendes", () => {
    wiki();
    const f = falsk(sidesInnhold);
    expect(kjørMed(f, [rot, INNSATSFIL, "plans/beta.mdx"])).toBe(EXIT_BRUK);
    expect(f.feil[0]).toBe(`Feil: ${INNSATSFIL} navngis alene, uten sider i samme kommando`);
    expect(f.kall).toEqual([]);
  });

  test("--ja på en vanlig sidekjøring er feil bruk", () => {
    wiki();
    const f = falsk(sidesInnhold);
    expect(kjørMed(f, ["--ja", rot, "plans/beta.mdx"])).toBe(EXIT_BRUK);
    expect(f.kall).toEqual([]);
  });

  test("en bøtte med områdekart får ingen innsatsfil", () => {
    wiki();
    const f = falsk({ ...sidesInnhold, ".work-map.json": "{}" });
    expect(kjørMed(f, ["--ja", rot, INNSATSFIL])).toBe(EXIT_AVVIST);
    expect(verb(f)).toEqual(["list"]);
    expect(alt(f)).toContain("bøtta har et områdekart (.work-map.json)");
  });

  test("steg 1 og steg 7 avviser med exit 1 og en grunn uten verdier fra fila", () => {
    const ukjent = structuredClone(BASE);
    ukjent.efforts[0].pages[0]["Z123456"] = "x";
    wiki(ukjent);
    const f = falsk(sidesInnhold);
    expect(kjørMed(f, ["--ja", rot, INNSATSFIL])).toBe(EXIT_AVVIST);
    expect(alt(f)).toContain("avslag: steg 1: efforts.0.pages.0 har en ukjent nøkkel");
    expect(alt(f)).not.toContain("Z123456");
    expect(f.kall).toEqual([]);

    const ident = structuredClone(BASE);
    ident.efforts[0].name = "Alpha Z654321";
    wiki(ident);
    const g = falsk(sidesInnhold);
    expect(kjørMed(g, ["--ja", rot, INNSATSFIL])).toBe(EXIT_AVVIST);
    expect(alt(g)).toContain("avslag: steg 7: skanneren fant NAVident i efforts[0].name");
    expect(alt(g)).not.toContain("654321");
    expect(verb(g)).toEqual(["list"]);
  });

  test("uten lokal fil: avvist", () => {
    wiki(null);
    const f = falsk(sidesInnhold);
    expect(kjørMed(f, ["--dry-run", rot, INNSATSFIL])).toBe(EXIT_AVVIST);
    expect(alt(f)).toContain("avslag: filen finnes ikke");
  });
});

describe("innsatsfila følger en sidekjøring", () => {
  test("tørrkjøringen kontakter ikke bøtta, og sier én linje når wiki-roten har fila", () => {
    wiki();
    const f = falsk(sidesInnhold);
    expect(kjørMed(f, ["--dry-run", rot, "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(f.kall).toEqual([]);
    expect(f.ut.filter((l) => l.includes("Innsatsfila"))).toEqual([`\nInnsatsfila: wiki-roten har ${INNSATSFIL}; den følger med ved den virkelige kjøringen hvis bøtta har en.`]);
    rmSync(path.join(rot, INNSATSFIL));
    const g = falsk(sidesInnhold);
    kjørMed(g, ["--dry-run", rot, "plans/beta.mdx"]);
    expect(alt(g)).not.toContain("Innsatsfila");
  });

  test("lastes opp sist, for sidesettet etter kjøringen, bare når byteene er ulik bøtta", () => {
    // epsilon er ny i bøtta denne kjøringen; kopien kjenner innsatsen fra før.
    const lokal = medNy();
    wiki(lokal);
    skriv("plans/epsilon.mdx", "# E\n");
    const kopi = structuredClone(lokal);
    kopi.efforts = kopi.efforts.filter((e: any) => e.id !== "epsilon");
    kopi.efforts.push({ id: "epsilon", name: "Epsilon work", state: "active", pages: [{ id: "plans/alpha.mdx", role: "plan" }] });
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(kopi) });
    expect(kjørMed(f, [rot, "plans/epsilon.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cp", "cat", "cp"]);
    expect(f.kall[1]!.at(-1)).toBe(`gs://${BØTTE}/plans/epsilon.mdx`);
    expect(f.kall[3]!.at(-1)).toBe(`gs://${BØTTE}/${INNSATSFIL}`);
    expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(lokal));
    expect(alt(f)).toContain(`Innsatsfila: lastet opp gs://${BØTTE}/${INNSATSFIL}`);
    // Neste kjøring: lik bøtta, ingen opplasting av fila.
    const g = falsk(Object.fromEntries(f.bøtte));
    expect(kjørMed(g, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(verb(g)).toEqual(["list", "cp", "cat"]);
    expect(alt(g)).toContain("Innsatsfila: lik bøtta, lastes ikke opp.");
  });

  test("et nytt navn holdes tilbake, og kjøringen sier hvor mange navn som venter og kommandoen", () => {
    wiki(medNy());
    skriv("plans/epsilon.mdx", "# E\n");
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(f, [rot, "plans/epsilon.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cp", "cat"]);
    expect(alt(f)).toContain("Innsatsfila: lik bøtta, lastes ikke opp.");
    expect(alt(f)).toContain(`Innsatsfila: 1 navn venter på en opplasting ved navn: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`);
  });

  test("en opplasting som feiler: én linje, og exit-koden er sidenes", () => {
    const lokal = structuredClone(BASE);
    lokal.efforts[0].state = "cooling";
    wiki(lokal);
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    f.feilPå = (a) => a[1] === "cp" && a.at(-1) === `gs://${BØTTE}/${INNSATSFIL}`;
    expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(f.feil.filter((l) => l.startsWith("Innsatsfila:"))).toEqual(["Innsatsfila: opplastingen feilet (exit 1): ERROR: falsk feil — --status viser om den er endret."]);
    // --status viser at den er endret.
    const s = falsk(Object.fromEntries(f.bøtte));
    expect(kjørMed(s, ["--status", "--json", rot])).toBe(EXIT_OK);
    expect(JSON.parse(s.ut.join("\n")).innsatsfil).toEqual({ tilstand: "endret", ventendeNavn: 0, grunn: null });
  });

  test("D40: ingen lokal fil — ingenting bygges; bøtta har fila: én linje", () => {
    wiki(null);
    const f = falsk(sidesInnhold);
    expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cp"]);
    expect(alt(f)).not.toContain("Innsatsfila");
    const g = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(g, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(verb(g)).toEqual(["list", "cp"]);
    expect(g.ut.filter((l) => l.includes("Innsatsfila"))).toEqual([`\nInnsatsfila: bøtta har ${INNSATSFIL}, men wiki-roten har ingen, så ingen innsatsfil er lastet opp.`]);
  });

  test("D40: en bøtte med områdekart får ingen innsatsfil, med én linje", () => {
    wiki();
    const f = falsk({ ...sidesInnhold, ".work-map.json": "{}" });
    expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cp"]);
    expect(f.ut.filter((l) => l.includes("Innsatsfila"))).toEqual([
      `\nInnsatsfila: bøtta har et områdekart (.work-map.json), og poden leser enten det eller innsatsfila, så ${INNSATSFIL} lastes ikke opp.`,
    ]);
  });

  test("en bøtte uten fila: den følger ikke med, og kjøringen viser den navngitte kommandoen", () => {
    wiki();
    const f = falsk(sidesInnhold);
    expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cp"]);
    expect(alt(f)).toContain(`Første opplasting skjer ved navn: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`);
  });

  test("D40: en lokal fil som avvises i steg 1 eller 7: sidene går, exit-koden er uendret, og grunnen har ingen verdi", () => {
    for (const [lokal, steg] of [
      ['{"version": 2}', "steg 1: version er ikke 1"],
      // Steg 3 gir hvert navn kopiens navn, så et funn i en kjøring som ikke navngir fila, sitter i en verdi kopien ikke bestemmer.
      [tekst({ ...BASE, runAtMs: Number(FNR) }), "steg 7: skanneren fant fødselsnummer i runAtMs"],
    ] as const) {
      wiki(lokal);
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
      expect(alt(f)).toContain(`Innsatsfila: avvist — ${steg}`);
      expect(alt(f)).not.toContain(FNR.slice(-4));
      const s = falsk(Object.fromEntries(f.bøtte));
      kjørMed(s, ["--status", "--json", rot]);
      expect(JSON.parse(s.ut.join("\n")).innsatsfil.tilstand).toBe("avvist");
    }
  });

  test("D40: en kopi i bøtta som ikke leses: ingen opplasting, én linje", () => {
    wiki();
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: "{ ikke json" });
    expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cp", "cat"]);
    expect(f.ut.filter((l) => l.includes("Innsatsfila"))).toEqual([
      `\nInnsatsfila: kopien i bøtta kan ikke leses som versjon 1, så ingen innsatsfil er lastet opp. Neste forsøk er en opplasting ved navn: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`,
    ]);
  });

  test("et områdekart lastes ikke opp til en bøtte som har innsatsfila", () => {
    wiki(null);
    skriv(".work-map.json", "{}");
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(f, [rot, ".work-map.json"])).toBe(EXIT_AVVIST);
    expect(verb(f)).not.toContain("cp");
  });
});

describe("--synk og --status", () => {
  test("--synk med bare innsatsfila endret laster opp den alene", () => {
    const lokal = structuredClone(BASE);
    lokal.efforts[0].state = "cooling";
    wiki(lokal);
    // Sidene er like bøtta: listen bærer MD5 av innholdet.
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    const r = statusMed(f, ["--synk", rot]);
    expect(r).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["list", "cat", "cp"]);
    expect(f.kall.at(-1)!.at(-1)).toBe(`gs://${BØTTE}/${INNSATSFIL}`);
    expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(lokal));
    expect(alt(f)).not.toContain("Ingenting å synke");
    expect(alt(f)).toContain(`INNSATSFIL     ${INNSATSFIL}: endret`);
  });

  /** --status/--synk mot en bøtte der sidene er like bøtta (MD5 i listen). */
  function statusMed(f: Falsk, args: string[], catFeil = false): number {
    const md5 = (s: string) => new Bun.CryptoHasher("md5").update(s).digest("base64");
    return kjør(["--bucket", BØTTE, ...args], {
      env: {},
      vars: {},
      gcloud: (a, stdin) => {
        f.kall.push(a);
        if (a[1] === "objects") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte].map(([name, v]) => ({ name, md5_hash: md5(v) }))), stderr: "" };
        if (a[1] === "cat") return catFeil ? { exitCode: 1, stdout: "", stderr: "ERROR: nekter" } : { exitCode: 0, stdout: f.bøtte.get(INNSATSFIL)!, stderr: "" };
        if (a[1] === "cp") f.bøtte.set(a.at(-1)!.slice(`gs://${BØTTE}/`.length), new TextDecoder().decode(stdin));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      spør: () => null,
      ut: (l) => f.ut.push(l),
      feil: (l) => f.feil.push(l),
    });
  }

  test("--synk --dry-run lister fila som en endret side, med navnene som venter, og laster ingenting opp", () => {
    const lokal = medNy();
    lokal.efforts[0].state = "cooling";
    wiki(lokal);
    skriv("plans/epsilon.mdx", "# E\n");
    const f = falsk({ ...sidesInnhold, "plans/epsilon.mdx": "# E\n", [INNSATSFIL]: tekst(BASE) });
    expect(statusMed(f, ["--synk", "--dry-run", rot])).toBe(EXIT_OK);
    expect(verb(f)).not.toContain("cp");
    expect(alt(f)).toContain(`vil laste opp gs://${BØTTE}/${INNSATSFIL} (innsatsfila)`);
    expect(alt(f)).toContain(`Innsatsfila: 1 navn venter på en opplasting ved navn: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`);
  });

  test("--status --json: egen nøkkel, aldri en rad i sider; hver tilstand", () => {
    const status = (f: Falsk, catFeil = false) => {
      expect(statusMed(f, ["--status", "--json", rot], catFeil)).toBe(EXIT_OK);
      const d = JSON.parse(f.ut.join("\n"));
      expect(d.sider.map((s: any) => s.relPath)).not.toContain(INNSATSFIL);
      return d.innsatsfil;
    };
    wiki();
    expect(status(falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }))).toEqual({ tilstand: "uendret", ventendeNavn: 0, grunn: null });
    expect(status(falsk(sidesInnhold))).toBeNull();
    expect(status(falsk({ ...sidesInnhold, [INNSATSFIL]: "{}" }))).toEqual({ tilstand: "ikke-lest", ventendeNavn: 0, grunn: "kopien i bøtta kan ikke leses som versjon 1" });
    expect(status(falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }), true)).toEqual({
      tilstand: "ikke-lest",
      ventendeNavn: 0,
      grunn: "kopien i bøtta kunne ikke hentes (gcloud storage cat feilet (exit 1): ERROR: nekter)",
    });
    wiki(medNy());
    skriv("plans/epsilon.mdx", "# E\n");
    const kopi = structuredClone(BASE);
    kopi.efforts[0].state = "cooling";
    expect(status(falsk({ ...sidesInnhold, "plans/epsilon.mdx": "# E\n", [INNSATSFIL]: tekst(kopi) }))).toEqual({ tilstand: "endret", ventendeNavn: 1, grunn: null });
    rmSync(path.join(rot, INNSATSFIL));
    expect(status(falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }))).toEqual({ tilstand: "mangler-lokalt", ventendeNavn: 0, grunn: null });
  });

  test("--status i tekst: én rad for fila og kommandoen som sender navnene", () => {
    wiki(medNy());
    skriv("plans/epsilon.mdx", "# E\n");
    const f = falsk({ ...sidesInnhold, "plans/epsilon.mdx": "# E\n", [INNSATSFIL]: tekst(BASE) });
    expect(statusMed(f, ["--status", rot])).toBe(EXIT_OK);
    expect(f.ut.filter((l) => l.includes("INNSATSFIL"))).toEqual([`\nINNSATSFIL     ${INNSATSFIL}: uendret, 1 navn venter på en opplasting ved navn`]);
    expect(alt(f)).toContain(`Send navnene som venter, med: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`);
  });
});

describe("--fjern", () => {
  const FJERN_FEIL = "Feil: sletting av ";
  const oppsummering = (f: Falsk) => f.ut.filter((l) => /^\s*Oppsummering:/.test(l));

  test("tørrkjøringen kontakter ikke bøtta og sier ingenting om fila", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(f, ["--fjern", "--dry-run", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
    expect(f.kall).toEqual([]);
    expect(alt(f)).not.toContain("Innsatsfila");
  });

  test("en slettet side tas ut av kopien, som lastes opp på en egen linje etter oppsummeringen", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["rm", "list", "cat", "cp"]);
    const fasitFjern = F.built.find((c) => c.name.startsWith("--fjern of one page"))!;
    expect(JSON.parse(f.bøtte.get(INNSATSFIL)!)).toEqual(fasitFjern.output);
    expect(oppsummering(f)).toEqual(["\nOppsummering: 1 slettet, 0 feilet. Poden fjerner sidene ved neste poll (~2 min)."]);
    expect(f.ut.at(-1)).toBe(`Innsatsfila: gs://${BØTTE}/${INNSATSFIL} er lastet opp uten de slettede sidene.`);
  });

  test("bare tidligere innsatser igjen: fila lastes opp med dem", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(f, ["--fjern", "--ja", ...SIDER.slice(0, 5)])).toBe(EXIT_OK);
    const fil = JSON.parse(f.bøtte.get(INNSATSFIL)!);
    expect(fil.efforts).toEqual([]);
    expect(fil.earlier.entries.map((e: any) => e.id)).toEqual(["gamma"]);
  });

  test("hver side slettet: fila slettes, på en linje som ikke starter som en slettefeil", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(f, ["--fjern", "--ja", ...SIDER])).toBe(EXIT_OK);
    expect(f.bøtte.has(INNSATSFIL)).toBe(false);
    expect(f.kall.at(-1)).toEqual(["storage", "rm", `gs://${BØTTE}/${INNSATSFIL}`]);
    expect(f.ut.at(-1)).toBe(`Innsatsfila: ingen innsats er igjen, så gs://${BØTTE}/${INNSATSFIL} er slettet.`);
  });

  test("en sti i NFD tar ut siden kopien skriver i NFC", () => {
    const blå = "plans/blåbær.mdx".normalize("NFC");
    const kopi = structuredClone(BASE);
    kopi.efforts[1].pages.push({ id: blå, role: "report", derivedFrom: "plans/beta.mdx" });
    const f = falsk({ ...sidesInnhold, [blå]: "x", [INNSATSFIL]: tekst(kopi) });
    f.feilPå = () => false;
    // Bøtta i minnet har navnet i NFC; rm sendes som skrevet, så den falske sletter NFC-navnet her.
    const nfd = blå.normalize("NFD");
    f.bøtte.set(nfd, "x");
    expect(kjørMed(f, ["--fjern", "--ja", nfd])).toBe(EXIT_OK);
    expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
  });

  test("en bøtte uten kopi gir ingen linje: utdataene er de samme som før fila fantes", () => {
    const f = falsk(sidesInnhold);
    expect(kjørMed(f, ["--fjern", "--ja", "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["rm", "list"]);
    expect(alt(f)).not.toContain("Innsatsfila");
    expect(f.feil).toEqual([]);
  });

  test("en kopi som ikke leses, er latt være, med én linje", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: "{ ikke json" });
    expect(kjørMed(f, ["--fjern", "--ja", "plans/beta.mdx"])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["rm", "list", "cat"]);
    expect(f.bøtte.get(INNSATSFIL)).toBe("{ ikke json");
    expect(f.ut.at(-1)).toBe("Innsatsfila: kopien i bøtta kan ikke leses som versjon 1 og er latt være som den er.");
  });

  test("en opplasting som feiler, endrer ingen exit-kode, og linjen starter aldri «Feil: sletting av »", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    f.feilPå = (a) => a[1] === "cp";
    expect(kjørMed(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
    expect(f.feil).toEqual([`Innsatsfila: opplastingen feilet (exit 1): ERROR: falsk feil, så fila i bøtta kan fortsatt nevne de slettede sidene. ${RÅD_FJERN}`]);
    expect(f.feil.some((l) => l.startsWith(FJERN_FEIL))).toBe(false);
  });

  test("en kopi som ikke kan hentes: én linje, ingen exit-kode endres", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    f.feilPå = (a) => a[1] === "cat";
    expect(kjørMed(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
    expect(f.feil).toEqual([`Innsatsfila: kopien kunne ikke hentes (gcloud storage cat feilet (exit 1): ERROR: falsk feil), så det er ikke sjekket om den fortsatt nevner de slettede sidene. ${RÅD_FJERN}`]);
  });

  test("en side som ikke kunne slettes, er ikke tatt ut av fila; exit-koden er slettingens", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    f.feilPå = (a) => a[1] === "rm" && a.at(-1) === `gs://${BØTTE}/plans/alpha-d.mdx`;
    expect(kjørMed(f, ["--fjern", "--ja", "plans/alpha-c.mdx", "plans/alpha-d.mdx"])).toBe(3);
    const fil = JSON.parse(f.bøtte.get(INNSATSFIL)!);
    expect(fil.efforts[0].pages.map((p: any) => p.id)).toEqual(["plans/alpha-b.mdx", "plans/alpha-d.mdx", "plans/alpha.mdx"]);
    expect(f.feil.filter((l) => l.startsWith(FJERN_FEIL))).toHaveLength(1);
  });

  test("fila selv navngitt slettes som et hvilket som helst objekt, uten et eget steg", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørMed(f, ["--fjern", "--ja", INNSATSFIL])).toBe(EXIT_OK);
    expect(verb(f)).toEqual(["rm"]);
    expect(f.bøtte.has(INNSATSFIL)).toBe(false);
  });
});

// ── Fiksrunde 1 batch 1 ──────────────────────────────────────────

describe("fiksrunde 1 batch 1", () => {
  /** Som `statusMed`: listen bærer MD5 av innholdet, så like sider er uendret. Cat og cp går mot bøtta i minnet. */
  function medMd5(f: Falsk, args: string[]): number {
    const md5 = (s: string) => new Bun.CryptoHasher("md5").update(s).digest("base64");
    return kjør(["--bucket", BØTTE, ...args], {
      env: {},
      vars: {},
      gcloud: (a, stdin) => {
        f.kall.push(a);
        if (stdin) f.stdin.set(f.kall.length - 1, new TextDecoder().decode(stdin));
        const navn = (a.find((x) => x.startsWith("gs://")) ?? "").slice(`gs://${BØTTE}/`.length);
        if (a[1] === "objects") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte].map(([name, v]) => ({ name, md5_hash: md5(v) }))), stderr: "" };
        if (a[1] === "cat") return f.bøtte.has(navn) ? { exitCode: 0, stdout: f.bøtte.get(navn)!, stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
        if (a[1] === "cp") f.bøtte.set(navn, new TextDecoder().decode(stdin));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      spør: () => null,
      ut: (l) => f.ut.push(l),
      feil: (l) => f.feil.push(l),
    });
  }
  const mål = (f: Falsk) => f.kall.filter((a) => a[1] === "cp").map((a) => a.at(-1));

  describe("punkt 1: en NAVident i en id stopper fila i hver kjøring", () => {
    const medId = () => {
      const f = structuredClone(BASE);
      f.efforts[1].id = "z123456";
      return f;
    };

    test("navngitt tørrkjøring og --ja: exit 1, ingenting lastet opp, ingen liste, ingen linje med verdien", () => {
      for (const flagg of ["--dry-run", "--ja"]) {
        wiki(medId());
        const f = falsk(sidesInnhold);
        expect(kjørMed(f, [flagg, rot, INNSATSFIL])).toBe(EXIT_AVVIST);
        expect(verb(f)).toEqual(["list"]);
        expect(f.bøtte.has(INNSATSFIL)).toBe(false);
        expect(alt(f)).toContain("avslag: steg 7: skanneren fant NAVident i efforts[1].id");
        expect(alt(f)).toContain(`${INNSATSFIL} er avvist — ingenting er lastet opp.`);
        expect(alt(f)).not.toContain("INNSATS ");
        expect(alt(f)).not.toContain("Sjekken (steg 6) og skanningen (steg 7) gikk gjennom");
        for (const l of [...f.ut, ...f.feil]) expect(l).not.toContain("123456");
      }
    });

    test("en sidekjøring der fila bare følger: sidene går, fila ikke, én linje, exit uendret; --status sier avvist", () => {
      // Kopien kjenner id-en, ellers holder steg 3 innsatsen tilbake før steg 7.
      const kopi = medId();
      kopi.efforts[0].state = "cooling";
      wiki(medId());
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(kopi) });
      expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(verb(f)).toEqual(["list", "cp", "cat"]);
      expect(mål(f)).toEqual([`gs://${BØTTE}/plans/beta.mdx`]);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(kopi));
      expect(f.ut.filter((l) => l.includes("Innsatsfila"))).toEqual([
        "\nInnsatsfila: avvist — steg 7: skanneren fant NAVident i efforts[1].id — et funn avviser alltid innsatsfila, også med --tillat-ident. Sidene er ikke berørt.",
      ]);
      for (const l of [...f.ut, ...f.feil]) expect(l).not.toContain("123456");
      const s = falsk(Object.fromEntries(f.bøtte));
      expect(medMd5(s, ["--status", "--json", rot])).toBe(EXIT_OK);
      expect(JSON.parse(s.ut.join("\n")).innsatsfil).toEqual({
        tilstand: "avvist",
        ventendeNavn: 0,
        grunn: "steg 7: skanneren fant NAVident i efforts[1].id — et funn avviser alltid innsatsfila, også med --tillat-ident",
      });
    });
  });

  describe("punkt 2: --status bygger fila for sidesettet en virkelig --synk etterlater", () => {
    const DIAGRAMSIDE = '# Flyt\n<Diagram src="flyt.workflow.json" />\n';
    const JSON_ = '{"nodes":[]}\n';
    const HTML = "<!doctype html><svg></svg>\n";
    /** Wikien med en diagramside; `html` er med i den lokale innsatsfila. Bøtta mangler HTML-fila. */
    function oppsett(kopiHarHtml: boolean) {
      const lokal = structuredClone(BASE);
      lokal.efforts[0].pages.push({ id: "plans/f.mdx", role: "reference" }, { id: "plans/flyt.html", role: "reference" });
      lokal.efforts[0].pages.sort((a: any, b: any) => (a.id < b.id ? -1 : 1));
      wiki(lokal);
      skriv("plans/f.mdx", DIAGRAMSIDE);
      skriv("plans/flyt.workflow.json", JSON_);
      skriv("plans/flyt.html", HTML);
      const kopi = structuredClone(lokal);
      if (!kopiHarHtml) kopi.efforts[0].pages = kopi.efforts[0].pages.filter((p: any) => p.id !== "plans/flyt.html");
      const f = falsk({ ...sidesInnhold, "plans/f.mdx": DIAGRAMSIDE, "plans/flyt.workflow.json": JSON_, [INNSATSFIL]: tekst(kopi) });
      return { lokal, kopi, f };
    }
    const status = (f: Falsk) => {
      expect(medMd5(f, ["--status", "--json", rot])).toBe(EXIT_OK);
      return JSON.parse(f.ut.join("\n")).innsatsfil;
    };

    test("en HTML-fil synken laster opp, og som er en innsatsside: --status sier endret, tørrkjøringen lister fila, og synken laster opp de samme byteene sist", () => {
      const { lokal, f } = oppsett(false);
      const start = Object.fromEntries(f.bøtte);
      expect(status(f)).toEqual({ tilstand: "endret", ventendeNavn: 0, grunn: null });

      const tørr = falsk(start);
      expect(medMd5(tørr, ["--synk", "--dry-run", rot])).toBe(EXIT_OK);
      expect(mål(tørr)).toEqual([]);
      expect(alt(tørr)).toContain(`vil laste opp gs://${BØTTE}/plans/flyt.html`);
      expect(alt(tørr)).toContain(`vil laste opp gs://${BØTTE}/${INNSATSFIL} (innsatsfila)`);
      expect(alt(tørr)).not.toContain("Innsatsfila: lik bøtta");

      const synk = falsk(start);
      expect(medMd5(synk, ["--synk", rot])).toBe(EXIT_OK);
      expect(mål(synk)).toEqual([`gs://${BØTTE}/plans/f.mdx`, `gs://${BØTTE}/plans/flyt.html`, `gs://${BØTTE}/${INNSATSFIL}`]);
      expect(synk.kall.at(-1)!.at(-1)).toBe(`gs://${BØTTE}/${INNSATSFIL}`);
      expect(synk.bøtte.get(INNSATSFIL)).toBe(tekst(lokal));
      // Statusen etter synken: uendret, så statusen før bygde de samme byteene som ble lastet opp.
      const etter = falsk(Object.fromEntries(synk.bøtte));
      expect(status(etter)).toEqual({ tilstand: "uendret", ventendeNavn: 0, grunn: null });
    });

    test("motsatt vei: kopien har allerede HTML-fila, så synken laster opp like byte — --status sier ikke endret", () => {
      const { kopi, f } = oppsett(true);
      const start = Object.fromEntries(f.bøtte);
      expect(status(f)).toEqual({ tilstand: "uendret", ventendeNavn: 0, grunn: null });
      const synk = falsk(start);
      expect(medMd5(synk, ["--synk", rot])).toBe(EXIT_OK);
      expect(mål(synk)).toEqual([`gs://${BØTTE}/plans/f.mdx`, `gs://${BØTTE}/plans/flyt.html`]);
      expect(synk.bøtte.get(INNSATSFIL)).toBe(tekst(kopi));
      expect(alt(synk)).toContain("Innsatsfila: lik bøtta, lastes ikke opp.");
      const tørr = falsk(start);
      expect(medMd5(tørr, ["--synk", "--dry-run", rot])).toBe(EXIT_OK);
      expect(alt(tørr)).not.toContain(`vil laste opp gs://${BØTTE}/${INNSATSFIL}`);
    });
  });

  describe("punkt 3: en --synk der bare navn venter, skriver kommandoen som sender dem", () => {
    const KOMMANDO = () => `Innsatsfila: 1 navn venter på en opplasting ved navn: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`;
    test("et nytt navn på en innsats", () => {
      const lokal = structuredClone(BASE);
      lokal.efforts[1].name = "Beta, new name";
      wiki(lokal);
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      expect(medMd5(f, ["--synk", rot])).toBe(EXIT_OK);
      expect(verb(f)).toEqual(["list", "cat"]);
      expect(f.ut).toContain("\nIngenting å synke: ingen fulgt side er endret.");
      expect(f.ut).toContain(KOMMANDO());
      expect(f.ut.at(-1)).toBe("\nOppsummering: 0 lastet opp, 0 avvist, 0 feilet, 0 mangler lokalt.");
    });
    test("en ny innsats holdt tilbake, også i tørrkjøringen", () => {
      wiki(medNy());
      skriv("plans/epsilon.mdx", "# E\n");
      for (const flagg of [[], ["--dry-run"]]) {
        const f = falsk({ ...sidesInnhold, "plans/epsilon.mdx": "# E\n", [INNSATSFIL]: tekst(BASE) });
        expect(medMd5(f, ["--synk", ...flagg, rot])).toBe(EXIT_OK);
        expect(verb(f)).toEqual(["list", "cat"]);
        expect(f.ut).toContain("\nIngenting å synke: ingen fulgt side er endret.");
        expect(f.ut).toContain(KOMMANDO());
      }
    });
  });
});

// ── Fiksrunde 1 batch 2 ──────────────────────────────────────────

describe("fiksrunde 1 batch 2: linjene etter --fjern", () => {
  const OPPSUMMERING = "\nOppsummering: 1 slettet, 0 feilet. Poden fjerner sidene ved neste poll (~2 min).";
  const NAVNGITT = `bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- /sti/til/wiki-roten ${INNSATSFIL}`;
  const LISTE = (navn = "**") => ["storage", "objects", "list", `gs://${BØTTE}/${navn}`, "--format=json(name,noncurrent_time)"];
  const RM = (navn: string) => ["storage", "rm", `gs://${BØTTE}/${navn}`];
  const CAT = ["storage", "cat", `gs://${BØTTE}/${INNSATSFIL}`];
  const CP = ["storage", "cp", "--content-type=application/json; charset=utf-8", "-", `gs://${BØTTE}/${INNSATSFIL}`];
  /** Linjene en --fjern av plans/beta.mdx skriver før innsatsfila, slik de var før fila fantes. */
  const FØR = [
    `vil slette gs://${BØTTE}/plans/beta.mdx`,
    "(datafilene en side viser, slettes ikke med siden — oppgi dem også, og HTML-fila til hvert diagram, ellers blir de liggende i bøtta)",
    `sletter gs://${BØTTE}/plans/beta.mdx`,
    `slettet gs://${BØTTE}/plans/beta.mdx`,
    OPPSUMMERING,
  ];
  const medId = () => {
    const f = structuredClone(BASE);
    f.efforts[1].id = "z123456";
    return f;
  };

  describe("punkt 1: en liste som feiler, sier bare det kjøringen vet", () => {
    const LINJE =
      `Innsatsfila: bøtta kunne ikke listes (gcloud storage objects list feilet (exit 1): ERROR: falsk feil), ` +
      `så det er ikke sjekket om en ${INNSATSFIL} der fortsatt nevner de slettede sidene. Har bøtta en: ${RÅD_FJERN}`;
    for (const harFil of [false, true]) {
      test(`en bøtte ${harFil ? "med" : "uten"} fila: én linje på stderr, exit og oppsummering som med en liste som lykkes`, () => {
        const innhold = harFil ? { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) } : sidesInnhold;
        const lykkes = falsk(innhold);
        const exitLykkes = kjørMed(lykkes, ["--fjern", "--ja", "plans/beta.mdx"]);
        const f = falsk(innhold);
        f.feilPå = (a) => a[1] === "objects";
        const exit = kjørMed(f, ["--fjern", "--ja", "plans/beta.mdx"]);
        expect(exit).toBe(EXIT_OK);
        expect(exit).toBe(exitLykkes);
        expect(f.kall).toEqual([RM("plans/beta.mdx"), LISTE()]);
        expect(f.ut).toEqual(FØR);
        expect(f.feil).toEqual([LINJE]);
        expect(f.feil[0]!.startsWith("Feil: sletting av ")).toBe(false);
        expect(alt(f)).not.toContain("nevner fortsatt de slettede sidene");
        expect(alt(f)).not.toContain("så den nevner");
      });
    }

    test("kontrollen: en liste som lykkes, i en bøtte uten kopi, skriver det samme som før fila fantes", () => {
      const f = falsk(sidesInnhold);
      expect(kjørMed(f, ["--fjern", "--ja", "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(f.kall).toEqual([RM("plans/beta.mdx"), LISTE()]);
      expect(f.ut).toEqual(FØR);
      expect(f.feil).toEqual([]);
    });
  });

  describe("punkt 2: rådet på hver linje er det som retter tilstanden", () => {
    test("en kopi med en NAVident i en id: rådet (fiksrunde 2: --synk, så opplastingen ved navn); ingen cp, exit uendret, ingen linje med verdien", () => {
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(medId()) });
      expect(kjørMed(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
      expect(verb(f)).toEqual(["rm", "list", "cat"]);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(medId()));
      expect(f.feil).toEqual([
        "Innsatsfila: avvist (steg 7: skanneren fant NAVident i efforts[1].id — et funn avviser alltid innsatsfila, også med --tillat-ident), " +
          `så ingenting er lastet opp, og fila i bøtta kan fortsatt nevne de slettede sidene. ${RÅD_FJERN}`,
      ]);
      expect(f.feil[0]).toContain(NAVNGITT);
      for (const l of [...f.ut, ...f.feil]) expect(l).not.toContain("123456");
      expect(oppsummeringAv(f)).toEqual([OPPSUMMERING]);
    });

    test("ingen innsats igjen, men fila kunne ikke slettes: rådet er å slette den ved navn", () => {
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      f.feilPå = (a) => a[1] === "rm" && a.at(-1) === `gs://${BØTTE}/${INNSATSFIL}`;
      expect(kjørMed(f, ["--fjern", "--ja", ...SIDER])).toBe(EXIT_OK);
      expect(f.feil).toEqual([
        "Innsatsfila: ingen innsats er igjen, men fila kunne ikke slettes (exit 1): ERROR: falsk feil. " +
          `Finnes den fortsatt, slett den med: bun scripts/publiser-felles-wiki.ts --fjern --bucket ${BØTTE} -- ${INNSATSFIL}`,
      ]);
      expect(alt(f)).not.toContain("--synk");
    });

    test("en opplasting eller en henting som feilet: rådet (fiksrunde 2) lover ingenting om hva --synk gjør", () => {
      for (const verbet of ["cp", "cat"]) {
        const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
        f.feilPå = (a) => a[1] === verbet;
        expect(kjørMed(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
        expect(f.feil).toHaveLength(1);
        expect(f.feil[0]!.endsWith(` ${RÅD_FJERN}`)).toBe(true);
        expect(f.feil[0]).not.toContain("retter");
      }
    });
  });

  describe("punkt 3: hvert utfall, med hele kommandolisten i rekkefølge", () => {
    test("en side fila ikke nevner: ingen cp og ingen rm av fila, fila er uendret", () => {
      const f = falsk({ ...sidesInnhold, "plans/delta.mdx": "# D\n", [INNSATSFIL]: tekst(BASE) });
      expect(kjørMed(f, ["--fjern", "--ja", "plans/delta.mdx"])).toBe(EXIT_OK);
      expect(f.kall).toEqual([RM("plans/delta.mdx"), LISTE(), CAT]);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
      expect(f.ut.at(-1)).toBe("Innsatsfila: nevner ingen av de slettede sidene, uendret.");
      expect(f.feil).toEqual([]);
    });

    test("lastet opp uten de slettede sidene", () => {
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      expect(kjørMed(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
      expect(f.kall).toEqual([RM("plans/alpha-c.mdx"), LISTE(), CAT, CP]);
    });

    test("ingen innsats igjen: fila slettes", () => {
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      expect(kjørMed(f, ["--fjern", "--ja", ...SIDER])).toBe(EXIT_OK);
      expect(f.kall).toEqual([...SIDER.map(RM), LISTE(), CAT, RM(INNSATSFIL)]);
    });

    test("en kopi som ikke leses: latt være som den er", () => {
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: "{ ikke json" });
      expect(kjørMed(f, ["--fjern", "--ja", "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(f.kall).toEqual([RM("plans/beta.mdx"), LISTE(), CAT]);
    });
  });

  const oppsummeringAv = (f: Falsk) => f.ut.filter((l) => /^\s*Oppsummering:/.test(l));
});

// ── Fiksrunde 1 batch 3 ──────────────────────────────────────────

describe("fiksrunde 1 batch 3", () => {
  /** Som `statusMed`: listen bærer MD5 av innholdet, så like sider er uendret. Cat og cp går mot bøtta i minnet. */
  function medMd5(f: Falsk, args: string[]): number {
    const md5 = (s: string) => new Bun.CryptoHasher("md5").update(s).digest("base64");
    return kjør(["--bucket", BØTTE, ...args], {
      env: {},
      vars: {},
      gcloud: (a, stdin) => {
        f.kall.push(a);
        const navn = (a.find((x) => x.startsWith("gs://")) ?? "").slice(`gs://${BØTTE}/`.length);
        if (a[1] === "objects") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte].map(([name, v]) => ({ name, md5_hash: md5(v) }))), stderr: "" };
        if (a[1] === "cat") return f.bøtte.has(navn) ? { exitCode: 0, stdout: f.bøtte.get(navn)!, stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
        if (a[1] === "cp") f.bøtte.set(navn, new TextDecoder().decode(stdin));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      spør: () => null,
      ut: (l) => f.ut.push(l),
      feil: (l) => f.feil.push(l),
    });
  }
  const mål = (f: Falsk) => f.kall.filter((a) => a[1] === "cp").map((a) => a.at(-1));

  describe("punkt 1: et områdekart går ikke opp i en bøtte som har innsatsfila", () => {
    const KART = ".work-map.json";
    // Et gyldig områdekart (som formKart i omradekart-testen), så det er bøttesjekken som avviser det, ikke kartsjekken.
    const GYLDIG_KART =
      '{"kind":"areas","version":1,"aliasert":true,"runAtMs":1765360987654,"windows":{"logDays":45,"jiraDays":60},' +
      '"workWiki":{"name":"test-kode-wiki","runAtMs":1765274587123},"snapshotAt":null,"areas":[],"wholeWiki":[],"pageJira":{},"warnings":[]}\n';
    const GRUNN = "bøtta har innsatsfila (.efforts.json), og poden leser enten den eller områdekartet — fjern den først med --fjern .efforts.json";
    const oppsett = () => {
      wiki(null);
      skriv(KART, GYLDIG_KART);
    };

    test("en sidekjøring som navngir kartet: kartet avvises med grunnen, ingen cp av kartet, sidene går, exit 1", () => {
      oppsett();
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      expect(kjørMed(f, [rot, "plans/beta.mdx", KART])).toBe(EXIT_AVVIST);
      expect(mål(f)).toEqual([`gs://${BØTTE}/plans/beta.mdx`]);
      expect(f.ut).toContain(`AVVIST  ${KART}`);
      expect(f.ut).toContain(`    avslag: ${GRUNN}`);
      expect(f.ut).toContain("\nOppsummering: 1 lastet opp, 1 avvist, 0 feilet.");
      expect(f.bøtte.has(KART)).toBe(false);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });

    test("kontrollen: samme kjøring i en bøtte uten innsatsfila laster opp kartet, exit 0", () => {
      oppsett();
      const f = falsk(sidesInnhold);
      expect(kjørMed(f, [rot, "plans/beta.mdx", KART])).toBe(EXIT_OK);
      expect(mål(f)).toEqual([`gs://${BØTTE}/plans/beta.mdx`, `gs://${BØTTE}/${KART}`]);
      expect(f.bøtte.get(KART)).toBe(GYLDIG_KART);
      expect(alt(f)).not.toContain(GRUNN);
    });

    // Bøtta har begge (en tilstand fra før regelen); synken følger kartet fordi det ligger i bøtta.
    const bådeIBøtta = () => ({ ...sidesInnhold, "plans/beta.mdx": "# gammel\n", [KART]: "{}\n", [INNSATSFIL]: tekst(BASE) });

    test("--status: kartet er avvist med grunnen, ikke endret", () => {
      oppsett();
      const f = falsk(bådeIBøtta());
      expect(medMd5(f, ["--status", "--json", rot])).toBe(EXIT_OK);
      const kart = JSON.parse(f.ut.join("\n")).sider.find((s: any) => s.relPath === KART);
      expect(kart).toEqual({ relPath: KART, tilstand: "avvist", endredeFiler: [], avslag: [GRUNN], advarsler: [] });
    });

    test("--synk og --synk --dry-run: kartet avvises i statusen, ingen cp av kartet, den endrede siden går, exit 1", () => {
      oppsett();
      const synk = falsk(bådeIBøtta());
      expect(medMd5(synk, ["--synk", rot])).toBe(EXIT_AVVIST);
      expect(mål(synk)).toEqual([`gs://${BØTTE}/plans/beta.mdx`]);
      expect(synk.ut).toContain(`AVVIST         ${KART}`);
      expect(synk.ut).toContain(`    avslag: ${GRUNN}`);
      expect(synk.bøtte.get(KART)).toBe("{}\n");
      expect(synk.ut).toContain("\nOppsummering: 1 lastet opp, 1 avvist, 0 feilet, 0 mangler lokalt.");

      const tørr = falsk(bådeIBøtta());
      expect(medMd5(tørr, ["--synk", "--dry-run", rot])).toBe(EXIT_AVVIST);
      expect(mål(tørr)).toEqual([]);
      expect(tørr.ut).toContain(`    avslag: ${GRUNN}`);
      expect(tørr.ut).toContain(`vil laste opp gs://${BØTTE}/plans/beta.mdx`);
      expect(alt(tørr)).not.toContain(`vil laste opp gs://${BØTTE}/${KART}`);
      expect(tørr.ut).toContain("\nOppsummering: 1 klar(e), 1 avvist, 0 mangler lokalt.");
    });
    // Den andre retningen (innsatsfila ved navn i en bøtte med kart) står i «en bøtte med områdekart får ingen innsatsfil» over.
  });

  describe("punkt 2: steg 6 slik byggOgSjekk kaller den", () => {
    // Reglene i sjekkInnsatsfil, og hvorfor steg 2–5 gjør hver av dem uoppnåelig fra byggOgSjekk:
    //   page-in-set:       steg 2 skriver hver side med navnet fra sidesettet (fjern: ingen sidesett, regelen sjekkes ikke).
    //   reference-in-file: steg 5 tar ut en forelder som ikke finnes, og en kantpost uten tidligere innsats.
    //   group-has-page:    steg 5 tar ut en innsats og en tidligere innsats uten side.
    //   edge-in-group:     steg 4 flytter en kant bare til en side som er igjen i samme innsats (`skrevet`), ellers faller den.
    //   known-to-bucket:   steg 3 holder tilbake hver id kopien mangler og gir hver annen kopiens navn, med samme oppslag
    //                      (første treff i efforts, så i earlier.entries); uten kopi gir steg 3 ingen fil.
    // Reglene er derfor festet bare av de direkte testene («steg 6: sjekk-tilfellene i fasiten»). Her festes at
    // ingen inndata når steg 6, og hvilke argumenter hver gren sender der det synes.
    const lokal = () => les(BASE);

    test("fjern-grenen sjekker uten sidesett: en fil med sider igjen godtas", () => {
      const r = byggOgSjekk(lokal(), { modus: "fjern", slettet: ["plans/alpha-c.mdx"] });
      expect(r.ok && r.fil?.efforts.map((e) => e.id)).toEqual(["alpha", "beta"]);
    });

    test("kjøring-grenen, navngitt uten kopi: sjekken får navngitt, så den første opplastingen godtas", () => {
      const r = byggOgSjekk(lokal(), { modus: "kjøring", sidesett: SIDER, kopi: null, navngitt: true });
      expect(r.ok && r.fil?.efforts.map((e) => e.name)).toEqual(["Alpha work", "Beta work"]);
    });

    test("kjøring-grenen, ikke navngitt: sjekken får bøttas kopi, ikke den lokale fila, så kopiens navn godtas", () => {
      const kopi = structuredClone(BASE);
      kopi.efforts[1].name = "Beta, name in bucket";
      const r = byggOgSjekk(lokal(), { modus: "kjøring", sidesett: SIDER, kopi: les(kopi), navngitt: false });
      expect(r.ok && r.fil?.efforts.map((e) => e.name)).toEqual(["Alpha work", "Beta, name in bucket"]);
    });

    test("ingen inndata når steg 6: hver bygd fil holder hver regel med argumentene kallet sender", () => {
      const nfd = "plans/blåbær.mdx".normalize("NFD");
      const varianter: [string, (f: any) => void][] = [
        ["kant til en side i en annen innsats", (f) => (f.efforts[0].pages[0].derivedFrom = "plans/beta.mdx")],
        ["kant til seg selv og en ring", (f) => ((f.efforts[0].pages[3].derivedFrom = "plans/alpha.mdx"), (f.efforts[0].pages[0].derivedFrom = "plans/alpha-d.mdx"))],
        ["forelder som ikke finnes", (f) => ((f.efforts[1].parent = "ghost"), (f.earlier.entries[0].parent = "ghost"))],
        ["kantpost uten tidligere innsats", (f) => f.earlier.edges.push({ id: "ghost", from: [["archive/gamma.mdx", "archive/gamma-r.mdx"]] })],
        ["kantpar med en side utenfor innsatsen", (f) => f.earlier.edges[0].from.push(["archive/gamma.mdx", "plans/beta.mdx"], ["plans/beta.mdx", "archive/gamma.mdx"])],
        ["to innsatser med samme id", (f) => f.efforts.push({ id: "beta", name: "Beta twin", state: "active", pages: [{ id: "plans/alpha.mdx", role: "plan", derivedFrom: "plans/beta.mdx" }] })],
        ["en tidligere innsats med en innsats sin id", (f) => f.earlier.entries.push({ id: "beta", name: "Beta earlier", state: "shipped", pages: [{ id: "archive/gamma.mdx", role: "plan", source: "map" }] })],
        ["en side i NFD", (f) => f.efforts[1].pages.push({ id: nfd, role: "report", derivedFrom: "plans/beta.mdx" })],
        ["en innsats uten publisert side", (f) => f.efforts.push({ id: "delta", name: "Delta work", state: "active", pages: [{ id: "plans/delta.mdx", role: "plan" }] })],
        ["en side med funn i navnet", (f) => f.efforts[1].pages.push({ id: "plans/Z123456.mdx", role: "report" })],
      ];
      const sidesett = [...SIDER, "plans/blåbær.mdx".normalize("NFC"), "plans/Z123456.mdx"];
      const kopier: (Innsatsfil | null)[] = [null, les(BASE), les({ ...BASE, efforts: [{ ...BASE.efforts[1], name: "Beta, other" }], earlier: { entries: [], edges: [] } })];
      let bygd = 0;
      for (const [navn, endre] of varianter) {
        const f = structuredClone(BASE);
        endre(f);
        const fil = les(f);
        for (const kopi of kopier) {
          for (const navngitt of [true, false]) {
            const r = byggOgSjekk(fil, { modus: "kjøring", sidesett, kopi, navngitt });
            expect([navn, !r.ok && r.steg === 6]).toEqual([navn, false]);
            if (r.ok && r.fil) {
              bygd++;
              expect([navn, sjekkInnsatsfil(r.fil, { sidesett, kopi, navngitt })]).toEqual([navn, null]);
            }
          }
        }
        for (const slettet of [["plans/alpha.mdx"], ["archive/gamma.mdx", "plans/beta.mdx"], [nfd.normalize("NFC")]]) {
          const r = byggOgSjekk(fil, { modus: "fjern", slettet });
          expect([navn, !r.ok && r.steg === 6]).toEqual([navn, false]);
          if (r.ok && r.fil) {
            bygd++;
            expect([navn, sjekkInnsatsfil(r.fil, { sidesett: null, kopi: fil, navngitt: true })]).toEqual([navn, null]);
          }
        }
      }
      expect(bygd).toBeGreaterThan(50);
    });
  });

  describe("punkt 2b: D40 med en lokal fil som ikke kan leses, i en sidekjøring", () => {
    // Steg 6 er uoppnåelig fra en kjøring (punkt 2), så dette er det nærmeste avslaget ingen CLI-test dekket:
    // lesLokalInnsatsfil avviser fila før steg 1.
    for (const [hva, lag, grunn] of [
      ["UTF-16", () => writeFileSync(path.join(rot, INNSATSFIL), Buffer.from([0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00])), "filen er UTF-16 eller UTF-32 — innsatsfila må være UTF-8"],
      [
        "en symlenke",
        () => {
          writeFileSync(path.join(rot, "ekte.json"), tekst(BASE));
          symlinkSync(path.join(rot, "ekte.json"), path.join(rot, INNSATSFIL));
        },
        "filen er en symlenke — publiser bare vanlige filer",
      ],
    ] as const) {
      test(`${hva}: sidene går, ingen cp av fila, fila i bøtta er uendret, én linje, exit som uten fila`, () => {
        wiki(null);
        const uten = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
        const exitUten = kjørMed(uten, [rot, "plans/beta.mdx"]);
        lag();
        const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
        expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(exitUten);
        expect(exitUten).toBe(EXIT_OK);
        expect(mål(f)).toEqual([`gs://${BØTTE}/plans/beta.mdx`]);
        expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
        expect([...f.ut, ...f.feil].filter((l) => l.includes("Innsatsfila"))).toEqual([`\nInnsatsfila: avvist — ${grunn}. Sidene er ikke berørt.`]);
      });
    }
  });

  describe("punkt 3: steg 7 skanner også teksten som lastes opp", () => {
    // Verdivandringen (skannJson(fil)) ser hver nøkkel, streng og hvert tall i fila. byggOgSjekk gir teksten
    // skrivInnsatsfil(fil): skjemaets faste nøkler og hver verdi på sin egen linje, så der ser det rå passet
    // ingenting vandringen ikke ser. Det rå passet ser bare det som står i `tekst` og ikke i `fil`; det nås
    // derfor bare ved å kalle skannInnsatsfil med en tekst som er ulik den serialiserte fila.
    const fil = () => les(BASE);
    test("et funn bare i teksten (en nøkkel fila ikke har) gir et funn", () => {
      const ren = skrivInnsatsfil(fil());
      expect(skannInnsatsfil(fil(), ren)).toEqual([]);
      const medNøkkel = ren.replace('"placed":', '"Z123456": 1,\n "placed":');
      expect(medNøkkel).not.toBe(ren);
      expect(skannInnsatsfil(fil(), medNøkkel)).toEqual(["NAVident på linje 4"]);
    });
    test("et funn skrevet med escapes i teksten dekodes før det rå passet", () => {
      const ren = skrivInnsatsfil(fil());
      const escapet = ren.replace('"placed":', '"\\u005a654321": 1,\n "placed":');
      expect(escapet).not.toBe(ren);
      expect(skannInnsatsfil(fil(), escapet)).toEqual(["NAVident på linje 4"]);
    });
    test("et funn både i fila og i teksten står én gang, med stedet i fila", () => {
      const f = structuredClone(BASE);
      f.efforts[1].name = "Beta Z123456";
      const r = skannInnsatsfil(les(f), skrivInnsatsfil(les(f)));
      expect(r).toEqual(["NAVident i efforts[1].name"]);
    });
  });
});

// ── Fiksrunde 1 batch 4 ──────────────────────────────────────────

describe("fiksrunde 1 batch 4", () => {
  /** Som `kjørMed`, men listen bærer MD5 av innholdet (så --status og --synk ser like sider), og `f.feilPå` gjelder også her. */
  function medMd5(f: Falsk, args: string[]): number {
    const md5 = (s: string) => new Bun.CryptoHasher("md5").update(s).digest("base64");
    return kjør(["--bucket", BØTTE, ...args], {
      env: {},
      vars: {},
      gcloud: (a, stdin) => {
        f.kall.push(a);
        if (stdin) f.stdin.set(f.kall.length - 1, new TextDecoder().decode(stdin));
        if (f.feilPå(a)) return { exitCode: 1, stdout: "", stderr: "ERROR: falsk feil" };
        const navn = (a.find((x) => x.startsWith("gs://")) ?? "").slice(`gs://${BØTTE}/`.length);
        if (a[1] === "objects") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte].map(([name, v]) => ({ name, md5_hash: md5(v) }))), stderr: "" };
        if (a[1] === "cat") return f.bøtte.has(navn) ? { exitCode: 0, stdout: f.bøtte.get(navn)!, stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
        if (a[1] === "cp") f.bøtte.set(navn, new TextDecoder().decode(stdin));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      spør: () => null,
      ut: (l) => f.ut.push(l),
      feil: (l) => f.feil.push(l),
    });
  }
  const FIL = `gs://${BØTTE}/${INNSATSFIL}`;
  const CP_FIL = ["storage", "cp", "--content-type=application/json; charset=utf-8", "-", FIL];
  /** Indeksene til cp-kallene for innsatsfila. */
  const cpAvFil = (f: Falsk) => f.kall.flatMap((a, i) => (a[1] === "cp" && a.at(-1) === FIL ? [i] : []));
  const catAvFil = (f: Falsk) => f.kall.filter((a) => a[1] === "cat" && a.at(-1) === FIL).length;
  /** Det som ble sendt til bøtta i den eneste cp-en av innsatsfila. */
  const sendtFil = (f: Falsk) => {
    const i = cpAvFil(f);
    expect(i.length).toBe(1);
    return JSON.parse(f.stdin.get(i[0]!)!);
  };
  const innsatslinjer = (f: Falsk) => [...f.ut, ...f.feil].filter((l) => l.includes("Innsatsfila"));
  const cpFeilerFor = (...objekter: string[]) => (a: string[]) => a[1] === "cp" && objekter.some((o) => a.at(-1) === `gs://${BØTTE}/${o}`);

  describe("punkt 1: sidesettet etter kjøringen er sidene som faktisk ble lastet opp", () => {
    // epsilon har to nye sider, zeta én; bøtta har ingen av dem. Kopien kjenner begge id-ene, ellers holder steg 3 dem tilbake.
    const lokal = () => {
      const f = structuredClone(BASE);
      f.efforts.push(
        { id: "epsilon", name: "Epsilon work", state: "active", pages: [{ id: "plans/epsilon-b.mdx", role: "report" }, { id: "plans/epsilon.mdx", role: "plan" }] },
        { id: "zeta", name: "Zeta work", state: "active", pages: [{ id: "plans/zeta.mdx", role: "plan" }] },
      );
      return f;
    };
    const kopi = () => {
      const f = structuredClone(BASE);
      f.efforts.push(
        { id: "epsilon", name: "Epsilon work", state: "active", pages: [{ id: "plans/alpha.mdx", role: "plan" }] },
        { id: "zeta", name: "Zeta work", state: "active", pages: [{ id: "plans/alpha.mdx", role: "plan" }] },
      );
      return f;
    };
    const oppsett = () => {
      wiki(lokal());
      for (const s of ["plans/epsilon.mdx", "plans/epsilon-b.mdx", "plans/zeta.mdx"]) skriv(s, `# ${s}\n`);
      return falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(kopi()) });
    };
    const NYE = ["plans/epsilon.mdx", "plans/epsilon-b.mdx", "plans/zeta.mdx"];

    test("en ny side som feiler, er ikke i fila; en ny side som gikk, er; en innsats med bare en feilet side er ute", () => {
      const f = oppsett();
      f.feilPå = cpFeilerFor("plans/epsilon-b.mdx", "plans/zeta.mdx");
      expect(kjørMed(f, [rot, ...NYE])).toBe(EXIT_FEILET);
      expect(f.feil.filter((l) => l.startsWith("Feil:"))).toEqual([
        "Feil: opplasting av plans/epsilon-b.mdx feilet (exit 1): ERROR: falsk feil",
        "Feil: opplasting av plans/zeta.mdx feilet (exit 1): ERROR: falsk feil",
      ]);
      expect(f.ut).toContain("\nOppsummering: 1 lastet opp, 0 avvist, 2 feilet.");
      const forventet = lokal();
      forventet.efforts[2].pages = [{ id: "plans/epsilon.mdx", role: "plan" }];
      forventet.efforts.pop();
      const sendt = sendtFil(f);
      expect(sendt).toEqual(forventet);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(forventet));
      expect(innsatslinjer(f)).toEqual([`\nInnsatsfila: lastet opp ${FIL}`]);
    });

    test("kontrollen: når alle tre går, er alle i fila", () => {
      const f = oppsett();
      expect(kjørMed(f, [rot, ...NYE])).toBe(EXIT_OK);
      expect(sendtFil(f)).toEqual(lokal());
    });

    test("speilet: en side bøtta har fra før, og som feiler ved ny opplasting, er fortsatt publisert og står i fila", () => {
      const l = structuredClone(BASE);
      l.efforts[0].state = "cooling";
      wiki(l);
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      f.feilPå = cpFeilerFor("plans/beta.mdx");
      expect(kjørMed(f, [rot, "plans/beta.mdx", "plans/alpha.mdx"])).toBe(EXIT_FEILET);
      expect(f.feil.filter((x) => x.startsWith("Feil:"))).toEqual(["Feil: opplasting av plans/beta.mdx feilet (exit 1): ERROR: falsk feil"]);
      const sendt = sendtFil(f);
      expect(sendt).toEqual(l);
      expect(sendt.efforts[1].pages).toEqual([{ id: "plans/beta.mdx", role: "plan" }]);
    });
  });

  describe("punkt 2: bare en kjøring som laster opp sider, følger fila", () => {
    // Den lokale fila er ulik kopien i hver test her, så en kjøring som følger, ville sendt cat og cp.
    const ulik = () => {
      const f = structuredClone(BASE);
      f.efforts[0].state = "cooling";
      return f;
    };

    test("ingen side går opp fordi hver cp feiler: ingen cat, ingen cp av fila, ingen linje; exit 3", () => {
      wiki(ulik());
      skriv("plans/ny.mdx", "# ny\n");
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      f.feilPå = cpFeilerFor("plans/beta.mdx", "plans/ny.mdx");
      expect(kjørMed(f, [rot, "plans/beta.mdx", "plans/ny.mdx"])).toBe(EXIT_FEILET);
      expect(verb(f)).toEqual(["list", "cp", "cp"]);
      expect(catAvFil(f)).toBe(0);
      expect(cpAvFil(f)).toEqual([]);
      expect(innsatslinjer(f)).toEqual([]);
      expect(f.ut.at(-1)).toBe("\nOppsummering: 0 lastet opp, 0 avvist, 2 feilet.");
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });

    test("hver side avvises: ingen kall til bøtta, ingen linje; exit 1", () => {
      wiki(ulik());
      skriv("plans/notat.mdx", `# Notat ${FNR}\n`);
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      expect(kjørMed(f, [rot, "plans/notat.mdx"])).toBe(EXIT_AVVIST);
      expect(f.ut).toContain("AVVIST  plans/notat.mdx");
      expect(f.kall).toEqual([]);
      expect(innsatslinjer(f)).toEqual([]);
      expect(f.ut.at(-1)).toBe("\nOppsummering: 0 lastet opp, 1 avvist, 0 feilet.");
    });

    test("en side som er lik bøtta, lastes likevel opp i en sidekjøring (bare --synk sammenligner MD5), så fila følger", () => {
      wiki(ulik());
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      expect(medMd5(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(verb(f)).toEqual(["list", "cp", "cat", "cp"]);
      expect(f.kall[1]!.at(-1)).toBe(`gs://${BØTTE}/plans/beta.mdx`);
      expect(sendtFil(f)).toEqual(ulik());
    });

    test("én side går opp i en bøtte med fila: én cat, og cp av fila bare når byteene er ulik", () => {
      wiki(ulik());
      const ulikF = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      expect(kjørMed(ulikF, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(catAvFil(ulikF)).toBe(1);
      expect(cpAvFil(ulikF)).toEqual([3]);
      expect(ulikF.kall[3]).toEqual(CP_FIL);
      expect(innsatslinjer(ulikF)).toEqual([`\nInnsatsfila: lastet opp ${FIL}`]);

      const likF = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(ulik()) });
      expect(kjørMed(likF, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(catAvFil(likF)).toBe(1);
      expect(cpAvFil(likF)).toEqual([]);
      expect(innsatslinjer(likF)).toEqual(["\nInnsatsfila: lik bøtta, lastes ikke opp."]);
    });

    test("sider går opp i en bøtte uten fila: ingen cat og ingen cp av fila, og nøyaktig én linje (ingen linje uten lokal fil)", () => {
      wiki(ulik());
      const f = falsk(sidesInnhold);
      expect(kjørMed(f, [rot, "plans/beta.mdx", "plans/alpha.mdx"])).toBe(EXIT_OK);
      expect(verb(f)).toEqual(["list", "cp", "cp"]);
      expect(f.bøtte.has(INNSATSFIL)).toBe(false);
      expect(innsatslinjer(f)).toEqual([
        `\nInnsatsfila: bøtta har ingen ${INNSATSFIL}, så den følger ikke med. Første opplasting skjer ved navn: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`,
      ]);
      rmSync(path.join(rot, INNSATSFIL));
      const g = falsk(sidesInnhold);
      expect(kjørMed(g, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(verb(g)).toEqual(["list", "cp"]);
      expect(innsatslinjer(g)).toEqual([]);
    });

    test("--synk der hver side feiler: synken følger likevel fila, bygd for sidene bøtta har", () => {
      wiki(ulik());
      const f = falsk({ ...sidesInnhold, "plans/beta.mdx": "# gammel\n", [INNSATSFIL]: tekst(BASE) });
      f.feilPå = cpFeilerFor("plans/beta.mdx");
      expect(medMd5(f, ["--synk", rot])).toBe(EXIT_FEILET);
      expect(verb(f)).toEqual(["list", "cat", "list", "cp", "cat", "cp"]);
      expect(f.kall[3]!.at(-1)).toBe(`gs://${BØTTE}/plans/beta.mdx`);
      expect(f.kall[5]).toEqual(CP_FIL);
      expect(sendtFil(f)).toEqual(ulik());
      expect(f.bøtte.get("plans/beta.mdx")).toBe("# gammel\n");
      expect(innsatslinjer(f)).toEqual([`\nInnsatsfila: lastet opp ${FIL}`]);
    });
  });

  describe("punkt 3: --synk med endrede sider og en endret fil", () => {
    const VIL = `vil laste opp ${FIL} (innsatsfila)`;
    const ulik = () => {
      const f = structuredClone(BASE);
      f.efforts[0].state = "cooling";
      return f;
    };
    /** Bøtta: beta og alpha er ulik den lokale siden; kopien er `kopi`. Den lokale fila er `lokal`. */
    const oppsett = (lokal: unknown, kopi: unknown) => {
      wiki(lokal);
      return { ...sidesInnhold, "plans/beta.mdx": "# gammel\n", "plans/alpha.mdx": "# gammel\n", [INNSATSFIL]: tekst(kopi) };
    };
    const SIDELINJER = [`vil laste opp gs://${BØTTE}/plans/alpha.mdx`, `vil laste opp gs://${BØTTE}/plans/beta.mdx`];
    const status = (start: Record<string, string>) => {
      const s = falsk(start);
      expect(medMd5(s, ["--status", "--json", rot])).toBe(EXIT_OK);
      return JSON.parse(s.ut.join("\n")).innsatsfil;
    };

    test("sider og fil endret: hver side én gang, fila nøyaktig én gang og sist, bygd for sidesettet etter synken", () => {
      // beta-ny finnes lokalt og i den lokale fila, men ikke i bøtta: synken laster den ikke opp, så fila nevner den ikke.
      const lokal = ulik();
      lokal.efforts[1].pages.push({ id: "plans/beta-ny.mdx", role: "report" });
      const start = oppsett(lokal, BASE);
      skriv("plans/beta-ny.mdx", "# ny\n");
      const f = falsk(start);
      expect(medMd5(f, ["--synk", rot])).toBe(EXIT_OK);
      expect(f.kall.map((a) => (a[1] === "cp" ? `cp ${a.at(-1)}` : a[1] === "objects" ? "list" : `${a[1]} ${a.at(-1)}`))).toEqual([
        "list",
        `cat ${FIL}`,
        "list",
        `cp gs://${BØTTE}/plans/alpha.mdx`,
        `cp gs://${BØTTE}/plans/beta.mdx`,
        `cat ${FIL}`,
        `cp ${FIL}`,
      ]);
      expect(f.kall.at(-1)).toEqual(CP_FIL);
      expect(sendtFil(f)).toEqual(ulik());
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(ulik()));
      expect(innsatslinjer(f)).toEqual([`\nInnsatsfila: lastet opp ${FIL}`]);
      expect(f.ut.filter((l) => l.includes("Oppsummering:"))).toEqual(["\nOppsummering: 6 uendret, 2 endret, 0 avvist, 0 mangler lokalt, 0 foreldreløs(e) datafil(er).", "\nOppsummering: 2 lastet opp, 0 avvist, 0 feilet, 0 mangler lokalt."]);
    });

    test("samme tilstand, --synk --dry-run: ingen cp, sidelinjene og nøyaktig én linje om fila", () => {
      const f = falsk(oppsett(ulik(), BASE));
      expect(medMd5(f, ["--synk", "--dry-run", rot])).toBe(EXIT_OK);
      expect(verb(f)).toEqual(["list", "cat"]);
      for (const l of SIDELINJER) expect(f.ut).toContain(l);
      expect(f.ut.filter((l) => l.includes(INNSATSFIL) && !l.startsWith("\nINNSATSFIL"))).toEqual([`\n${VIL}`]);
      expect(innsatslinjer(f)).toEqual([]);
    });

    test("samme tilstand, --status --json: fila er endret", () => {
      expect(status(oppsett(ulik(), BASE))).toEqual({ tilstand: "endret", ventendeNavn: 0, grunn: null });
    });

    test("bare sidene endret, og fila bygd for dem er lik kopien: ingen cp av fila, uendret i alle tre", () => {
      const start = oppsett(BASE, BASE);
      const f = falsk(start);
      expect(medMd5(f, ["--synk", rot])).toBe(EXIT_OK);
      expect(f.kall.filter((a) => a[1] === "cp").map((a) => a.at(-1))).toEqual([`gs://${BØTTE}/plans/alpha.mdx`, `gs://${BØTTE}/plans/beta.mdx`]);
      expect(innsatslinjer(f)).toEqual(["\nInnsatsfila: lik bøtta, lastes ikke opp."]);
      const tørr = falsk(start);
      expect(medMd5(tørr, ["--synk", "--dry-run", rot])).toBe(EXIT_OK);
      expect(verb(tørr)).toEqual(["list", "cat"]);
      for (const l of SIDELINJER) expect(tørr.ut).toContain(l);
      expect(alt(tørr)).not.toContain(VIL);
      expect(innsatslinjer(tørr)).toEqual(["\nInnsatsfila: lik bøtta, lastes ikke opp."]);
      expect(status(start)).toEqual({ tilstand: "uendret", ventendeNavn: 0, grunn: null });
    });

    test("bare fila endret: synken laster opp fila alene, tørrkjøringen sier det i én linje, og --status sier endret", () => {
      wiki(ulik());
      const start = { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) };
      const f = falsk(start);
      expect(medMd5(f, ["--synk", rot])).toBe(EXIT_OK);
      expect(verb(f)).toEqual(["list", "cat", "cp"]);
      expect(f.kall[2]).toEqual(CP_FIL);
      expect(sendtFil(f)).toEqual(ulik());
      expect(f.ut).toContain("\nIngen fulgt side har noe å laste opp; innsatsfila er endret.");
      expect(innsatslinjer(f)).toEqual([`\nInnsatsfila: lastet opp ${FIL}`]);
      expect(f.ut.at(-1)).toBe("\nOppsummering: 0 lastet opp, 0 avvist, 0 feilet, 0 mangler lokalt.");
      const tørr = falsk(start);
      expect(medMd5(tørr, ["--synk", "--dry-run", rot])).toBe(EXIT_OK);
      expect(verb(tørr)).toEqual(["list", "cat"]);
      expect(tørr.ut.filter((l) => l.includes(INNSATSFIL) && !l.startsWith("\nINNSATSFIL"))).toEqual([`\n${VIL}`]);
      expect(tørr.ut.filter((l) => l.startsWith("vil laste opp"))).toEqual([]);
      expect(status(start)).toEqual({ tilstand: "endret", ventendeNavn: 0, grunn: null });
    });
  });
});

describe("fiksrunde 1 batch 5", () => {
  /** Som `kjørMed`, men listen bærer MD5 av innholdet, så --status og --synk ser like sider. */
  function medMd5(f: Falsk, args: string[]): number {
    const md5 = (s: string) => new Bun.CryptoHasher("md5").update(s).digest("base64");
    return kjør(["--bucket", BØTTE, ...args], {
      env: {},
      vars: {},
      gcloud: (a, stdin) => {
        f.kall.push(a);
        if (stdin) f.stdin.set(f.kall.length - 1, new TextDecoder().decode(stdin));
        const navn = (a.find((x) => x.startsWith("gs://")) ?? "").slice(`gs://${BØTTE}/`.length);
        if (a[1] === "objects") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte].map(([name, v]) => ({ name, md5_hash: md5(v) }))), stderr: "" };
        if (a[1] === "cat") return f.bøtte.has(navn) ? { exitCode: 0, stdout: f.bøtte.get(navn)!, stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
        if (a[1] === "cp") f.bøtte.set(navn, new TextDecoder().decode(stdin));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      spør: () => null,
      ut: (l) => f.ut.push(l),
      feil: (l) => f.feil.push(l),
    });
  }
  const KART = ".work-map.json";
  const FIL = `gs://${BØTTE}/${INNSATSFIL}`;
  const LISTE = ["storage", "objects", "list", `gs://${BØTTE}/**`, "--format=json(name,noncurrent_time)"];
  const LISTE_MD5 = ["storage", "objects", "list", `gs://${BØTTE}/**`, "--format=json(name,md5_hash,noncurrent_time)"];
  const CAT = ["storage", "cat", FIL];
  const CP_FIL = ["storage", "cp", "--content-type=application/json; charset=utf-8", "-", FIL];
  const CP_BETA = ["storage", "cp", "--content-type=text/markdown; charset=utf-8", "-", `gs://${BØTTE}/plans/beta.mdx`];
  const RM = (navn: string) => ["storage", "rm", `gs://${BØTTE}/${navn}`];

  describe("punkt 2: en bøtte som har både innsatsfila og områdekartet", () => {
    // En tilstand en eldre publisering eller en opplasting for hånd kan etterlate; poden leser enten den ene eller den andre.
    // Hver test fester hva modusen gjør der: kommandoene, linjene om de to filene, exit-koden og bøtta etterpå.
    const GYLDIG_KART =
      '{"kind":"areas","version":1,"aliasert":true,"runAtMs":1765360987654,"windows":{"logDays":45,"jiraDays":60},' +
      '"workWiki":{"name":"test-kode-wiki","runAtMs":1765274587123},"snapshotAt":null,"areas":[],"wholeWiki":[],"pageJira":{},"warnings":[]}\n';
    const begge = (ekstra: Record<string, string> = {}) => falsk({ ...sidesInnhold, ...ekstra, [KART]: "{}\n", [INNSATSFIL]: tekst(BASE) });
    const filene = (f: Falsk) => [...f.ut, ...f.feil].filter((l) => l.includes(INNSATSFIL) || l.includes(KART) || l.includes("Innsatsfila"));
    const iBøtta = (f: Falsk) => [...f.bøtte.keys()].filter((n) => n === INNSATSFIL || n === KART).sort();
    const KART_I_BØTTA = "bøtta har et områdekart (.work-map.json), og poden leser enten det eller innsatsfila";
    const FØLGER = `\nInnsatsfila: avvist — ${KART_I_BØTTA}. Sidene er ikke berørt.`;
    const STATUSLINJER = ["MANGLER LOKALT .work-map.json", `\nINNSATSFIL     ${INNSATSFIL}: avvist`, `    avslag: ${KART_I_BØTTA}`];

    test("innsatsfila ved navn: avvist med rådet om å fjerne kartet; bare list; exit 1", () => {
      wiki();
      const f = begge();
      expect(kjørMed(f, ["--ja", rot, INNSATSFIL])).toBe(EXIT_AVVIST);
      expect(f.kall).toEqual([LISTE]);
      expect(filene(f)).toEqual([
        `AVVIST   ${INNSATSFIL}\n    avslag: ${KART_I_BØTTA} — fjern områdekartet først med --fjern .work-map.json`,
        `\n${INNSATSFIL} er avvist — ingenting er lastet opp.`,
        `Fjern områdekartet med: bun scripts/publiser-felles-wiki.ts --fjern --bucket ${BØTTE} -- ${KART}`,
      ]);
      expect(f.feil).toEqual([]);
      expect(iBøtta(f)).toEqual([INNSATSFIL, KART]);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });

    test("en sidekjøring som følger fila: siden går, fila avvises uten cat og cp; exit 0", () => {
      wiki();
      const f = begge();
      expect(kjørMed(f, [rot, "plans/beta.mdx"])).toBe(EXIT_OK);
      expect(f.kall).toEqual([LISTE, CP_BETA]);
      expect(filene(f)).toEqual([FØLGER]);
      expect(iBøtta(f)).toEqual([INNSATSFIL, KART]);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });

    test("en sidekjøring som navngir kartet: kartet avvises med rådet om å fjerne innsatsfila, siden går, fila avvises; exit 1", () => {
      wiki();
      skriv(KART, GYLDIG_KART);
      const f = begge();
      expect(kjørMed(f, [rot, "plans/beta.mdx", KART])).toBe(EXIT_AVVIST);
      expect(f.kall).toEqual([LISTE, CP_BETA]);
      expect(filene(f)).toEqual([
        `AVVIST  ${KART}`,
        "    avslag: bøtta har innsatsfila (.efforts.json), og poden leser enten den eller områdekartet — fjern den først med --fjern .efforts.json",
        `Fjern innsatsfila med: bun scripts/publiser-felles-wiki.ts --fjern --bucket ${BØTTE} -- ${INNSATSFIL}`,
        FØLGER,
      ]);
      expect(f.ut).toContain("\nOppsummering: 1 lastet opp, 1 avvist, 0 feilet.");
      expect(f.bøtte.get(KART)).toBe("{}\n");
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });

    test("--synk: kartet mangler lokalt, fila er avvist i statusen og i halen, den endrede siden går; exit 0", () => {
      wiki();
      const f = begge({ "plans/beta.mdx": "# gammel\n" });
      expect(medMd5(f, ["--synk", rot])).toBe(EXIT_OK);
      expect(f.kall).toEqual([LISTE_MD5, LISTE, CP_BETA]);
      expect(filene(f)).toEqual([...STATUSLINJER, FØLGER]);
      expect(f.ut.at(-2)).toBe("\nOppsummering: 1 lastet opp, 0 avvist, 0 feilet, 1 mangler lokalt.");
      expect(f.bøtte.get(KART)).toBe("{}\n");
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });

    test("--synk --dry-run: bare listen, og de samme linjene om filene; exit 0", () => {
      wiki();
      const f = begge({ "plans/beta.mdx": "# gammel\n" });
      expect(medMd5(f, ["--synk", "--dry-run", rot])).toBe(EXIT_OK);
      expect(f.kall).toEqual([LISTE_MD5]);
      expect(filene(f)).toEqual([...STATUSLINJER, FØLGER]);
      expect(f.ut.at(-2)).toBe("\nOppsummering: 1 klar(e), 0 avvist, 1 mangler lokalt.");
    });

    test("--status i tekst: kartet mangler lokalt, fila er avvist, og ingen kommando foreslås; exit 0", () => {
      wiki();
      const f = begge();
      expect(medMd5(f, ["--status", rot])).toBe(EXIT_OK);
      expect(f.kall).toEqual([LISTE_MD5]);
      expect(filene(f)).toEqual(STATUSLINJER);
      expect(f.ut.filter((l) => l.startsWith("Synk ") || l.startsWith("Send "))).toEqual([]);
    });

    test("--status --json: kartet er en rad som mangler lokalt, fila er avvist med grunnen og 0 navn som venter", () => {
      wiki();
      const f = begge();
      expect(medMd5(f, ["--status", "--json", rot])).toBe(EXIT_OK);
      expect(f.kall).toEqual([LISTE_MD5]);
      const d = JSON.parse(f.ut.join("\n"));
      expect(d.sider.find((s: any) => s.relPath === KART)).toEqual({ relPath: KART, tilstand: "mangler-lokalt", endredeFiler: [], avslag: [], advarsler: [] });
      expect(d.sider.map((s: any) => s.relPath)).not.toContain(INNSATSFIL);
      expect(d.innsatsfil).toEqual({ tilstand: "avvist", ventendeNavn: 0, grunn: KART_I_BØTTA });
    });

    test("--fjern av en side: kopien lastes opp uten siden, selv om kartet ligger der; begge blir liggende; exit 0", () => {
      const f = begge();
      expect(kjørMed(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
      expect(f.kall).toEqual([RM("plans/alpha-c.mdx"), LISTE, CAT, CP_FIL]);
      expect(filene(f)).toEqual([`Innsatsfila: ${FIL} er lastet opp uten de slettede sidene.`]);
      expect(iBøtta(f)).toEqual([INNSATSFIL, KART]);
      const sendt = JSON.parse(f.bøtte.get(INNSATSFIL)!);
      expect(sendt.efforts[0].pages.map((p: any) => p.id)).toEqual(["plans/alpha-b.mdx", "plans/alpha-d.mdx", "plans/alpha.mdx"]);
    });

    test("--fjern .efforts.json: bare rm av fila, ingen linje om kopien; kartet blir alene; exit 0", () => {
      const f = begge();
      expect(kjørMed(f, ["--fjern", "--ja", INNSATSFIL])).toBe(EXIT_OK);
      expect(f.kall).toEqual([RM(INNSATSFIL)]);
      expect(filene(f)).toEqual([`vil slette ${FIL}`, `sletter ${FIL}`, `slettet ${FIL}`]);
      expect(iBøtta(f)).toEqual([KART]);
    });

    test("--fjern .work-map.json: rm av kartet, så list og cat av fila, som er uendret; fila blir alene; exit 0", () => {
      const f = begge();
      expect(kjørMed(f, ["--fjern", "--ja", KART])).toBe(EXIT_OK);
      expect(f.kall).toEqual([RM(KART), LISTE, CAT]);
      expect(filene(f)).toEqual([
        `vil slette gs://${BØTTE}/${KART}`,
        `sletter gs://${BØTTE}/${KART}`,
        `slettet gs://${BØTTE}/${KART}`,
        "Innsatsfila: nevner ingen av de slettede sidene, uendret.",
      ]);
      expect(iBøtta(f)).toEqual([INNSATSFIL]);
      expect(f.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });
  });

  describe("punkt 3: hvor mange navn som venter, likt i --status --json, --status og --synk", () => {
    // Tallet er innsatsene og de tidligere innsatsene i fila en opplasting ved navn ville bygd (steg 2, 4 og 5, uten
    // steg 3) som kopien i bøtta mangler, eller har med et annet navn: hver id én gang, så en ny id telles én gang.
    // Hver tilstand her har sidene like bøtta, så --synk har ingen side å laste opp.
    const ny = (f: any) => (f.efforts.push({ id: "epsilon", name: "Epsilon work", state: "active", pages: [{ id: "plans/epsilon.mdx", role: "plan" }] }), f);
    const nyTidligere = (f: any) => (f.earlier.entries.push({ id: "delta", name: "Delta work", state: "shipped", pages: [{ id: "archive/delta.mdx", role: "plan", source: "map" }] }), f);
    const nyttNavn = (f: any) => ((f.efforts[1].name = "Beta work, renamed"), f);
    const VENTER = (n: number) => `Innsatsfila: ${n} navn venter på en opplasting ved navn: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`;
    const SEND = () => `Send navnene som venter, med: bun scripts/publiser-felles-wiki.ts --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`;

    /** Kjører de tre mot samme start: `publisert` er sidene i bøtta utover SIDER, `lokaleSider` sidene bare wiki-roten har. */
    function tre(lokal: unknown, kopi: unknown | null, publisert: string[], lokaleSider: string[] = []) {
      wiki(lokal);
      for (const s of [...publisert, ...lokaleSider]) skriv(s, `# ${s}\n`);
      const start = { ...sidesInnhold, ...Object.fromEntries(publisert.map((s) => [s, `# ${s}\n`])), ...(kopi === null ? {} : { [INNSATSFIL]: tekst(kopi) }) };
      const json = falsk(start);
      expect(medMd5(json, ["--status", "--json", rot])).toBe(EXIT_OK);
      const status = falsk(start);
      expect(medMd5(status, ["--status", rot])).toBe(EXIT_OK);
      const synk = falsk(start);
      expect(medMd5(synk, ["--synk", rot])).toBe(EXIT_OK);
      return {
        json: JSON.parse(json.ut.join("\n")).innsatsfil,
        statuslinjer: status.ut.filter((l) => l.includes("INNSATSFIL") || l.startsWith("Send ")),
        synklinjer: [...synk.ut, ...synk.feil].filter((l) => l.includes("venter")),
        synkkall: synk.kall.map((a) => (a[1] === "objects" ? "list" : a[1]!)),
      };
    }
    /** Fila er lik bøtta (`uendret`) og `n` navn venter: de tre sier samme tall, og ingen sier noe ved 0. */
    const uendret = (r: ReturnType<typeof tre>, n: number) => {
      expect(r.json).toEqual({ tilstand: "uendret", ventendeNavn: n, grunn: null });
      expect(r.statuslinjer).toEqual(n > 0 ? [`\nINNSATSFIL     ${INNSATSFIL}: uendret, ${n} navn venter på en opplasting ved navn`, SEND()] : [`\nINNSATSFIL     ${INNSATSFIL}: uendret`]);
      expect(r.synklinjer).toEqual(n > 0 ? [`\nINNSATSFIL     ${INNSATSFIL}: uendret, ${n} navn venter på en opplasting ved navn`, VENTER(n)] : []);
      expect(r.synkkall).toEqual(["list", "cat"]);
    };

    test("(a) ingenting nytt: 0, og ingen linje", () => {
      uendret(tre(BASE, BASE, []), 0);
    });

    test("(b) én ny innsats med en publisert side: 1", () => {
      uendret(tre(ny(structuredClone(BASE)), BASE, ["plans/epsilon.mdx"]), 1);
    });

    test("(c) én ny tidligere innsats med en publisert side: 1", () => {
      uendret(tre(nyTidligere(structuredClone(BASE)), BASE, ["archive/delta.mdx"]), 1);
    });

    test("(d) én innsats med nytt navn: 1", () => {
      uendret(tre(nyttNavn(structuredClone(BASE)), BASE, []), 1);
    });

    test("(e) ett nytt navn og én ny innsats: 2 — den nye telles én gang, ikke også som et nytt navn", () => {
      uendret(tre(ny(nyttNavn(structuredClone(BASE))), BASE, ["plans/epsilon.mdx"]), 2);
    });

    test("(f) en ny innsats der ingen side er publisert: steg 5 tar den ut, så den venter ikke: 0", () => {
      uendret(tre(ny(structuredClone(BASE)), BASE, [], ["plans/epsilon.mdx"]), 0);
    });

    test("(g) bøtta har ingen kopi: innsatsfil er null, ingen rad, ingen linje, og synken henter ingenting", () => {
      const r = tre(ny(structuredClone(BASE)), null, ["plans/epsilon.mdx"]);
      expect(r.json).toBeNull();
      expect(r.statuslinjer).toEqual([]);
      expect(r.synklinjer).toEqual([]);
      expect(r.synkkall).toEqual(["list"]);
    });

    test("(h) fila er også endret: synken laster den opp og sier samme tall som statusen", () => {
      const lokal = ny(nyttNavn(structuredClone(BASE)));
      lokal.efforts[0].state = "cooling";
      const r = tre(lokal, BASE, ["plans/epsilon.mdx"]);
      expect(r.json).toEqual({ tilstand: "endret", ventendeNavn: 2, grunn: null });
      expect(r.statuslinjer).toEqual([`\nINNSATSFIL     ${INNSATSFIL}: endret, 2 navn venter på en opplasting ved navn`, SEND()]);
      expect(r.synklinjer).toEqual([`\nINNSATSFIL     ${INNSATSFIL}: endret, 2 navn venter på en opplasting ved navn`, VENTER(2)]);
      expect(r.synkkall).toEqual(["list", "cat", "cp"]);
    });
  });
});

// ── Fiksrunde 2 batch 1 ──────────────────────────────────────────

describe("fiksrunde 2 batch 1: linjene etter --fjern sier bare det kjøringen vet", () => {
  // En --synk tar id-ene fra den lokale fila og navnene fra kopien; en opplasting ved navn tar navnene fra den
  // lokale fila. Rådet på linjene lover derfor ingenting om hva --synk gjør, og testene under kjører rådet.
  /** Som `kjørMed`, med MD5 i listen, så en --synk etter en --fjern ser sidene som like bøtta. */
  function medMd5(f: Falsk, args: string[]): number {
    const md5 = (s: string) => new Bun.CryptoHasher("md5").update(s).digest("base64");
    return kjør(["--bucket", BØTTE, ...args], {
      env: {},
      vars: {},
      gcloud: (a, stdin) => {
        f.kall.push(a);
        if (f.feilPå(a)) return { exitCode: 1, stdout: "", stderr: "ERROR: falsk feil" };
        const url = a.find((x) => x.startsWith("gs://")) ?? "";
        const navn = url.slice(`gs://${BØTTE}/`.length);
        if (a[1] === "objects") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte].map(([name, v]) => ({ name, md5_hash: md5(v) }))), stderr: "" };
        if (a[1] === "cat") return f.bøtte.has(navn) ? { exitCode: 0, stdout: f.bøtte.get(navn)!, stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
        if (a[1] === "cp") {
          f.bøtte.set(navn, new TextDecoder().decode(stdin));
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (a[1] === "rm") return f.bøtte.delete(navn) ? { exitCode: 0, stdout: "", stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
        return { exitCode: 2, stdout: "", stderr: "ukjent kall" };
      },
      spør: () => null,
      ut: (l) => f.ut.push(l),
      feil: (l) => f.feil.push(l),
    });
  }
  const RÅD = RÅD_FJERN;
  const KAN_NEVNE = "så fila i bøtta kan fortsatt nevne de slettede sidene.";
  const FALSK = "ERROR: falsk feil";
  const LINJE = {
    liste: `Innsatsfila: bøtta kunne ikke listes (gcloud storage objects list feilet (exit 1): ${FALSK}), så det er ikke sjekket om en ${INNSATSFIL} der fortsatt nevner de slettede sidene. Har bøtta en: ${RÅD}`,
    cat: `Innsatsfila: kopien kunne ikke hentes (gcloud storage cat feilet (exit 1): ${FALSK}), så det er ikke sjekket om den fortsatt nevner de slettede sidene. ${RÅD}`,
    avvistId: `Innsatsfila: avvist (steg 7: skanneren fant NAVident i efforts[1].id — et funn avviser alltid innsatsfila, også med --tillat-ident), så ingenting er lastet opp, og fila i bøtta kan fortsatt nevne de slettede sidene. ${RÅD}`,
    avvistNavn: `Innsatsfila: avvist (steg 7: skanneren fant NAVident i efforts[1].name — et funn avviser alltid innsatsfila, også med --tillat-ident), så ingenting er lastet opp, og fila i bøtta kan fortsatt nevne de slettede sidene. ${RÅD}`,
    cp: `Innsatsfila: opplastingen feilet (exit 1): ${FALSK}, ${KAN_NEVNE} ${RÅD}`,
    rm: `Innsatsfila: ingen innsats er igjen, men fila kunne ikke slettes (exit 1): ${FALSK}. Finnes den fortsatt, slett den med: bun scripts/publiser-felles-wiki.ts --fjern --bucket ${BØTTE} -- ${INNSATSFIL}`,
  };
  const medId = () => {
    const f = structuredClone(BASE);
    f.efforts[1].id = "z123456";
    return f;
  };
  // Små bokstaver i et navn er ingen NAVident for skanneren; stor bokstav er det.
  const medNavn = () => {
    const f = structuredClone(BASE);
    f.efforts[1].name = "Beta for Z123456";
    return f;
  };
  const oppsummering = (f: Falsk) => f.ut.filter((l) => /^\s*Oppsummering:/.test(l));
  const utenVerdi = (f: Falsk) => {
    for (const l of [...f.ut, ...f.feil]) expect(l).not.toContain("123456");
  };

  /** Hvert utfall av en --fjern som skriver om innsatsfila: bøtta, sidene som slettes, og kallet som feiler. */
  const UTFALL: { navn: string; bøtte: () => Record<string, string>; sider: string[]; feilPå?: (a: string[]) => boolean; kontroll?: () => Record<string, string> }[] = [
    { navn: "liste feiler, bøtte med fila", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }), sider: ["plans/alpha-c.mdx"], feilPå: (a) => a[1] === "objects" },
    { navn: "liste feiler, bøtte uten fila", bøtte: () => sidesInnhold, sider: ["plans/alpha-c.mdx"], feilPå: (a) => a[1] === "objects" },
    { navn: "cat feiler", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }), sider: ["plans/alpha-c.mdx"], feilPå: (a) => a[1] === "cat" },
    { navn: "kopien avvist for en id", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(medId()) }), sider: ["plans/alpha-c.mdx"], kontroll: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }) },
    { navn: "kopien avvist for et navn", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(medNavn()) }), sider: ["plans/alpha-c.mdx"], kontroll: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }) },
    { navn: "cp feiler", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }), sider: ["plans/alpha-c.mdx"], feilPå: (a) => a[1] === "cp" },
    { navn: "rm av fila feiler", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }), sider: SIDER, feilPå: (a) => a[1] === "rm" && a.at(-1) === `gs://${BØTTE}/${INNSATSFIL}` },
    { navn: "lastet opp", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }), sider: ["plans/alpha-c.mdx"] },
    { navn: "fila slettet", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }), sider: SIDER },
    { navn: "nevner ingen av sidene", bøtte: () => ({ ...sidesInnhold, "plans/delta.mdx": "# D\n", [INNSATSFIL]: tekst(BASE) }), sider: ["plans/delta.mdx"] },
    { navn: "kopien ikke versjon 1", bøtte: () => ({ ...sidesInnhold, [INNSATSFIL]: "{ ikke json" }), sider: ["plans/beta.mdx"] },
  ];
  const kjørUtfall = (u: (typeof UTFALL)[number], innhold = u.bøtte()) => {
    const f = falsk(innhold);
    if (u.feilPå) f.feilPå = u.feilPå;
    const exit = kjørMed(f, ["--fjern", "--ja", ...u.sider]);
    return { f, exit };
  };

  describe("hver linje på stderr, med exit og oppsummering som når steget lykkes", () => {
    const forventet: Record<string, string> = {
      "liste feiler, bøtte med fila": LINJE.liste,
      "liste feiler, bøtte uten fila": LINJE.liste,
      "cat feiler": LINJE.cat,
      "kopien avvist for en id": LINJE.avvistId,
      "kopien avvist for et navn": LINJE.avvistNavn,
      "cp feiler": LINJE.cp,
      "rm av fila feiler": LINJE.rm,
    };
    for (const u of UTFALL.filter((x) => x.navn in forventet)) {
      test(u.navn, () => {
        const { f, exit } = kjørUtfall(u);
        const lykkes = falsk(u.kontroll ? u.kontroll() : u.bøtte());
        const exitLykkes = kjørMed(lykkes, ["--fjern", "--ja", ...u.sider]);
        expect(f.feil).toEqual([forventet[u.navn]!]);
        expect(exit).toBe(EXIT_OK);
        expect(exit).toBe(exitLykkes);
        expect(oppsummering(f)).toEqual(oppsummering(lykkes));
        expect(oppsummering(f)).toHaveLength(1);
        expect(f.feil[0]!.startsWith("Feil: sletting av ")).toBe(false);
        utenVerdi(f);
      });
    }
  });

  test("klassen: ingen Innsatsfila-linje fra noe utfall av --fjern lover noe eller sier at fila nevner sidene", () => {
    const linjer: string[] = [];
    const utenLinje: string[] = [];
    for (const u of UTFALL) {
      const { f } = kjørUtfall(u);
      const egne = [...f.ut, ...f.feil].filter((l) => l.includes("Innsatsfila:"));
      if (egne.length === 0) utenLinje.push(u.navn);
      linjer.push(...egne);
    }
    // Hvert utfall over skriver minst én linje, så lista dekker hver gren i funksjonen som skriver.
    expect(utenLinje).toEqual([]);
    expect(linjer.length).toBeGreaterThanOrEqual(UTFALL.length);
    for (const l of linjer) expect([l, /retter|bare|erstatter|nevner fortsatt/i.test(l)]).toEqual([l, false]);
  });

  describe("rådet kjørt: --synk og opplastingen ved navn mot samme bøtte etter --fjern", () => {
    const synkMot = (f: Falsk) => {
      const s = falsk(Object.fromEntries(f.bøtte));
      const exit = medMd5(s, ["--synk", rot]);
      return { s, exit };
    };

    test("(i) kopien avvist for en id, lokal fil uten: --synk erstatter kopien, og den slettede siden er borte", () => {
      wiki();
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(medId()) });
      expect(medMd5(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
      expect(f.feil).toEqual([LINJE.avvistId]);
      const { s, exit } = synkMot(f);
      expect(exit).toBe(EXIT_OK);
      expect(s.ut).toContain(`\nInnsatsfila: lastet opp gs://${BØTTE}/${INNSATSFIL}`);
      const etter = s.bøtte.get(INNSATSFIL)!;
      expect(etter).not.toBe(tekst(medId()));
      expect(etter).not.toContain("plans/alpha-c.mdx");
      expect(etter).not.toContain("123456");
      utenVerdi(s);
    });

    test("(ii) kopien avvist for et navn: --synk avvises og sier hvorfor; opplastingen ved navn med en ren lokal fil erstatter den, med koden i fila avvises også den", () => {
      wiki();
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(medNavn()) });
      expect(medMd5(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
      expect(f.feil).toEqual([LINJE.avvistNavn]);
      const { s, exit } = synkMot(f);
      expect(exit).toBe(EXIT_OK);
      expect(s.ut).toContain(`\nINNSATSFIL     ${INNSATSFIL}: avvist`);
      expect(s.ut).toContain("    avslag: steg 7: skanneren fant NAVident i efforts[1].name — et funn avviser alltid innsatsfila, også med --tillat-ident");
      expect(s.bøtte.get(INNSATSFIL)).toBe(tekst(medNavn()));
      utenVerdi(s);

      // Neste forsøk i rådet: opplastingen ved navn, med en lokal fil som har koden i samme navn.
      wiki(medNavn());
      const skitten = falsk(Object.fromEntries(s.bøtte));
      expect(medMd5(skitten, ["--ja", rot, INNSATSFIL])).toBe(EXIT_AVVIST);
      expect(skitten.bøtte.get(INNSATSFIL)).toBe(tekst(medNavn()));
      utenVerdi(skitten);

      // Og med en ren lokal fil.
      wiki();
      const n = falsk(Object.fromEntries(s.bøtte));
      expect(medMd5(n, ["--ja", rot, INNSATSFIL])).toBe(EXIT_OK);
      expect(n.ut).toContain(`lastet opp gs://${BØTTE}/${INNSATSFIL}\nPoden henter den ved neste poll (~2 min).`);
      const etter = n.bøtte.get(INNSATSFIL)!;
      expect(etter).not.toContain("Z123456");
      expect(etter).not.toContain("plans/alpha-c.mdx");
    });

    test("(iii) wiki-roten uten .efforts.json: --synk sier at fila mangler lokalt, og fila i bøtta er uendret", () => {
      wiki(null);
      const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
      f.feilPå = (a) => a[1] === "cp";
      expect(medMd5(f, ["--fjern", "--ja", "plans/alpha-c.mdx"])).toBe(EXIT_OK);
      expect(f.feil).toEqual([LINJE.cp]);
      // Ingen side endret: statusraden er linjen om fila.
      const { s, exit } = synkMot(f);
      expect(exit).toBe(EXIT_OK);
      expect(s.ut).toContain(`\nINNSATSFIL     ${INNSATSFIL}: mangler-lokalt`);
      expect(s.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
      // En side endret: halen sier det også med ord.
      skriv("plans/beta.mdx", "# endret\n");
      const s2 = falsk(Object.fromEntries(f.bøtte));
      expect(medMd5(s2, ["--synk", rot])).toBe(EXIT_OK);
      expect(s2.ut).toContain(`\nInnsatsfila: bøtta har ${INNSATSFIL}, men wiki-roten har ingen, så ingen innsatsfil er lastet opp.`);
      expect(s2.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });

    test("(iv) cat feiler og den slettede siden er en fila ikke nevner: linjen sier ikke at fila nevner den, og --synk finner fila lik", () => {
      wiki();
      const f = falsk({ ...sidesInnhold, "plans/delta.mdx": "# D\n", [INNSATSFIL]: tekst(BASE) });
      f.feilPå = (a) => a[1] === "cat";
      expect(medMd5(f, ["--fjern", "--ja", "plans/delta.mdx"])).toBe(EXIT_OK);
      expect(f.feil).toEqual([LINJE.cat]);
      expect(f.feil[0]).toContain("så det er ikke sjekket om den fortsatt nevner de slettede sidene.");
      expect(f.feil[0]).not.toMatch(/så den nevner|nevner fortsatt|kan fortsatt nevne/);
      const { s, exit } = synkMot(f);
      expect(exit).toBe(EXIT_OK);
      expect(s.ut).toContain(`\nINNSATSFIL     ${INNSATSFIL}: uendret`);
      expect(s.bøtte.get(INNSATSFIL)).toBe(tekst(BASE));
    });
  });
});

// ── Fiksrunde 2 batch 2 ──────────────────────────────────────────

describe("fiksrunde 2 batch 2: kommandoene om innsatsfila navngir bøtta kjøringen brukte, også når den ikke kom fra --bucket", () => {
  // muninns Fjern- og Publiser-dialoger gir bøtta i FELLES_WIKI_BUCKET og aldri som flagg. En kommando uten bøtta
  // feiler i et skall uten variabelen, eller går til vars-fila sin bøtte, som kan være en annen.
  type Kilde = "miljø" | "vars";
  const BØTTE_FRA: Record<Kilde, string> = { miljø: "miljo-botte", vars: "vars-botte" };
  const PREFIKS = "bun scripts/publiser-felles-wiki.ts ";

  /**
   * Kjører skriptet uten --bucket, med bøtta fra miljøet, fra vars-fila eller ingen steder (`null`), mot en falsk
   * gcloud som godtar hvilken bøtte som helst og skriver ned bøtta hvert kall traff. MD5 i listen, som `medMd5`.
   */
  function kjørFra(f: Falsk, args: string[], kilde: Kilde | null, bøtter: string[]): number {
    const md5 = (s: string) => new Bun.CryptoHasher("md5").update(s).digest("base64");
    return kjør(args, {
      env: kilde === "miljø" ? { FELLES_WIKI_BUCKET: BØTTE_FRA.miljø } : {},
      vars: kilde === "vars" ? { felles_wiki_bucket: BØTTE_FRA.vars } : {},
      gcloud: (a, stdin) => {
        f.kall.push(a);
        const m = /^gs:\/\/([^/]+)\/(.*)$/.exec(a.find((x) => x.startsWith("gs://")) ?? "");
        if (m) bøtter.push(m[1]!);
        const navn = m?.[2] ?? "";
        if (f.feilPå(a)) return { exitCode: 1, stdout: "", stderr: "ERROR: falsk feil" };
        if (a[1] === "objects") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte].map(([name, v]) => ({ name, md5_hash: md5(v) }))), stderr: "" };
        if (a[1] === "cat") return f.bøtte.has(navn) ? { exitCode: 0, stdout: f.bøtte.get(navn)!, stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
        if (a[1] === "cp") {
          f.bøtte.set(navn, new TextDecoder().decode(stdin));
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (a[1] === "rm") return f.bøtte.delete(navn) ? { exitCode: 0, stdout: "", stderr: "" } : { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
        return { exitCode: 2, stdout: "", stderr: "ukjent kall" };
      },
      spør: (s) => {
        f.spurt.push(s);
        return f.svar;
      },
      ut: (l) => f.ut.push(l),
      feil: (l) => f.feil.push(l),
    });
  }

  /** Argumentene i kommandoen linjen slutter med, lest av et ekte skall; plassholderroten byttes med roten først. */
  function argvFraLinje(linje: string): string[] {
    const i = linje.lastIndexOf(PREFIKS);
    expect(i).toBeGreaterThanOrEqual(0);
    const rest = linje.slice(i + PREFIKS.length).replace("/sti/til/wiki-roten", skript.skallsitat(rot));
    const r = Bun.spawnSync(["sh", "-c", `printf '%s\\0' ${rest}`]);
    expect(r.exitCode).toBe(0);
    return new TextDecoder().decode(r.stdout).split("\0").slice(0, -1);
  }

  /** Kjører kommandoen fra linjen mot bøtta etter første kjøring, uten bøtte i miljøet eller vars-fila, og svarer ja. */
  function kjørRådet(linje: string, f: Falsk): { g: Falsk; bøtter: string[]; exit: number } {
    const g = falsk(Object.fromEntries(f.bøtte));
    g.svar = "j";
    const bøtter: string[] = [];
    const exit = kjørFra(g, argvFraLinje(linje), null, bøtter);
    return { g, bøtter, exit };
  }

  const linjeMed = (f: Falsk, start: string) => {
    const l = [...f.ut, ...f.feil].flatMap((x) => x.split("\n")).filter((x) => x.includes(start) && x.includes(PREFIKS));
    expect(l).toHaveLength(1);
    return l[0]!;
  };

  /** Hvert sted som skriver en kommando om innsatsfila, med oppsettet som får det til å skrive den. */
  const STEDER: {
    navn: string;
    start: string;
    oppsett: () => { bøtte: Record<string, string>; args: string[]; feilPå?: (a: string[]) => boolean };
    forventet: (b: string) => string;
    etterpå: (g: Falsk) => void;
  }[] = [
    {
      navn: "en sidekjøring mot en bøtte uten fila: «Første opplasting skjer ved navn»",
      start: "Første opplasting skjer ved navn: ",
      oppsett: () => (wiki(), { bøtte: sidesInnhold, args: [rot, "plans/beta.mdx"] }),
      forventet: (b) => `Første opplasting skjer ved navn: ${PREFIKS}--bucket ${b} -- ${rot} ${INNSATSFIL}`,
      etterpå: (g) => expect(g.bøtte.get(INNSATSFIL)).toBe(tekst(BASE)),
    },
    {
      navn: "en sidekjøring mot en kopi som ikke leses: «Neste forsøk er en opplasting ved navn»",
      start: "Neste forsøk er en opplasting ved navn: ",
      oppsett: () => (wiki(), { bøtte: { ...sidesInnhold, [INNSATSFIL]: "{ ikke json" }, args: [rot, "plans/beta.mdx"] }),
      forventet: (b) => `Neste forsøk er en opplasting ved navn: ${PREFIKS}--bucket ${b} -- ${rot} ${INNSATSFIL}`,
      etterpå: (g) => expect(g.bøtte.get(INNSATSFIL)).toBe(tekst(BASE)),
    },
    {
      navn: "--synk der bare navn venter: «navn venter på en opplasting ved navn»",
      start: "navn venter på en opplasting ved navn: ",
      oppsett: () => {
        wiki(medNy());
        skriv("plans/epsilon.mdx", "# E\n");
        return { bøtte: { ...sidesInnhold, "plans/epsilon.mdx": "# E\n", [INNSATSFIL]: tekst(BASE) }, args: ["--synk", rot] };
      },
      forventet: (b) => `Innsatsfila: 1 navn venter på en opplasting ved navn: ${PREFIKS}--bucket ${b} -- ${rot} ${INNSATSFIL}`,
      etterpå: (g) => expect(g.bøtte.get(INNSATSFIL)).toContain("epsilon"),
    },
    {
      navn: "--status der navn venter: «Send navnene som venter»",
      start: "Send navnene som venter, med: ",
      oppsett: () => {
        wiki(medNy());
        skriv("plans/epsilon.mdx", "# E\n");
        return { bøtte: { ...sidesInnhold, "plans/epsilon.mdx": "# E\n", [INNSATSFIL]: tekst(BASE) }, args: ["--status", rot] };
      },
      forventet: (b) => `Send navnene som venter, med: ${PREFIKS}--bucket ${b} -- ${rot} ${INNSATSFIL}`,
      etterpå: (g) => expect(g.bøtte.get(INNSATSFIL)).toContain("epsilon"),
    },
    {
      navn: "--fjern der kopien ikke kan hentes: rådet «er neste forsøk en opplasting ved navn»",
      start: "er neste forsøk en opplasting ved navn: ",
      oppsett: () => (wiki(), { bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", "plans/alpha-c.mdx"], feilPå: (a) => a[1] === "cat" }),
      forventet: (b) => `er neste forsøk en opplasting ved navn: ${PREFIKS}--bucket ${b} -- /sti/til/wiki-roten ${INNSATSFIL}`,
      etterpå: (g) => expect(g.bøtte.get(INNSATSFIL)).not.toContain("plans/alpha-c.mdx"),
    },
    {
      navn: "--fjern der fila ikke kunne slettes: «slett den med»",
      start: "slett den med: ",
      oppsett: () => ({
        bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) },
        args: ["--fjern", "--ja", ...SIDER],
        feilPå: (a) => a[1] === "rm" && a.at(-1)!.endsWith(`/${INNSATSFIL}`),
      }),
      forventet: (b) => `slett den med: ${PREFIKS}--fjern --bucket ${b} -- ${INNSATSFIL}`,
      etterpå: (g) => expect(g.bøtte.has(INNSATSFIL)).toBe(false),
    },
  ];

  for (const sted of STEDER) {
    for (const kilde of ["miljø", "vars"] as const) {
      test(`${sted.navn}, bøtta fra ${kilde === "miljø" ? "FELLES_WIKI_BUCKET" : "vars-fila"}: kommandoen navngir den, og kjørt uten bøtte i miljøet treffer den samme bøtte`, () => {
        const { bøtte, args, feilPå } = sted.oppsett();
        const f = falsk(bøtte);
        if (feilPå) f.feilPå = feilPå;
        const bøtter: string[] = [];
        expect(kjørFra(f, args, kilde, bøtter)).toBe(EXIT_OK);
        expect(new Set(bøtter)).toEqual(new Set([BØTTE_FRA[kilde]]));
        const linje = linjeMed(f, sted.start);
        const forventet = sted.forventet(BØTTE_FRA[kilde]);
        expect(linje.slice(-forventet.length)).toBe(forventet);

        const r = kjørRådet(linje, f);
        expect(alt(r.g)).not.toContain("ingen gyldig bøtte");
        expect(r.exit).toBe(EXIT_OK);
        expect(r.bøtter.length).toBeGreaterThan(0);
        expect(new Set(r.bøtter)).toEqual(new Set([BØTTE_FRA[kilde]]));
        expect(r.g.kall.some((a) => a[1] === "cp" || a[1] === "rm")).toBe(true);
        sted.etterpå(r.g);
      });
    }
  }

  test("--bucket vinner over miljøet: kommandoen navngir bøtta fra flagget, den kjøringen brukte", () => {
    wiki();
    const f = falsk(sidesInnhold);
    const bøtter: string[] = [];
    expect(kjørFra(f, ["--bucket", BØTTE, rot, "plans/beta.mdx"], "miljø", bøtter)).toBe(EXIT_OK);
    expect(new Set(bøtter)).toEqual(new Set([BØTTE]));
    expect(linjeMed(f, "Første opplasting skjer ved navn: ").endsWith(`--bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`)).toBe(true);
  });

  test("«Synk de endrede med» navngir bøtta når bøtta har innsatsfila (klassepasset: synken kan laste den opp)", () => {
    wiki();
    skriv("plans/beta.mdx", "# endret\n");
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørFra(f, ["--status", rot], "miljø", [])).toBe(EXIT_OK);
    expect(f.ut).toContain(`Synk de endrede med: ${PREFIKS}--synk --bucket ${BØTTE_FRA.miljø} -- ${rot}`);
  });
});

// ── Klassepasset etter fiksrunde 2 ───────────────────────────────

describe("klassepasset: hver linje og kommando om innsatsfila", () => {
  // Regel A: en linje sier bare det kjøringen vet der den skrives. Regel B: hver kommando som kan laste opp,
  // erstatte eller slette fila, er hel, navngir bøtta kjøringen brukte, har ingen skallsyntaks og ingen punktum etter.
  const PREFIKS = "bun scripts/publiser-felles-wiki.ts";
  const PLASS = "/sti/til/wiki-roten";
  const KART = ".work-map.json";
  const GYLDIG_KART =
    '{"kind":"areas","version":1,"aliasert":true,"runAtMs":1765360987654,"windows":{"logDays":45,"jiraDays":60},' +
    '"workWiki":{"name":"test-kode-wiki","runAtMs":1765274587123},"snapshotAt":null,"areas":[],"wholeWiki":[],"pageJira":{},"warnings":[]}\n';
  const RÅD = (b: string) =>
    "Neste steg er en synk fra wiki-roten denne bøtta er publisert fra, som selv skriver om innsatsfila ble lastet opp eller hvorfor ikke: " +
    `${PREFIKS} --synk --bucket ${b} -- ${PLASS} — avviser den fila, er neste forsøk en opplasting ved navn: ${PREFIKS} --bucket ${b} -- ${PLASS} ${INNSATSFIL}`;
  const FALSK = "ERROR: falsk feil";
  const md5 = (s: string) => new Bun.CryptoHasher("md5").update(s).digest("base64");

  type Kilde = { flagg?: string; env?: string; vars?: string };
  /**
   * Kjører skriptet med bøtta fra flagget, miljøet eller vars-fila, mot en falsk gcloud med MD5 i listen som godtar
   * hvilken bøtte som helst og skriver ned bøtta hvert kall traff. `kappløp`: fila slettes av en annen etter `cat`,
   * så `rm` av den svarer som gcloud for et objekt som ikke finnes. Svarer ja på hvert spørsmål.
   */
  function kjørI(f: Falsk, args: string[], kilde: Kilde, bøtter: string[], kappløp = false): number {
    return kjør([...(kilde.flagg ? ["--bucket", kilde.flagg] : []), ...args], {
      env: kilde.env ? { FELLES_WIKI_BUCKET: kilde.env } : {},
      vars: kilde.vars ? { felles_wiki_bucket: kilde.vars } : {},
      gcloud: (a, stdin) => {
        f.kall.push(a);
        const url = a.find((x) => x.startsWith("gs://")) ?? "";
        const m = /^gs:\/\/([^/]+)\/(.*)$/.exec(url);
        if (m) bøtter.push(m[1]!);
        const navn = m?.[2] ?? "";
        if (f.feilPå(a)) return { exitCode: 1, stdout: "", stderr: FALSK };
        if (a[1] === "objects") return { exitCode: 0, stdout: JSON.stringify([...f.bøtte].map(([name, v]) => ({ name, md5_hash: md5(v) }))), stderr: "" };
        if (a[1] === "cat") {
          if (!f.bøtte.has(navn)) return { exitCode: 1, stdout: "", stderr: "ERROR: no URLs matched" };
          const t = f.bøtte.get(navn)!;
          if (kappløp && navn === INNSATSFIL) f.bøtte.delete(navn);
          return { exitCode: 0, stdout: t, stderr: "" };
        }
        if (a[1] === "cp") {
          f.bøtte.set(navn, new TextDecoder().decode(stdin));
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (a[1] === "rm") return f.bøtte.delete(navn) ? { exitCode: 0, stdout: "", stderr: "" } : { exitCode: 1, stdout: "", stderr: `The following URLs matched no objects or files:\n${url}` };
        return { exitCode: 2, stdout: "", stderr: "ukjent kall" };
      },
      spør: (s) => {
        f.spurt.push(s);
        return "j";
      },
      ut: (l) => f.ut.push(l),
      feil: (l) => f.feil.push(l),
    });
  }
  const medNavn = () => {
    const f = structuredClone(BASE);
    f.efforts[1].name = "Beta for Z123456";
    return f;
  };
  const endretLokalt = () => {
    const f = structuredClone(BASE);
    f.efforts[0].state = "cooling";
    return f;
  };
  const venter = () => {
    wiki(medNy());
    skriv("plans/epsilon.mdx", "# E\n");
    return { ...sidesInnhold, "plans/epsilon.mdx": "# E\n", [INNSATSFIL]: tekst(BASE) };
  };

  /** Hver tilstand der en modus skriver en kommando om innsatsfila (eller basens synk-linje), med oppsettet. */
  const TILSTANDER: {
    navn: string;
    oppsett: () => { bøtte: Record<string, string>; args: string[]; feilPå?: (a: string[]) => boolean; kappløp?: boolean };
    /** Statusen har `innsatsfil: null`: synk-linjen er basens, med bøtta bare fra flagget. */
    basens?: true;
  }[] = [
    { navn: "sidekjøring, bøtte uten fila", oppsett: () => (wiki(), { bøtte: sidesInnhold, args: [rot, "plans/beta.mdx"] }) },
    { navn: "sidekjøring, kopi som ikke leses", oppsett: () => (wiki(), { bøtte: { ...sidesInnhold, [INNSATSFIL]: "{ ikke json" }, args: [rot, "plans/beta.mdx"] }) },
    { navn: "sidekjøring, navn venter", oppsett: () => ({ bøtte: venter(), args: [rot, "plans/beta.mdx"] }) },
    { navn: "sidekjøring som navngir kartet", oppsett: () => (wiki(), skriv(KART, GYLDIG_KART), { bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: [rot, "plans/beta.mdx", KART] }) },
    { navn: "navngitt, bøtte med områdekartet", oppsett: () => (wiki(), { bøtte: { ...sidesInnhold, [KART]: "{}\n", [INNSATSFIL]: tekst(BASE) }, args: [rot, INNSATSFIL] }) },
    { navn: "--synk, navn venter", oppsett: () => ({ bøtte: venter(), args: ["--synk", rot] }) },
    {
      navn: "--synk, kopi som ikke leses, en side endret",
      oppsett: () => (wiki(), skriv("plans/beta.mdx", "# endret\n"), { bøtte: { ...sidesInnhold, [INNSATSFIL]: "{ ikke json" }, args: ["--synk", rot] }),
    },
    {
      navn: "--synk --dry-run, kopi som ikke leses, en side endret",
      oppsett: () => (wiki(), skriv("plans/beta.mdx", "# endret\n"), { bøtte: { ...sidesInnhold, [INNSATSFIL]: "{ ikke json" }, args: ["--synk", "--dry-run", rot] }),
    },
    { navn: "--status, navn venter", oppsett: () => ({ bøtte: venter(), args: ["--status", rot] }) },
    { navn: "--status, bare innsatsfila endret", oppsett: () => (wiki(endretLokalt()), { bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--status", rot] }) },
    { navn: "--status, en side endret, bøtte med fila", oppsett: () => (wiki(), skriv("plans/beta.mdx", "# endret\n"), { bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--status", rot] }) },
    {
      navn: "--status, bøtte med fila og kartet, kartet lokalt",
      oppsett: () => (wiki(), skriv(KART, GYLDIG_KART), { bøtte: { ...sidesInnhold, [KART]: "{}\n", [INNSATSFIL]: tekst(BASE) }, args: ["--status", rot] }),
    },
    {
      navn: "--status, en side endret, bøtte uten fila",
      oppsett: () => (wiki(null), skriv("plans/beta.mdx", "# endret\n"), { bøtte: sidesInnhold, args: ["--status", rot] }),
      basens: true,
    },
    { navn: "--fjern, listen feiler", oppsett: () => ({ bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", "plans/alpha-c.mdx"], feilPå: (a) => a[1] === "objects" }) },
    { navn: "--fjern, cat feiler", oppsett: () => ({ bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", "plans/alpha-c.mdx"], feilPå: (a) => a[1] === "cat" }) },
    { navn: "--fjern, kopien avvist", oppsett: () => ({ bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(medNavn()) }, args: ["--fjern", "--ja", "plans/alpha-c.mdx"] }) },
    {
      navn: "--fjern, cp feiler",
      oppsett: () => ({ bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", "plans/alpha-c.mdx"], feilPå: (a) => a[1] === "cp" }),
    },
    {
      navn: "--fjern, rm av fila feiler",
      oppsett: () => ({ bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", ...SIDER], feilPå: (a) => a[1] === "rm" && a.at(-1)!.endsWith(`/${INNSATSFIL}`) }),
    },
    { navn: "--fjern, fila slettet av en annen etter cat", oppsett: () => ({ bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", ...SIDER], kappløp: true }) },
  ];

  /** Hver kommando i hele utdataene: prefikset og hvert ord etter det til en tankestrek eller linjeslutt. */
  const kommandoer = (f: Falsk) => [...[...f.ut, ...f.feil].join("\n").matchAll(/bun scripts\/publiser-felles-wiki\.ts(?: (?!—)\S+)*/g)].map((m) => m[0]);

  /** Argumentene et ekte skall gir kommandoen, uten å bytte noe først, i en mappe der `wiki-rot` finnes som fil. */
  function skallArgv(kmd: string): string[] {
    const mappe = mkdtempSync(path.join(tmpdir(), "felles-skall-"));
    try {
      writeFileSync(path.join(mappe, "wiki-rot"), "x");
      const r = Bun.spawnSync(["sh", "-c", `printf '%s\\0' ${kmd.slice(PREFIKS.length + 1)}`], { cwd: mappe });
      expect([kmd, r.exitCode]).toEqual([kmd, 0]);
      expect([kmd, readFileSync(path.join(mappe, "wiki-rot"), "utf8")]).toEqual([kmd, "x"]);
      return new TextDecoder().decode(r.stdout).split("\0").slice(0, -1);
    } finally {
      rmSync(mappe, { recursive: true, force: true });
    }
  }

  for (const t of TILSTANDER) {
    for (const kilde of ["miljø", "vars"] as const) {
      test(`regel B: ${t.navn}, bøtta fra ${kilde === "miljø" ? "FELLES_WIKI_BUCKET" : "vars-fila"}`, () => {
        const b = kilde === "miljø" ? "miljo-botte" : "vars-botte";
        const { bøtte, args, feilPå, kappløp } = t.oppsett();
        const f = falsk(bøtte);
        if (feilPå) f.feilPå = feilPå;
        const bøtter: string[] = [];
        kjørI(f, args, kilde === "miljø" ? { env: b } : { vars: b }, bøtter, kappløp);
        expect(new Set(bøtter)).toEqual(new Set([b]));
        const kmd = kommandoer(f);
        expect(kmd.length).toBeGreaterThan(0);
        for (const k of kmd) {
          if (t.basens) expect(k).toBe(`${PREFIKS} --synk -- ${rot}`);
          else expect([k, k.includes(` --bucket ${b} `)]).toEqual([k, true]);
          expect([k, /[<>|;&`]|\$\(/.test(k)]).toEqual([k, false]);
          const argv = skallArgv(k);
          expect(argv).toEqual(k.slice(PREFIKS.length + 1).split(" "));
          for (const a of argv) expect([k, a, /[.,;:]$/.test(a)]).toEqual([k, a, false]);
          if (t.basens) continue;
          // Kjørt med en annen bøtte i miljøet: kommandoen treffer bøtta fra første kjøring, eller feiler før gcloud.
          const g = falsk(Object.fromEntries(f.bøtte));
          const igjen: string[] = [];
          const exit = kjørI(g, argv, { env: "annen-botte" }, igjen);
          if (argv.includes(PLASS)) {
            expect([k, exit, g.kall.length]).toEqual([k, EXIT_BRUK, 0]);
          } else {
            expect([k, igjen.length > 0]).toEqual([k, true]);
            expect([k, new Set(igjen)]).toEqual([k, new Set([b])]);
          }
        }
      });
    }
  }

  test("regel B (e): --status med bare innsatsfila endret og bøtta fra miljøet: synk-kommandoen laster fila opp til den bøtta", () => {
    wiki(endretLokalt());
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørI(f, ["--status", rot], { env: "miljo-botte" }, [])).toBe(EXIT_OK);
    const linje = `Synk de endrede med: ${PREFIKS} --synk --bucket miljo-botte -- ${rot}`;
    expect(f.ut).toContain(linje);
    const g = falsk(Object.fromEntries(f.bøtte));
    const bøtter: string[] = [];
    expect(kjørI(g, skallArgv(linje.slice("Synk de endrede med: ".length)), { env: "annen-botte" }, bøtter)).toBe(EXIT_OK);
    expect(new Set(bøtter)).toEqual(new Set(["miljo-botte"]));
    expect(g.kall).toContainEqual(["storage", "cp", "--content-type=application/json; charset=utf-8", "-", `gs://miljo-botte/${INNSATSFIL}`]);
    expect(g.bøtte.get(INNSATSFIL)).toBe(tekst(endretLokalt()));
  });

  test("regel C: --status mot en bøtte uten fila: synk-linjen er basens, med bøtta bare fra flagget", () => {
    wiki(null);
    skriv("plans/beta.mdx", "# endret\n");
    const f = falsk(sidesInnhold);
    expect(kjørI(f, ["--status", rot], { env: "miljo-botte" }, [])).toBe(EXIT_OK);
    expect(f.ut.filter((l) => l.startsWith("Synk de endrede med: "))).toEqual([`Synk de endrede med: ${PREFIKS} --synk -- ${rot}`]);
    const g = falsk(sidesInnhold);
    expect(kjørI(g, ["--status", rot], { flagg: BØTTE, env: "miljo-botte" }, [])).toBe(EXIT_OK);
    expect(g.ut.filter((l) => l.startsWith("Synk de endrede med: "))).toEqual([`Synk de endrede med: ${PREFIKS} --synk --bucket ${BØTTE} -- ${rot}`]);
  });

  describe("regel A (a): hver endret linje, nøyaktig, med bøtta test-botte", () => {
    const LINJER: { navn: string; kjør: () => Falsk; strøm: "ut" | "feil"; linje: () => string }[] = [
      {
        navn: "en sidekjøring, wiki-roten uten fila, bøtta med",
        kjør: () => (wiki(null), kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, [rot, "plans/beta.mdx"])),
        strøm: "ut",
        linje: () => `\nInnsatsfila: bøtta har ${INNSATSFIL}, men wiki-roten har ingen, så ingen innsatsfil er lastet opp.`,
      },
      {
        navn: "en sidekjøring, kopien leses ikke",
        kjør: () => (wiki(), kjørT({ ...sidesInnhold, [INNSATSFIL]: "{ ikke json" }, [rot, "plans/beta.mdx"])),
        strøm: "ut",
        linje: () =>
          `\nInnsatsfila: kopien i bøtta kan ikke leses som versjon 1, så ingen innsatsfil er lastet opp. Neste forsøk er en opplasting ved navn: ${PREFIKS} --bucket ${BØTTE} -- ${rot} ${INNSATSFIL}`,
      },
      {
        navn: "en sidekjøring, opplastingen av fila feiler",
        kjør: () => (wiki(endretLokalt()), kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, [rot, "plans/beta.mdx"], (a) => a[1] === "cp" && a.at(-1)!.endsWith(`/${INNSATSFIL}`))),
        strøm: "feil",
        linje: () => `Innsatsfila: opplastingen feilet (exit 1): ${FALSK} — --status viser om den er endret.`,
      },
      {
        navn: "--fjern, listen feiler",
        kjør: () => kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, ["--fjern", "--ja", "plans/alpha-c.mdx"], (a) => a[1] === "objects"),
        strøm: "feil",
        linje: () =>
          `Innsatsfila: bøtta kunne ikke listes (gcloud storage objects list feilet (exit 1): ${FALSK}), så det er ikke sjekket om en ${INNSATSFIL} der fortsatt nevner de slettede sidene. Har bøtta en: ${RÅD(BØTTE)}`,
      },
      {
        navn: "--fjern, cat feiler",
        kjør: () => kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, ["--fjern", "--ja", "plans/alpha-c.mdx"], (a) => a[1] === "cat"),
        strøm: "feil",
        linje: () => `Innsatsfila: kopien kunne ikke hentes (gcloud storage cat feilet (exit 1): ${FALSK}), så det er ikke sjekket om den fortsatt nevner de slettede sidene. ${RÅD(BØTTE)}`,
      },
      {
        navn: "--fjern, kopien avvist i steg 7",
        kjør: () => kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(medNavn()) }, ["--fjern", "--ja", "plans/alpha-c.mdx"]),
        strøm: "feil",
        linje: () =>
          "Innsatsfila: avvist (steg 7: skanneren fant NAVident i efforts[1].name — et funn avviser alltid innsatsfila, også med --tillat-ident), " +
          `så ingenting er lastet opp, og fila i bøtta kan fortsatt nevne de slettede sidene. ${RÅD(BØTTE)}`,
      },
      {
        navn: "--fjern, cp feiler",
        kjør: () => kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, ["--fjern", "--ja", "plans/alpha-c.mdx"], (a) => a[1] === "cp"),
        strøm: "feil",
        linje: () => `Innsatsfila: opplastingen feilet (exit 1): ${FALSK}, så fila i bøtta kan fortsatt nevne de slettede sidene. ${RÅD(BØTTE)}`,
      },
      {
        navn: "--fjern, rm av fila feiler",
        kjør: () => kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, ["--fjern", "--ja", ...SIDER], (a) => a[1] === "rm" && a.at(-1)!.endsWith(`/${INNSATSFIL}`)),
        strøm: "feil",
        linje: () => `Innsatsfila: ingen innsats er igjen, men fila kunne ikke slettes (exit 1): ${FALSK}. Finnes den fortsatt, slett den med: ${PREFIKS} --fjern --bucket ${BØTTE} -- ${INNSATSFIL}`,
      },
      {
        navn: "en sidekjøring som navngir kartet i en bøtte med fila",
        kjør: () => (wiki(), skriv(KART, GYLDIG_KART), kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, [rot, "plans/beta.mdx", KART])),
        strøm: "ut",
        linje: () => `Fjern innsatsfila med: ${PREFIKS} --fjern --bucket ${BØTTE} -- ${INNSATSFIL}`,
      },
      {
        navn: "--status med kartet lokalt i en bøtte med fila",
        kjør: () => (wiki(), skriv(KART, GYLDIG_KART), kjørT({ ...sidesInnhold, [KART]: "{}\n", [INNSATSFIL]: tekst(BASE) }, ["--status", rot])),
        strøm: "ut",
        linje: () => `Fjern innsatsfila med: ${PREFIKS} --fjern --bucket ${BØTTE} -- ${INNSATSFIL}`,
      },
      {
        navn: "innsatsfila ved navn i en bøtte med kartet",
        kjør: () => (wiki(), kjørT({ ...sidesInnhold, [KART]: "{}\n", [INNSATSFIL]: tekst(BASE) }, ["--ja", rot, INNSATSFIL])),
        strøm: "ut",
        linje: () => `Fjern områdekartet med: ${PREFIKS} --fjern --bucket ${BØTTE} -- ${KART}`,
      },
      {
        navn: "--status med bare innsatsfila endret, bøtta fra flagget",
        kjør: () => (wiki(endretLokalt()), kjørT({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, ["--status", rot])),
        strøm: "ut",
        linje: () => `Synk de endrede med: ${PREFIKS} --synk --bucket ${BØTTE} -- ${rot}`,
      },
    ];
    function kjørT(bøtte: Record<string, string>, args: string[], feilPå?: (a: string[]) => boolean): Falsk {
      const f = falsk(bøtte);
      if (feilPå) f.feilPå = feilPå;
      kjørI(f, args, { flagg: BØTTE }, []);
      return f;
    }
    for (const l of LINJER) {
      test(l.navn, () => {
        const f = l.kjør();
        const strøm = l.strøm === "ut" ? f.ut : f.feil;
        expect(strøm.filter((x) => x === l.linje())).toHaveLength(1);
        for (const x of [...f.ut, ...f.feil]) expect(x).not.toContain("123456");
      });
    }
  });

  test("regel A (c): ingen Innsatsfila-linje på stderr fra noe utfall av --fjern sier hva fila i bøtta er; stdout har bare suksesslinjene", () => {
    const fjern = TILSTANDER.filter((t) => t.navn.startsWith("--fjern"));
    const andre: { bøtte: Record<string, string>; args: string[] }[] = [
      { bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", "plans/alpha-c.mdx"] },
      { bøtte: { ...sidesInnhold, [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", ...SIDER] },
      { bøtte: { ...sidesInnhold, "plans/delta.mdx": "# D\n", [INNSATSFIL]: tekst(BASE) }, args: ["--fjern", "--ja", "plans/delta.mdx"] },
      { bøtte: { ...sidesInnhold, [INNSATSFIL]: "{ ikke json" }, args: ["--fjern", "--ja", "plans/beta.mdx"] },
    ];
    // Suksesslinjene på stdout, ved navn: de sier hva et kall som lyktes, gjorde, eller at ingen skriving ble sendt.
    const SUKSESS = [
      `Innsatsfila: ingen innsats er igjen, så gs://${BØTTE}/${INNSATSFIL} er slettet.`,
      `Innsatsfila: gs://${BØTTE}/${INNSATSFIL} er lastet opp uten de slettede sidene.`,
      "Innsatsfila: nevner ingen av de slettede sidene, uendret.",
      "Innsatsfila: kopien i bøtta kan ikke leses som versjon 1 og er latt være som den er.",
    ];
    const feil: string[] = [];
    const ut: string[] = [];
    for (const o of [...fjern.map((t) => t.oppsett()), ...andre] as { bøtte: Record<string, string>; args: string[]; feilPå?: (a: string[]) => boolean; kappløp?: boolean }[]) {
      const f = falsk(o.bøtte);
      if (o.feilPå) f.feilPå = o.feilPå;
      kjørI(f, o.args, { flagg: BØTTE }, [], o.kappløp);
      feil.push(...f.feil.filter((l) => l.includes("Innsatsfila:")));
      ut.push(...f.ut.filter((l) => l.includes("Innsatsfila:")));
    }
    expect(feil.length).toBeGreaterThanOrEqual(fjern.length);
    for (const l of feil) expect([l, /uendret|er slettet|retter|bare|erstatter|nevner fortsatt/i.test(l)]).toEqual([l, false]);
    expect([...new Set(ut)].sort()).toEqual([...SUKSESS].sort());
  });

  test("regel A (d): fila slettet av en annen etter cat, så rm finner ingenting: linjen sier ingenting om hva fila er", () => {
    const f = falsk({ ...sidesInnhold, [INNSATSFIL]: tekst(BASE) });
    expect(kjørI(f, ["--fjern", "--ja", ...SIDER], { flagg: BØTTE }, [], true)).toBe(EXIT_OK);
    expect(f.bøtte.has(INNSATSFIL)).toBe(false);
    expect(f.feil).toEqual([
      `Innsatsfila: ingen innsats er igjen, men fila kunne ikke slettes (exit 1): gs://${BØTTE}/${INNSATSFIL}. Finnes den fortsatt, slett den med: ${PREFIKS} --fjern --bucket ${BØTTE} -- ${INNSATSFIL}`,
    ]);
    expect(f.feil[0]).not.toMatch(/uendret|er slettet/);
  });
});
