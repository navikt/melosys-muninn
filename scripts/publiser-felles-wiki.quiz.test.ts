// Quizbanken `.quiz/<navn>.md` på rotnivå (plan muninn-fag-quiz, P5): stien
// slippes inn i samme form som muninns speil (muninn #984), bankfilene skannes
// som sider, men page-reglene som ville slått feil ut (culled-merket,
// datafiler, bildeadvarsel, leseradresse) gjelder ikke, og --status, --synk og
// --fjern følger dem. CLI-testene kjører skriptet mot en falsk `gcloud` først
// på PATH, som i publiser-felles-wiki.omradekart.test.ts. Ingen test her når Google.
//
// Alt innhold er SYNTETISK: numrene bygges fra kontrollsifferalgoritmen, og
// spørsmålene er oppdiktet.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { erBankfil, sjekkSti, vurderFil } from "./publiser-felles-wiki.ts";

const SKRIPT = path.join(import.meta.dir, "publiser-felles-wiki.ts");
const BANK = ".quiz/oppdiktet.md";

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

/** En bankfil i formen huginn-nav skriver: overskrift, ett ```quiz-kort per spørsmål. */
const bankfil = (ekstra = "") => `# Quiz: oppdiktet emne

Spørsmål om et oppdiktet regelverk.

## oppdiktet-1

\`\`\`quiz
id: oppdiktet-1
topic: Oppdiktet emne
audience: fag
question: "Hvilken frist gjelder i det oppdiktede regelverket?"
options:
  - text: "Seks uker"
    right: true
  - text: "Tre uker"
    note: "Den generelle hovedregelen, ikke denne."
explanation: |
  Oppdiktet forklaring.${ekstra}
\`\`\`
`;

let tmp: string;
let rot: string;
let falsk: string;

const LISTE_TS = `
import { existsSync, readFileSync } from "node:fs";
const [fil, url, format] = process.argv.slice(2);
const data = existsSync(fil) ? JSON.parse(readFileSync(fil, "utf8")) : [];
const rekursiv = url.endsWith("/**");
const ut = data
  .filter((x) => rekursiv || !x.name.includes("/"))
  .map((x) => {
    const y = { ...x };
    if (!/noncurrent_time/.test(format ?? "")) delete y.noncurrent_time;
    if (!/md5_hash/.test(format ?? "")) delete y.md5_hash;
    return y;
  });
console.log(JSON.stringify(ut));
`;

const FALSK_GCLOUD = `#!/bin/bash
d="$FAKE_GCLOUD_DIR"
n=$(( $(cat "$d/n" 2>/dev/null || echo 0) + 1 )); echo $n > "$d/n"
printf '%s\\n' "$@" > "$d/kall-$n.args"
if [ "$1 $2 $3" = "storage objects list" ]; then
  exec bun "$d/../liste.ts" "$d/liste.json" "$4" "$5"
fi
for a in "$@"; do if [ "$a" = "-" ]; then cat > "$d/kall-$n.stdin"; fi; done
exit 0
`;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "felles-wiki-quiz-"));
  rot = path.join(tmp, "wiki");
  falsk = path.join(tmp, "falsk");
  mkdirSync(rot);
  mkdirSync(path.join(tmp, "bin"));
  mkdirSync(falsk);
  writeFileSync(path.join(tmp, "bin", "gcloud"), FALSK_GCLOUD);
  writeFileSync(path.join(tmp, "liste.ts"), LISTE_TS);
  chmodSync(path.join(tmp, "bin", "gcloud"), 0o755);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function skriv(rel: string, innhold: string): string {
  const abs = path.join(rot, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, innhold);
  return abs;
}
const md5 = (s: string | Uint8Array) => createHash("md5").update(s).digest("base64");

function bøtte(objekter: Record<string, string>): void {
  writeFileSync(path.join(falsk, "liste.json"), JSON.stringify(Object.entries(objekter).map(([name, innhold]) => ({ name, md5_hash: md5(innhold) }))));
}
function kjør(args: string[]) {
  const r = Bun.spawnSync(["bun", SKRIPT, ...args], {
    env: { ...process.env, PATH: `${path.join(tmp, "bin")}:${process.env.PATH}`, FAKE_GCLOUD_DIR: falsk, FELLES_WIKI_BUCKET: "felles-test" },
  });
  return { kode: r.exitCode, stdout: r.stdout.toString(), ut: r.stdout.toString() + r.stderr.toString() };
}
function opplastinger(): { args: string[]; stdin: string | null }[] {
  const n = existsSync(path.join(falsk, "n")) ? Number(readFileSync(path.join(falsk, "n"), "utf8")) : 0;
  const ut = [];
  for (let i = 1; i <= n; i++) {
    const args = readFileSync(path.join(falsk, `kall-${i}.args`), "utf8").split("\n").slice(0, -1);
    const s = path.join(falsk, `kall-${i}.stdin`);
    if (args[1] === "cp") ut.push({ args, stdin: existsSync(s) ? readFileSync(s, "utf8") : null });
  }
  return ut;
}

describe("sti", () => {
  test("en bankfil rett under .quiz/ på rotnivå slippes inn", () => {
    for (const rel of [BANK, ".quiz/Lovvalg-SED.md", ".quiz/æøå.md"]) {
      expect(sjekkSti(rel)).toBeNull();
      expect(erBankfil(rel)).toBe(true);
    }
  });

  test.each([
    [".quiz/sub/x.md", "quizbanken har ingen mapper i .quiz/ — en bankfil ligger rett under .quiz/"],
    [".quiz/x.txt", "en bankfil i .quiz/ må slutte på «.md» med små bokstaver"],
    [".quiz/x.MD", "en bankfil i .quiz/ må slutte på «.md» med små bokstaver"],
    [".quiz/x.mdx", "en bankfil i .quiz/ må slutte på «.md» med små bokstaver"],
    [".quiz/.x.md", "skjult fil eller mappe"],
    ["sub/.quiz/x.md", "quizbanken publiseres bare fra .quiz/ på rotnivå"],
    [".quiz", "skjult fil eller mappe"],
    [".Quiz/x.md", "skjult fil eller mappe"],
    [".quizz/x.md", "skjult fil eller mappe"],
  ])("%s avvises", (rel, grunn) => {
    expect(sjekkSti(rel)).toBe(grunn);
    expect(erBankfil(rel)).toBe(false);
  });

  test("en vanlig side er ingen bankfil", () => {
    expect(erBankfil("quiz/x.md")).toBe(false);
    expect(sjekkSti("quiz/x.md")).toBeNull();
  });
});

describe("skanning", () => {
  test("et fødselsnummer i en bankfil avvises som i en side", () => {
    const v = vurderFil(skriv(BANK, bankfil(` Nummeret ${FNR} er oppdiktet.`)), BANK, false);
    expect(v.avslag).toEqual([`${BANK}:18: fødselsnummer *********${FNR.slice(-2)}`]);
  });

  test("en NAVident i en bankfil avvises uten --tillat-ident og er en advarsel med", () => {
    const tekst = bankfil(" Spurt av Z990123.");
    expect(vurderFil(skriv(BANK, tekst), BANK, false).avslag).toEqual([`${BANK}:18: NAVident *****23 (bruk --tillat-ident hvis dette er med vilje)`]);
    const med = vurderFil(skriv(BANK, tekst), BANK, true);
    expect(med.avslag).toEqual([]);
    expect(med.advarsler).toEqual([`${BANK}:18: NAVident *****23 (tillatt med --tillat-ident)`]);
  });

  test("et fødselsnummer i filnavnet til en bankfil avvises", () => {
    const rel = `.quiz/${FNR}.md`;
    expect(vurderFil(skriv(rel, bankfil()), rel, false).avslag).toContain(`filnavnet har fødselsnummer *********${FNR.slice(-2)}`);
  });

  test("en bankfil over muninns banklesergrense på 1 000 000 byte avvises, en på grensen slippes inn", () => {
    // QUIZ_BANK_FILE_MAX_BYTES i muninn src/wiki/quiz/read.ts: speilet tar opptil
    // 2 MiB, men bankleseren hopper over en større fil enn dette.
    const fyll = (n: number) => bankfil() + "x".repeat(n - Buffer.byteLength(bankfil()));
    const over = vurderFil(skriv(BANK, fyll(1_000_001)), BANK, false);
    expect(over.avslag).toEqual(["bankfilen er større enn 1000000 byte, og quizen på poden ville ikke lest et eneste spørsmål fra den"]);
    expect(vurderFil(skriv(BANK, fyll(1_000_000)), BANK, false).avslag).toEqual([]);
    // En side har fortsatt speilets grense på 2 MiB.
    expect(vurderFil(skriv("side.md", `# Side\n${"x".repeat(1_000_001)}`), "side.md", false).avslag).toEqual([]);
  });

  test("culled-merket og bildeadvarselen gjelder ikke en bankfil, men en side", () => {
    const tekst = `---\nsignal: none\n---\n${bankfil()}\n![bilde](a.png)\n`;
    const bank = vurderFil(skriv(BANK, tekst), BANK, false);
    expect(bank.avslag).toEqual([]);
    expect(bank.advarsler).toEqual([]);
    const side = vurderFil(skriv("side.md", tekst), "side.md", false);
    expect(side.avslag).toEqual(["siden er culled (`signal: none` eller wiki-signal=none)"]);
    expect(side.advarsler).toHaveLength(1);
  });
});

describe("publisering, --status, --synk og --fjern", () => {
  test("en tørrkjøring godtar bankfilen og siden, gir bare siden en adresse, og en Query i banken drar ikke med en datafil", () => {
    // Utenfor kodeblokken, der en side ville lest den.
    skriv(BANK, `${bankfil()}\n<Query csv="d.csv" />\n`);
    skriv("d.csv", "a,b\n1,2\n");
    skriv("side.md", "# Side\n");
    const r = kjør(["--dry-run", rot, BANK, "side.md"]);
    expect(r.kode).toBe(0);
    expect(r.ut).toMatch(/OK +\.quiz\/oppdiktet\.md/);
    expect(r.ut).toContain(`vil laste opp gs://felles-test/${BANK}`);
    expect(r.ut).not.toContain("d.csv");
    expect(r.ut).toContain("relPath=side.md");
    expect(r.ut).not.toContain("relPath=.quiz");
    expect(r.ut).toContain("Oppsummering: 2 klar(e), 0 avvist.");
  });

  test("en tørrkjøring avviser de tre formene utenfor banken", () => {
    for (const rel of [".quiz/sub/x.md", ".quiz/x.txt", "sub/.quiz/x.md"]) skriv(rel, bankfil());
    const r = kjør(["--dry-run", rot, ".quiz/sub/x.md", ".quiz/x.txt", "sub/.quiz/x.md"]);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("Oppsummering: 0 klar(e), 3 avvist.");
  });

  test("--status følger en bankfil i bøtta, og en slettet lokalt mangler lokalt", () => {
    skriv(BANK, bankfil());
    skriv("side.md", "# Side\n");
    bøtte({ [BANK]: bankfil(), ".quiz/borte.md": "x", "side.md": "# Side\n" });
    const data = JSON.parse(kjør(["--status", "--json", rot]).stdout);
    expect(data.sider.map((s: { relPath: string; tilstand: string }) => [s.relPath, s.tilstand])).toEqual([
      [".quiz/borte.md", "mangler-lokalt"],
      [BANK, "uendret"],
      ["side.md", "uendret"],
    ]);
  });

  test("en endret bankfil gjør ikke en foreldreløs datafil bare mulig foreldreløs", () => {
    skriv(BANK, bankfil(" Ny tekst."));
    skriv("side.md", "# Side\n");
    bøtte({ [BANK]: bankfil(), "side.md": "# Side\n", "gammel.csv": "a,b\n1,2\n" });
    const data = JSON.parse(kjør(["--status", "--json", rot]).stdout);
    expect(data.sider.find((s: { relPath: string }) => s.relPath === BANK).tilstand).toBe("endret");
    expect(data.foreldreløse).toEqual(["gammel.csv"]);
    expect(data.muligensForeldreløse).toEqual([]);
  });

  test("--synk laster opp en endret bankfil som markdown, byte for byte", () => {
    const tekst = bankfil(" Ny tekst.");
    skriv(BANK, tekst);
    bøtte({ [BANK]: bankfil() });
    const r = kjør(["--synk", rot]);
    expect(r.kode).toBe(0);
    const opp = opplastinger();
    expect(opp.map((k) => k.args.at(-1))).toEqual([`gs://felles-test/${BANK}`]);
    expect(opp[0]!.args).toContain("--content-type=text/markdown; charset=utf-8");
    expect(opp[0]!.stdin).toBe(tekst);
    expect(r.ut).not.toContain("relPath=.quiz");
  });

  test("--fjern godtar en bankfil uten rådet om datafiler", () => {
    const f = kjør(["--fjern", "--dry-run", BANK]);
    expect(f.kode).toBe(0);
    expect(f.ut).toContain(`vil slette gs://felles-test/${BANK}`);
    expect(f.ut).not.toContain("datafilene en side viser");
  });
});
