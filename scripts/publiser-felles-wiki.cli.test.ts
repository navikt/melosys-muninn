// Kjører skriptet som en egen prosess med en falsk `gcloud` først på PATH.
// Den falske skriver ned argumentene og det den fikk på stdin, svarer på
// `storage objects list` fra en fil, og feiler på destinasjoner testen ber om.
// Listingen etterligner gcloud: en bar `gs://bøtte` blir `gs://bøtte/*` og gir
// bare toppnivået, bare `gs://bøtte/**` gir navn i mapper, og `noncurrent_time`
// kommer bare med når --format ber om feltet. Ingen test her når Google.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SKRIPT = path.join(import.meta.dir, "publiser-felles-wiki.ts");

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

const LISTE_TS = `
import { existsSync, readFileSync } from "node:fs";
const [fil, url, format] = process.argv.slice(2);
const data = existsSync(fil) ? JSON.parse(readFileSync(fil, "utf8")) : [];
if (!Array.isArray(data)) { console.log(JSON.stringify(data)); process.exit(0); }
const rekursiv = url.endsWith("/**");
const medVersjon = /noncurrent_time/.test(format ?? "");
const ut = data
  .filter((x) => rekursiv || typeof x?.name !== "string" || !x.name.includes("/"))
  .map((x) => { if (x && typeof x === "object" && !medVersjon) { const { noncurrent_time, ...rest } = x; return rest; } return x; });
console.log(JSON.stringify(ut));
`;

const FALSK_GCLOUD = `#!/bin/bash
d="$FAKE_GCLOUD_DIR"
n=$(( $(cat "$d/n" 2>/dev/null || echo 0) + 1 )); echo $n > "$d/n"
printf '%s\\n' "$@" > "$d/kall-$n.args"
if [ "$1 $2 $3" = "storage objects list" ]; then
  if [ -f "$d/liste-feil" ]; then if [ -f "$d/feilmelding" ]; then cat "$d/feilmelding" >&2; else echo "falsk listefeil" >&2; fi; exit 1; fi
  exec bun "$d/../liste.ts" "$d/liste.json" "$4" "$5"
fi
last="\${@: -1}"
for a in "$@"; do if [ "$a" = "-" ]; then cat > "$d/kall-$n.stdin"; fi; done
if [ -f "$d/feil" ] && grep -qxF -- "$last" "$d/feil"; then
  if [ -f "$d/feilmelding" ]; then cat "$d/feilmelding" >&2; else echo "ERROR: falsk feil for $last" >&2; fi
  exit 1
fi
exit 0
`;

let tmp: string;
let rot: string;
let falsk: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "felles-wiki-cli-"));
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

/**
 * Om filsystemet under tmpdir() regner NFC- og NFD-stavingen av et navn som én
 * fil (APFS gjør det, ext4 gjør det ikke). Der det ikke gjør det, finnes ikke
 * en fil som er oppgitt eller vist i NFD når bare NFC-stavingen ligger på disk.
 */
const normaliserendeFs = (() => {
  const d = mkdtempSync(path.join(tmpdir(), "nfc-sonde-"));
  try {
    writeFileSync(path.join(d, "\u00e5"), "");
    return existsSync(path.join(d, "a\u030a"));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
})();

function kjør(args: string[], env: Record<string, string> = {}, stdin = "") {
  const r = Bun.spawnSync(["bun", SKRIPT, ...args], {
    env: { ...process.env, PATH: `${path.join(tmp, "bin")}:${process.env.PATH}`, FAKE_GCLOUD_DIR: falsk, FELLES_WIKI_BUCKET: "felles-test", ...env },
    stdin: new TextEncoder().encode(stdin),
  });
  return { kode: r.exitCode, ut: r.stdout.toString() + r.stderr.toString() };
}

interface Kall {
  args: string[];
  stdin: Buffer | null;
}
function kall(): Kall[] {
  const ut: Kall[] = [];
  const n = existsSync(path.join(falsk, "n")) ? Number(readFileSync(path.join(falsk, "n"), "utf8")) : 0;
  for (let i = 1; i <= n; i++) {
    const args = readFileSync(path.join(falsk, `kall-${i}.args`), "utf8").split("\n").slice(0, -1);
    const s = path.join(falsk, `kall-${i}.stdin`);
    ut.push({ args, stdin: existsSync(s) ? readFileSync(s) : null });
  }
  return ut;
}
const opplastinger = () => kall().filter((k) => k.args[0] === "storage" && k.args[1] === "cp");
const destinasjoner = () => opplastinger().map((k) => k.args.at(-1));

describe("opplasting", () => {
  test("laster opp nøyaktig de skannede byteene via stdin, ikke fra en lokal sti", () => {
    skriv("a.md", "# Ren side\n");
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(0);
    const [k] = opplastinger();
    expect(k!.args).toContain("-");
    expect(k!.args.some((a) => a.startsWith(rot))).toBe(false);
    expect(k!.args.at(-1)).toBe("gs://felles-test/a.md");
    expect(k!.stdin?.toString()).toBe("# Ren side\n");
  });

  test("relPath med jokertegn avvises og lastes ikke opp", () => {
    skriv("a[1].md", "# Ren side\n");
    skriv("a1.md", `# Uskannet søsken ${FNR}\n`);
    const r = kjør([rot, "a[1].md"]);
    expect(r.kode).toBe(1);
    expect(opplastinger()).toEqual([]);
  });

  test("en feilet opplasting stopper ikke resten, og gir exit 3 med oppsummering", () => {
    skriv("a.md", "# A\n");
    skriv("b.md", "# B\n");
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/a.md\n");
    const r = kjør([rot, "a.md", "b.md"]);
    expect(r.kode).toBe(3);
    expect(destinasjoner()).toEqual(["gs://felles-test/a.md", "gs://felles-test/b.md"]);
    expect(r.ut).toMatch(/1 lastet opp/);
    expect(r.ut).toMatch(/1 feilet/);
  });

  test("objektnavnet NFC-normaliseres", () => {
    const nfd = "cafe\u0301.md";
    skriv(nfd, "# Kafé\n");
    expect(kjør([rot, nfd]).kode).toBe(0);
    expect(destinasjoner()).toEqual([`gs://felles-test/${"café.md".normalize("NFC")}`]);
  });

  test("navn som kolliderer med et annet eksisterende objekt under små bokstaver avvises", () => {
    skriv("plans/a.md", "# A\n");
    writeFileSync(path.join(falsk, "liste.json"), JSON.stringify([{ name: "Plans/A.md" }]));
    const r = kjør([rot, "plans/a.md"]);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("--fjern");
    expect(opplastinger()).toEqual([]);

    // Samme navn som det eksisterende er en vanlig overskriving.
    writeFileSync(path.join(falsk, "liste.json"), JSON.stringify([{ name: "plans/a.md" }]));
    expect(kjør([rot, "plans/a.md"]).kode).toBe(0);
    expect(destinasjoner()).toEqual(["gs://felles-test/plans/a.md"]);
  });

  test("en ikke-gjeldende versjon er ikke en kollisjon — speilet ser bare levende objekter", () => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "liste.json"), JSON.stringify([{ name: "A.md", noncurrent_time: "2026-09-01T00:00:00Z" }]));
    expect(kjør([rot, "a.md"]).kode).toBe(0);
    expect(destinasjoner()).toEqual(["gs://felles-test/a.md"]);
  });

  test("feiler listingen, avvises hele kjøringen med exit 2 og ingen opplasting", () => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "liste-feil"), "");
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(2);
    expect(opplastinger()).toEqual([]);
  });

  test.each([
    ["en oppføring uten name", [{ name: "a.md" }, { navn: "b.md" }]],
    ["name som ikke er tekst", [{ name: 5 }]],
    ["null i listen", [null]],
  ])("objektliste med uventet form (%s) gir exit 2 og ingen opplasting", (_navn, liste) => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "liste.json"), JSON.stringify(liste));
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(2);
    expect(opplastinger()).toEqual([]);
  });

  test("symlenke inne i roten avvises", () => {
    skriv("ekte.md", "# Ekte\n");
    symlinkSync(path.join(rot, "ekte.md"), path.join(rot, "lenke.md"));
    const r = kjør([rot, "lenke.md"]);
    expect(r.kode).toBe(1);
    expect(opplastinger()).toEqual([]);
  });

  test("en mappe som er en symlenke avvises", () => {
    skriv("ekte/a.md", "# Ekte\n");
    symlinkSync(path.join(rot, "ekte"), path.join(rot, "lenkemappe"));
    const r = kjør([rot, "lenkemappe/a.md"]);
    expect(r.kode).toBe(1);
    expect(opplastinger()).toEqual([]);
  });

  test("bilder en side viser, lastes ikke opp", () => {
    skriv("side.md", "# Side\n\n![fig](bilde.png)\n");
    skriv("bilde.png", "ikke egentlig png");
    expect(kjør([rot, "side.md"]).kode).toBe(0);
    expect(destinasjoner()).toEqual(["gs://felles-test/side.md"]);
  });
});

describe("maskering", () => {
  test("et fødselsnummer i filnavnet skrives aldri ut, og filen avvises", () => {
    const rel = `sak-${FNR}.md`;
    skriv(rel, "# Ren tekst\n");
    const r = kjør([rot, rel]);
    expect(r.kode).toBe(1);
    expect(r.ut).not.toContain(FNR);
    expect(r.ut).not.toContain(FNR.slice(0, 6));
    expect(opplastinger()).toEqual([]);
  });
});

describe("maskering av stier sluppet gjennom med --tillat-ident", () => {
  const rel = "notat-Z990123.md";
  test("tørrkjøring: verken opplastingslinjen eller adressen viser stien", () => {
    skriv(rel, "# Notat\n");
    const r = kjør(["--dry-run", "--tillat-ident", rot, rel]);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("wiki?wiki=melosys-felles&relPath=[skjult sti");
    expect(r.ut).not.toContain("Z990123");
  });
  test("ekte publisering: opplastingen skjer, men stien vises aldri", () => {
    skriv(rel, "# Notat\n");
    const r = kjør(["--tillat-ident", rot, rel]);
    expect(r.kode).toBe(0);
    expect(destinasjoner()).toEqual([`gs://felles-test/${rel}`]);
    expect(r.ut).not.toContain("Z990123");
  });
  test("en feilet opplasting viser gcloud sin feilmelding med stien maskert", () => {
    skriv(rel, "# Notat\n");
    writeFileSync(path.join(falsk, "feil"), `gs://felles-test/${rel}\n`);
    const r = kjør(["--tillat-ident", rot, rel]);
    expect(r.kode).toBe(3);
    expect(r.ut).toContain("ERROR: falsk feil for gs://felles-test/[skjult sti");
    expect(r.ut).not.toContain("Z990123");
  });
  test("en feilmelding med et annet funn enn objektnavnet skjules helt", () => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/a.md\n");
    writeFileSync(path.join(falsk, "feilmelding"), "ERROR: 403 for Z991111 on gs://felles-test/a.md\n");
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(3);
    expect(r.ut).toContain("[feilmeldingen er skjult: inneholder NAVident]");
    expect(r.ut).not.toContain("Z991111");
  });
});

// Teksten gcloud skrev da innloggingen gikk ut (2026-09-30); siste linje sier
// ingenting om årsaken.
const UTLØPT_INNLOGGING = `ERROR: (gcloud.storage.objects.list) There was a problem refreshing your current auth tokens: Reauthentication failed. cannot prompt during non-interactive execution.
Please run:

  $ gcloud auth login

to obtain new credentials.

If you have already logged in with a different account, run:

  $ gcloud config set account ACCOUNT

to select an already authenticated account to use.
`;

// De andre formene gcloud skriver (googlecloudsdk/core/credentials, exceptions.py
// og store.py): ingen aktiv konto, manglende legitimasjon for kontoen (uten
// config set account), og ADC, som ber om en annen kommando.
const INGEN_AKTIV_KONTO = UTLØPT_INNLOGGING.replace("objects.list", "cp").replace(
  "There was a problem refreshing your current auth tokens: Reauthentication failed. cannot prompt during non-interactive execution.",
  "You do not currently have an active account selected.",
);
const MANGLER_LEGITIMASJON = `ERROR: (gcloud.storage.cp) Your current active account [kurator@example.com] does not have any valid credentials
Please run:

  $ gcloud auth login

to obtain new credentials.

For service account, please activate it first:

  $ gcloud auth activate-service-account ACCOUNT
`;
const ADC = `ERROR: (gcloud.storage.cp) There was a problem refreshing your current auth tokens: invalid_grant
Please run:

  $ gcloud auth application-default login

to obtain new credentials.
`;
const HINT = "gcloud ber om innlogging: kjør `gcloud auth login`, eller velg riktig konto med `gcloud config set account`, og prøv igjen";

describe("utløpt gcloud-innlogging", () => {
  test("en listefeil ber om gcloud auth login i stedet for å vise halen av meldingen", () => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "liste-feil"), "");
    writeFileSync(path.join(falsk, "feilmelding"), UTLØPT_INNLOGGING);
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(2);
    expect(r.ut).toContain(HINT);
    expect(r.ut).not.toContain("to select an already authenticated account");
    expect(opplastinger()).toEqual([]);
  });
  test("en feilet opplasting med utløpt innlogging ber om gcloud auth login", () => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/a.md\n");
    writeFileSync(path.join(falsk, "feilmelding"), UTLØPT_INNLOGGING.replace("objects.list", "cp"));
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(3);
    expect(r.ut).toContain(HINT);
    expect(r.ut).not.toContain("to select an already authenticated account");
  });
  test("--fjern med utløpt innlogging ber om gcloud auth login", () => {
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/a.md\n");
    writeFileSync(path.join(falsk, "feilmelding"), UTLØPT_INNLOGGING.replace("objects.list", "rm"));
    const r = kjør(["--fjern", "--ja", "a.md"]);
    expect(r.kode).toBe(3);
    expect(r.ut).toContain(HINT);
    expect(r.ut).not.toContain("to select an already authenticated account");
  });
  test("listefeilen viser hele hintet foran listefeilens egen forklaring", () => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "liste-feil"), "");
    writeFileSync(path.join(falsk, "feilmelding"), UTLØPT_INNLOGGING);
    const r = kjør([rot, "a.md"]);
    expect(r.ut).toContain(`feilet (exit 1): ${HINT} — uten objektlisten`);
  });
  test.each([
    ["ingen aktiv konto", INGEN_AKTIV_KONTO],
    ["manglende legitimasjon, uten config set account", MANGLER_LEGITIMASJON],
  ])("%s gir samme hint", (_navn, melding) => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/a.md\n");
    writeFileSync(path.join(falsk, "feilmelding"), melding);
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(3);
    expect(r.ut).toContain(HINT);
  });
  test("ADC ber om en annen kommando og gir ikke hintet", () => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/a.md\n");
    writeFileSync(path.join(falsk, "feilmelding"), ADC);
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(3);
    expect(r.ut).not.toContain(HINT);
    expect(r.ut).toContain("to obtain new credentials.");
  });
  test("en feil som nevner auth uten gcloud sin innloggingsinstruks vises som før", () => {
    skriv("a.md", "# A\n");
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/a.md\n");
    writeFileSync(path.join(falsk, "feilmelding"), "ERROR: (gcloud.storage.cp) OAuth transport error: run gcloud auth list to check\nHTTPError 503: author service unavailable\n");
    const r = kjør([rot, "a.md"]);
    expect(r.kode).toBe(3);
    expect(r.ut).toContain("HTTPError 503: author service unavailable");
    expect(r.ut).not.toContain("gcloud auth login");
  });
});

describe("argumenter og bøtte", () => {
  test("tom FELLES_WIKI_BUCKET faller tilbake til vars.json", () => {
    skriv("a.md", "# A\n");
    const r = kjør(["--dry-run", rot, "a.md"], { FELLES_WIKI_BUCKET: "" });
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("gs://melosys-felles-wiki/a.md");
  });

  test("-- skiller flagg fra relPath", () => {
    skriv("-rar.md", "# Rar\n");
    const r = kjør(["--dry-run", "--", rot, "-rar.md"]);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("gs://felles-test/-rar.md");
  });
});

describe("--fjern", () => {
  test("sletter med --ja, og tørrkjører uten å slette", () => {
    const tørr = kjør(["--fjern", "--dry-run", "a.md", "b/c.mdx"]);
    expect(tørr.kode).toBe(0);
    expect(tørr.ut).toContain("gs://felles-test/b/c.mdx");
    expect(kall().filter((k) => k.args[1] === "rm")).toEqual([]);

    const r = kjør(["--fjern", "--ja", "a.md", "b/c.mdx"]);
    expect(r.kode).toBe(0);
    expect(kall().filter((k) => k.args[1] === "rm").map((k) => k.args.at(-1))).toEqual(["gs://felles-test/a.md", "gs://felles-test/b/c.mdx"]);
  });

  test("planen skrives som «vil slette» før spørsmålet, «sletter» først etter et ja", () => {
    const nei = kjør(["--fjern", "a.md"], {}, "n\n");
    expect(nei.kode).toBe(1);
    expect(nei.ut).toContain("vil slette gs://felles-test/a.md");
    expect(nei.ut).not.toContain("sletter ");
    const ja = kjør(["--fjern", "a.md"], {}, "j\n");
    expect(ja.kode).toBe(0);
    expect(ja.ut).toContain("sletter gs://felles-test/a.md");
  });

  test("uten gcloud på PATH: planen skrives, «sletter» gjør det ikke", () => {
    // En tom mappe, ikke /usr/bin:/bin: ubuntu-latest har /usr/bin/gcloud.
    const tom = path.join(tmp, "tom-path");
    mkdirSync(tom);
    const r = Bun.spawnSync([process.execPath, SKRIPT, "--fjern", "--ja", "a.md"], {
      env: { PATH: tom, HOME: tmp, FELLES_WIKI_BUCKET: "felles-test" },
    });
    const ut = r.stdout.toString() + r.stderr.toString();
    expect(r.exitCode).toBe(2);
    expect(ut).toContain("vil slette gs://felles-test/a.md");
    expect(ut).not.toContain("sletter ");
  });

  test.each([["x#123"], ["b/side.md#7"]])("%s avvises: gcloud leser #<sifre> som en objektversjon", (navn) => {
    const r = kjør(["--fjern", "--ja", navn]);
    expect(r.kode).toBe(1);
    expect(kall().filter((k) => k.args[1] === "rm")).toEqual([]);
  });

  test("påminnelsen om datafiler skrives for en .md- eller .mdx-side, ikke for en .html-side", () => {
    const påminnelse = "datafilene en side viser, slettes ikke med siden";
    expect(kjør(["--fjern", "--dry-run", "a.md"]).ut).toContain(påminnelse);
    expect(kjør(["--fjern", "--dry-run", "b/c.mdx"]).ut).toContain(påminnelse);
    const html = kjør(["--fjern", "--dry-run", "a.html"]);
    expect(html.kode).toBe(0);
    expect(html.ut).not.toContain(påminnelse);
  });

  test("jokertegn avvises også i --fjern", () => {
    const r = kjør(["--fjern", "--ja", "b*.md"]);
    expect(r.kode).toBe(1);
    expect(kall().filter((k) => k.args[1] === "rm")).toEqual([]);
  });

  test("sletter bare etter et ja på spørsmålet", () => {
    const nei = kjør(["--fjern", "a.md"], {}, "n\n");
    expect(nei.kode).toBe(1);
    expect(readdirSync(falsk).filter((f) => f.startsWith("kall-"))).toEqual([]);
    const ja = kjør(["--fjern", "a.md"], {}, "j\n");
    expect(ja.kode).toBe(0);
    expect(kall().filter((k) => k.args[1] === "rm").map((k) => k.args.at(-1))).toEqual(["gs://felles-test/a.md"]);
  });
});

describe("datafiler en side viser", () => {
  const SIDE = [
    "---",
    "title: Rapport",
    "---",
    "# Rapport",
    '<CaseBoard src="../data/cases.yaml" />',
    '<Query id="Q-1" csv="rapport-sql-resultat/Q-1.csv" sql="rapport-sql-resultat/Q-1.sql" />',
    "```mdx",
    '<Query id="eksempel" csv="i-kodeblokk.csv" />',
    "```",
    "",
  ].join("\n");
  const CSV = "behandling,status,endret_av\n101,OK,Z990123\n";

  test("siden lastes opp med filene den navngir, også i en søskenmappe; CSV-en uten identkolonnen", () => {
    skriv("plans/rapport.mdx", SIDE);
    skriv("data/cases.yaml", "- id: MELOSYS-1\n");
    skriv("plans/rapport-sql-resultat/Q-1.csv", CSV);
    skriv("plans/rapport-sql-resultat/Q-1.sql", "select 1;\n");
    skriv("plans/i-kodeblokk.csv", "a\n1\n");
    skriv("plans/rapport-sql-resultat/Q-2.csv", "ikke navngitt\n");
    const r = kjør([rot, "plans/rapport.mdx"]);
    expect(r.kode).toBe(0);
    expect(destinasjoner()).toEqual([
      "gs://felles-test/plans/rapport.mdx",
      "gs://felles-test/data/cases.yaml",
      "gs://felles-test/plans/rapport-sql-resultat/Q-1.csv",
      "gs://felles-test/plans/rapport-sql-resultat/Q-1.sql",
    ]);
    const csv = opplastinger().find((k) => k.args.at(-1)!.endsWith("Q-1.csv"))!;
    expect(csv.args).toContain("--content-type=text/csv; charset=utf-8");
    expect(csv.stdin?.toString()).toBe("behandling,status\n101,OK\n");
    expect(readFileSync(path.join(rot, "plans/rapport-sql-resultat/Q-1.csv"), "utf8")).toBe(CSV);
    expect(r.ut).toContain("fjernet kolonne: endret_av (NAVident i 1 rad(er))");
    expect(r.ut).toMatch(/4 lastet opp, 0 avvist/);
  });

  test("med --tillat-ident lastes CSV-en opp med NAVident-kolonnen, byte for byte lik kildefilen", () => {
    skriv("plans/rapport.mdx", SIDE);
    skriv("data/cases.yaml", "- id: MELOSYS-1\n  eier: Z990124\n");
    skriv("plans/rapport-sql-resultat/Q-1.csv", CSV);
    skriv("plans/rapport-sql-resultat/Q-1.sql", "select 1;\n");
    const r = kjør(["--tillat-ident", rot, "plans/rapport.mdx"]);
    expect(r.kode).toBe(0);
    const csv = opplastinger().find((k) => k.args.at(-1)!.endsWith("Q-1.csv"))!;
    expect(csv.stdin).toEqual(Buffer.from(CSV));
    expect(destinasjoner()).toContain("gs://felles-test/data/cases.yaml");
    expect(r.ut).not.toContain("fjernet kolonne");
    expect(r.ut).toContain("NAVident *****23 (tillatt med --tillat-ident)");
    expect(r.ut).not.toContain("Z990123");
  });

  test("tørrkjøring viser hvilke kolonner som fjernes per fil, og laster ingenting opp", () => {
    skriv("plans/rapport.mdx", SIDE);
    skriv("data/cases.yaml", "- id: MELOSYS-1\n");
    skriv("plans/rapport-sql-resultat/Q-1.csv", CSV);
    skriv("plans/rapport-sql-resultat/Q-1.sql", "select 1;\n");
    const r = kjør(["--dry-run", rot, "plans/rapport.mdx"]);
    expect(r.kode).toBe(0);
    expect(opplastinger()).toEqual([]);
    expect(r.ut).toMatch(/OK {6}plans\/rapport-sql-resultat\/Q-1\.csv\n {4}fjernet kolonne: endret_av/);
    expect(r.ut).toContain("vil laste opp gs://felles-test/plans/rapport-sql-resultat/Q-1.csv");
    expect(r.ut).not.toContain("Z990123");
  });

  test("en YAML med NAVident avvises og lastes ikke opp; siden og de andre filene lastes opp", () => {
    skriv("plans/rapport.mdx", SIDE);
    skriv("data/cases.yaml", "- id: MELOSYS-1\n  eier: Z990123\n");
    skriv("plans/rapport-sql-resultat/Q-1.csv", "a\n1\n");
    skriv("plans/rapport-sql-resultat/Q-1.sql", "select 1;\n");
    const r = kjør([rot, "plans/rapport.mdx"]);
    expect(r.kode).toBe(1);
    expect(destinasjoner()).not.toContain("gs://felles-test/data/cases.yaml");
    expect(destinasjoner()).toContain("gs://felles-test/plans/rapport.mdx");
    expect(r.ut).toMatch(/AVVIST  data\/cases\.yaml\n {4}avslag: data\/cases\.yaml:2: NAVident \*{5}23/);
  });

  test("en datafil oppgitt alene avvises; oppgitt sammen med siden som viser den, lastes den opp én gang", () => {
    skriv("plans/rapport.mdx", SIDE);
    skriv("data/cases.yaml", "- id: MELOSYS-1\n");
    skriv("plans/rapport-sql-resultat/Q-1.csv", "a\n1\n");
    skriv("plans/rapport-sql-resultat/Q-1.sql", "select 1;\n");
    const alene = kjør(["--dry-run", rot, "plans/rapport-sql-resultat/Q-1.csv"]);
    expect(alene.kode).toBe(1);
    expect(alene.ut).toContain("bare sammen med en side som viser den");
    const sammen = kjør([rot, "plans/rapport-sql-resultat/Q-1.csv", "plans/rapport.mdx"]);
    expect(sammen.kode).toBe(0);
    expect(destinasjoner().filter((d) => d!.endsWith("Q-1.csv"))).toHaveLength(1);
  });

  test("en avvist side tar med seg datafilene; en fil som mangler, er en advarsel på siden", () => {
    skriv("plans/rapport.mdx", SIDE + `\n${FNR}\n`);
    skriv("data/cases.yaml", "- id: MELOSYS-1\n");
    skriv("plans/rapport-sql-resultat/Q-1.csv", "a\n1\n");
    const r = kjør([rot, "plans/rapport.mdx"]);
    expect(r.kode).toBe(1);
    expect(opplastinger()).toEqual([]);
    expect(r.ut).toContain("siden som viser filen, er avvist");
    expect(r.ut).toContain("rapport-sql-resultat/Q-1.sql: filen finnes ikke");
  });
  // En datafil lastes bare opp når minst én side som viser den, er godkjent og lastet opp i samme kjøring.
  const ENKEL = '# P\n\n<Query id="q" csv="../d/q.csv" />\n';

  test("en side som kolliderer med et objekt i bøtta, tar med seg datafilen", () => {
    skriv("plans/p.mdx", ENKEL);
    skriv("d/q.csv", "a\n1\n");
    writeFileSync(path.join(falsk, "liste.json"), JSON.stringify([{ name: "plans/P.mdx" }]));
    const r = kjør([rot, "plans/p.mdx"]);
    expect(r.kode).toBe(1);
    expect(opplastinger()).toEqual([]);
    expect(r.ut).toMatch(/AVVIST  d\/q\.csv\n {4}avslag: siden som viser filen, er avvist/);
  });

  test("to sider som kolliderer i samme kjøring, tar med seg datafilen de viser", () => {
    skriv("plans/p.mdx", ENKEL);
    skriv("plans/P.mdx", ENKEL);
    skriv("d/q.csv", "a\n1\n");
    const r = kjør(["--dry-run", rot, "plans/p.mdx", "plans/P.mdx"]);
    expect(r.kode).toBe(1);
    expect(r.ut).not.toContain("vil laste opp gs://felles-test/d/q.csv");
    expect(r.ut).toMatch(/AVVIST  d\/q\.csv\n {4}avslag: siden som viser filen, er avvist/);
  });

  test("når opplastingen av siden feiler, lastes datafilen ikke opp", () => {
    skriv("plans/p.mdx", ENKEL);
    skriv("d/q.csv", "a\n1\n");
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/plans/p.mdx\n");
    const r = kjør([rot, "plans/p.mdx"]);
    expect(r.kode).toBe(3);
    expect(destinasjoner()).toEqual(["gs://felles-test/plans/p.mdx"]);
    expect(r.ut).toContain("d/q.csv er ikke lastet opp: ingen side som viser den, ble lastet opp");
    expect(r.ut).toMatch(/0 lastet opp, 0 avvist, 2 feilet/);
  });

  test("en avvist side gir datafilen sin grunn én gang, også når bøtta sjekkes for kollisjoner etterpå", () => {
    skriv("plans/p.mdx", ENKEL + `\n${FNR}\n`);
    skriv("plans/ok.md", "# OK\n");
    skriv("d/q.csv", "a\n1\n");
    const r = kjør([rot, "plans/p.mdx", "plans/ok.md"]);
    expect(r.kode).toBe(1);
    expect(r.ut.split("siden som viser filen, er avvist")).toHaveLength(2);
  });

  test("kontrolltegn i en sti fra siden og i en sti fra kommandolinjen skrives synlige", () => {
    skriv("plans/p.mdx", '# P\n\n<Query id="q" csv="../d/\u001b[31mq.csv" />\n');
    const r = kjør(["--dry-run", rot, "plans/p.mdx", "x/\u001b[31my.md"]);
    expect(r.ut).not.toContain("\u001b");
    expect(r.ut).toContain("d/\\u{1b}[31mq.csv: filen finnes ikke");
    expect(r.ut).toMatch(/AVVIST  x\/\\u\{1b\}\[31my\.md/);
  });

  test("en datafil lastes opp når én av sidene som viser den, er godkjent", () => {
    skriv("plans/p.mdx", ENKEL);
    skriv("plans/r.mdx", ENKEL + `\n${FNR}\n`);
    skriv("d/q.csv", "a\n1\n");
    const r = kjør([rot, "plans/p.mdx", "plans/r.mdx"]);
    expect(r.kode).toBe(1);
    expect(destinasjoner()).toEqual(["gs://felles-test/plans/p.mdx", "gs://felles-test/d/q.csv"]);
  });
});

describe("diagrammer en side viser", () => {
  const SIDE = [
    "# Flyt",
    '<Diagram src="./flyt-i-dag.workflow.json" />',
    '<Diagram src="kart/flyt.architecture.json" />',
    '<Steps src="flyt-liv.lifecycle.json">',
    "",
    "1. Opprettet `opprettet`",
    "",
    "</Steps>",
    '<Embed src="./flyt-sekvens.html" />',
    "",
  ].join("\n");
  const JSON_ = '{"nodes":[]}\n';
  const HTML = "<!doctype html><svg></svg>\n";
  function filer() {
    skriv("plans/flyt.mdx", SIDE);
    for (const stamme of ["flyt-i-dag", "kart/flyt", "flyt-liv", "flyt-sekvens"]) skriv(`plans/${stamme}.html`, HTML);
    skriv("plans/flyt-i-dag.workflow.json", JSON_);
    skriv("plans/kart/flyt.architecture.json", JSON_);
    skriv("plans/flyt-liv.lifecycle.json", JSON_);
  }

  test("siden lastes opp med hver diagramfil og HTML-fila ved siden av; en <Embed> tas ikke med", () => {
    filer();
    const r = kjør([rot, "plans/flyt.mdx"]);
    expect(r.kode).toBe(0);
    expect(destinasjoner()).toEqual([
      "gs://felles-test/plans/flyt.mdx",
      "gs://felles-test/plans/flyt-i-dag.workflow.json",
      "gs://felles-test/plans/kart/flyt.architecture.json",
      "gs://felles-test/plans/flyt-liv.lifecycle.json",
      "gs://felles-test/plans/flyt-i-dag.html",
      "gs://felles-test/plans/kart/flyt.html",
      "gs://felles-test/plans/flyt-liv.html",
    ]);
    const type = (slutt: string) => opplastinger().find((k) => k.args.at(-1)!.endsWith(slutt))!.args[2];
    expect(type("flyt-liv.lifecycle.json")).toBe("--content-type=application/json; charset=utf-8");
    expect(type("flyt-liv.html")).toBe("--content-type=text/html; charset=utf-8");
    // HTML-fila hører til siden og får ingen egen adresse.
    expect(r.ut.match(/wiki\?wiki=melosys-felles/g)).toHaveLength(1);
    expect(r.ut).toMatch(/7 lastet opp, 0 avvist/);
  });

  test("et dataflow- og et sekvensdiagram lastes opp med HTML-fila si", () => {
    skriv("plans/strøm.mdx", '# Strøm\n<Diagram src="./strøm.dataflow.json" />\n<Steps src="kall.sequence.json" />\n');
    for (const stamme of ["strøm", "kall"]) skriv(`plans/${stamme}.html`, HTML);
    skriv("plans/strøm.dataflow.json", JSON_);
    skriv("plans/kall.sequence.json", JSON_);
    const r = kjør([rot, "plans/strøm.mdx"]);
    expect(r.kode).toBe(0);
    expect(destinasjoner()).toEqual([
      "gs://felles-test/plans/strøm.mdx",
      "gs://felles-test/plans/strøm.dataflow.json",
      "gs://felles-test/plans/kall.sequence.json",
      "gs://felles-test/plans/strøm.html",
      "gs://felles-test/plans/kall.html",
    ]);
  });

  test("en diagramfil oppgitt alene avvises, som en bar .json; en <Diagram> med bar .json er en advarsel og laster ingenting", () => {
    filer();
    skriv("plans/bar.json", JSON_);
    const alene = kjør(["--dry-run", rot, "plans/flyt-liv.lifecycle.json", "plans/bar.json"]);
    expect(alene.kode).toBe(1);
    expect(alene.ut).toMatch(/AVVIST  plans\/flyt-liv\.lifecycle\.json\n {4}avslag: filtypen \.lifecycle\.json publiseres bare sammen med en side/);
    expect(alene.ut).toMatch(/AVVIST  plans\/bar\.json\n {4}avslag: filtypen \.json er et uttrekk/);
    skriv("plans/bar.mdx", '# B\n<Diagram src="bar.json" />\n<Diagram src="flyt-liv.html" />\n');
    const bar = kjør(["--dry-run", rot, "plans/bar.mdx"]);
    expect(bar.kode).toBe(0);
    expect(bar.ut).toContain("bar.json: feil filtype for attributtet");
    expect(bar.ut).toContain("flyt-liv.html: feil filtype for attributtet");
    expect(bar.ut).toMatch(/1 klar\(e\), 0 avvist/);
  });

  test("diagramfila og HTML-fila skannes: et fødselsnummer avviser filen, en NAVident slipper med --tillat-ident", () => {
    filer();
    skriv("plans/flyt-liv.lifecycle.json", `{"id":"${FNR}"}\n`);
    skriv("plans/flyt-i-dag.html", `<svg><text>${FNR}</text></svg>\n`);
    skriv("plans/kart/flyt.html", "<svg><text>Z990123</text></svg>\n");
    const r = kjør(["--dry-run", rot, "plans/flyt.mdx"]);
    expect(r.kode).toBe(1);
    expect(r.ut).toMatch(/AVVIST  plans\/flyt-liv\.lifecycle\.json\n {4}avslag: plans\/flyt-liv\.lifecycle\.json:1: fødselsnummer/);
    expect(r.ut).toMatch(/AVVIST  plans\/flyt-i-dag\.html\n {4}avslag: plans\/flyt-i-dag\.html:1: fødselsnummer/);
    expect(r.ut).toMatch(/AVVIST  plans\/kart\/flyt\.html\n {4}avslag: plans\/kart\/flyt\.html:1: NAVident/);
    expect(r.ut).not.toContain(FNR);
    const tillatt = kjør(["--dry-run", "--tillat-ident", rot, "plans/flyt.mdx"]);
    expect(tillatt.ut).toMatch(/OK {6}plans\/kart\/flyt\.html\n {4}advarsel: .*NAVident \*{5}23 \(tillatt med --tillat-ident\)/);
  });

  test("en HTML-fil som mangler, er en advarsel; uten diagramfila lastes HTML-fila ikke opp", () => {
    filer();
    rmSync(path.join(rot, "plans/flyt-i-dag.html"));
    rmSync(path.join(rot, "plans/kart/flyt.architecture.json"));
    const r = kjør([rot, "plans/flyt.mdx"]);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("plans/flyt-i-dag.html: filen finnes ikke — diagrammet vises som tekst, uten bilde");
    expect(r.ut).toContain("plans/kart/flyt.architecture.json: filen finnes ikke — kortet viser «File not available»");
    expect(destinasjoner()).not.toContain("gs://felles-test/plans/kart/flyt.html");
    expect(destinasjoner()).toContain("gs://felles-test/plans/flyt-liv.html");
  });

  test("en HTML-fil oppgitt sammen med siden, og en som to diagramfiler deler, lastes opp én gang", () => {
    filer();
    skriv("plans/flyt.mdx", SIDE + '<Diagram src="flyt-i-dag.architecture.json" />\n');
    skriv("plans/flyt-i-dag.architecture.json", JSON_);
    const r = kjør([rot, "plans/flyt-liv.html", "plans/flyt.mdx"]);
    expect(r.kode).toBe(0);
    expect(destinasjoner().filter((d) => d!.endsWith("flyt-liv.html"))).toHaveLength(1);
    expect(destinasjoner().filter((d) => d!.endsWith("flyt-i-dag.html"))).toHaveLength(1);
    // Oppgitt alene er den en side med egen adresse.
    expect(r.ut).toContain("relPath=plans%2Fflyt-liv.html");
  });

  test("en avvist side tar med seg diagramfila og HTML-fila", () => {
    filer();
    skriv("plans/flyt.mdx", SIDE + `\n${FNR}\n`);
    const r = kjør([rot, "plans/flyt.mdx"]);
    expect(r.kode).toBe(1);
    expect(opplastinger()).toEqual([]);
    expect(r.ut).toMatch(/AVVIST  plans\/flyt-liv\.html\n {4}avslag: siden som viser filen, er avvist/);
  });
});

describe("fiksrunde 1 batch 2: HTML-fila følger diagramfila", () => {
  const SIDE = '# Flyt\n<Diagram src="flyt.workflow.json" />\n';
  function filer(json: string) {
    skriv("plans/f.mdx", SIDE);
    skriv("plans/flyt.workflow.json", json);
    skriv("plans/flyt.html", "<svg></svg>\n");
  }

  test("4: avvises diagramfila, avvises HTML-fila og lastes ikke opp", () => {
    filer(`{"id":"${FNR}"}\n`);
    const r = kjør([rot, "plans/f.mdx"]);
    expect(r.kode).toBe(1);
    expect(destinasjoner()).toEqual(["gs://felles-test/plans/f.mdx"]);
    expect(r.ut).toMatch(/AVVIST  plans\/flyt\.html\n {4}avslag: diagramfila HTML-fila hører til, er avvist/);
  });

  test("4: feiler opplastingen av diagramfila, lastes HTML-fila ikke opp", () => {
    filer('{"nodes":[]}\n');
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/plans/flyt.workflow.json\n");
    const r = kjør([rot, "plans/f.mdx"]);
    expect(r.kode).toBe(3);
    expect(destinasjoner()).toEqual(["gs://felles-test/plans/f.mdx", "gs://felles-test/plans/flyt.workflow.json"]);
    expect(r.ut).toContain("plans/flyt.html er ikke lastet opp: ingen diagramfil den hører til, ble lastet opp");
  });

  test("5: en HTML-fil oppgitt i NFD, som siden navngir i NFC, lastes opp én gang med diagrammet", () => {
    skriv("plans/f.mdx", '# Flyt\n<Diagram src="skå.workflow.json" />\n');
    skriv("plans/skå.workflow.json", '{"nodes":[]}\n');
    skriv("plans/skå.html", "<svg></svg>\n");
    const r = kjør([rot, "plans/f.mdx", "plans/skå.html"]);
    if (normaliserendeFs) {
      expect(r.kode).toBe(0);
      expect(destinasjoner().filter((d) => d!.normalize("NFC").endsWith("skå.html"))).toHaveLength(1);
    } else {
      // NFD-navnet er en annen fil, som ikke finnes: den avvises, men HTML-fila
      // i NFC som diagrammet viser, lastes likevel opp med diagrammet.
      expect(r.kode).toBe(1);
      expect(destinasjoner()).toEqual([
        "gs://felles-test/plans/f.mdx",
        "gs://felles-test/plans/sk\u00e5.workflow.json",
        "gs://felles-test/plans/sk\u00e5.html",
      ]);
      expect(r.ut).toMatch(/AVVIST  plans\/ska\u030a\.html\n {4}avslag: filen finnes ikke/);
      expect(r.ut).toMatch(/^OK +plans\/sk\u00e5\.html$/m);
    }
  });
});

describe("fiksrunde 2 batch 2: HTML-fila delt av flere diagramfiler", () => {
  test("B1: to sider navngir diagramfila i NFC og NFD; er den ene avvist, lastes HTML-fila opp med den andre", () => {
    skriv("plans/a.mdx", `# A\n<Diagram src="skå.workflow.json" />\n${FNR}\n`);
    skriv("plans/b.mdx", '# B\n<Diagram src="skå.workflow.json" />\n');
    skriv("plans/skå.workflow.json", '{"nodes":[]}\n');
    skriv("plans/skå.html", "<svg></svg>\n");
    const r = kjør([rot, "plans/a.mdx", "plans/b.mdx"]);
    expect(r.kode).toBe(1);
    if (normaliserendeFs) {
      expect(destinasjoner().filter((d) => d!.normalize("NFC").endsWith("skå.html"))).toHaveLength(1);
      // Én vurdering av HTML-fila, godkjent.
      expect(r.ut.normalize("NFC").match(/^(OK |AVVIST) +plans\/sk\u00e5\.html$/gm)).toEqual(["OK      plans/sk\u00e5.html"]);
    } else {
      // NFD-stavingen b viser, finnes ikke: b får advarselen, og diagramfila i
      // NFC vises bare av den avviste a, så HTML-fila avvises med den.
      expect(destinasjoner().filter((d) => d!.normalize("NFC").endsWith("skå.html"))).toEqual([]);
      expect(r.ut.normalize("NFC")).toContain("skå.workflow.json: filen finnes ikke");
      expect(r.ut.normalize("NFC").match(/^(OK |AVVIST) +plans\/sk\u00e5\.html$/gm)).toEqual(["AVVIST  plans/sk\u00e5.html"]);
    }
  });

  test("B2: avvises én av to diagramfiler, lastes HTML-fila opp med den andre", () => {
    skriv("plans/f.mdx", '# F\n<Diagram src="flyt.workflow.json" />\n<Diagram src="flyt.architecture.json" />\n');
    skriv("plans/flyt.workflow.json", `{"id":"${FNR}"}\n`);
    skriv("plans/flyt.architecture.json", '{"components":[]}\n');
    skriv("plans/flyt.html", "<svg></svg>\n");
    const r = kjør([rot, "plans/f.mdx"]);
    expect(r.kode).toBe(1);
    expect(destinasjoner()).toContain("gs://felles-test/plans/flyt.html");
  });

  test("B2: feiler opplastingen av én av to diagramfiler, lastes HTML-fila opp med den andre", () => {
    skriv("plans/f.mdx", '# F\n<Diagram src="flyt.workflow.json" />\n<Diagram src="flyt.architecture.json" />\n');
    skriv("plans/flyt.workflow.json", '{"nodes":[]}\n');
    skriv("plans/flyt.architecture.json", '{"components":[]}\n');
    skriv("plans/flyt.html", "<svg></svg>\n");
    writeFileSync(path.join(falsk, "feil"), "gs://felles-test/plans/flyt.workflow.json\n");
    const r = kjør([rot, "plans/f.mdx"]);
    expect(r.kode).toBe(3);
    expect(destinasjoner()).toContain("gs://felles-test/plans/flyt.html");
  });
});
