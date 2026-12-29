/**
 * Lager filen med Jira-saker til jira-sok fra Huginns samling, leter etter
 * fødselsnumre i den og laster den opp til bøtta. Ett funn stopper alt, og det
 * finnes ingen unntaksliste: rett saken i Jira, hent den på nytt og bygg samlingen.
 *
 *   bun scripts/publiser-jira.ts [--dry-run] [--ut <fil>] [--uten <sak>]... <samlingsmappe>
 *
 *   --dry-run   lag og sjekk filen, men last ikke opp
 *   --ut <fil>  skriv filen lokalt i stedet for å laste opp, for prøving på egen maskin
 *   --uten <sak>  la saken være ute av filen. Må gis hver gang så lenge saken skal være ute
 *
 * Samlingsmappen er `data/collections/jira-issues` i huginn. Den må være bygd
 * med navnene byttet ut (`privacy` i manifest.json). Fra `data/sources/jira-issues`
 * leses bare datoen saken sist ble endret.
 *
 * Dette repoet er åpent. Skriptet skriver derfor saksnøkler og antall, aldri
 * tekst fra en sak, og nekter å legge filen i et git-repo.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { harIdentnummer } from "../build/identnummer.ts";
import { EPICNØKKEL, FILVERSJON, JIRA_BØTTE, JIRA_OBJEKT, lesJiraFil, MAKS_FIL_BYTE, nyesteEndring, SAKSNØKKEL, type Sak } from "../build/jira-fil.ts";
import { EXIT_AVVIST, EXIT_BRUK, EXIT_FEILET, EXIT_OK, type Omgivelser, skannTekst } from "./publiser-felles-wiki.ts";

/** Samlingen har rundt 2400 saker. Langt færre betyr at bygget eller hentingen er ufullstendig. */
export const MINST_SAKER = 1500;

const REPO = path.join(import.meta.dir, "..");
const BRUK = "Bruk: bun scripts/publiser-jira.ts [--dry-run] [--ut <fil>] [--uten <sak>]... <samlingsmappe>";

const tekst = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** Tiden i overskriften til en kommentar, `### <navn> - <tid>`. Dagen er nok, og klokkeslettet kan ligne et nummer for skanneren. */
const KOMMENTARTID = /^(### .* - \d{4}-\d\d-\d\d)T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/gm;

interface Dokument {
  id?: unknown;
  text?: unknown;
  metadata?: Record<string, unknown>;
}

/** `updated` fra toppen av kildefilen. Datoen i samlingen er for eldre saker dagen de ble importert. */
export function endretDag(kildefil: string): string | null {
  const topp = kildefil.split(/\n---\r?\n/)[0]!;
  return /^updated: *["']?(\d{4}-\d\d-\d\d)/m.exec(topp)?.[1] ?? null;
}

/** Saken i dokumentet, null når det ikke er en MELOSYS-sak. Kaster når noe mangler. */
export function tilSak(d: Dokument, lesKilde: (id: string) => string): Sak | null {
  const m = d.metadata ?? {};
  const sak = tekst(m.issue_key);
  if (sak === null || !SAKSNØKKEL.test(sak)) return null;
  const påkrevd = (navn: string, v: unknown) => {
    const t = tekst(v);
    if (t === null) throw new Error(`${sak} mangler ${navn}`);
    return t;
  };
  // Huginn setter filnavnet i klammer på første linje.
  const innhold = påkrevd("tekst", d.text).replace(/^\[[^\n]*\]\n+/, "").replace(KOMMENTARTID, "$1");
  const epic = tekst(m.epic_link);
  if (epic !== null && !EPICNØKKEL.test(epic)) throw new Error(`${sak} har en epic uten en gyldig nøkkel`);
  return {
    sak,
    // Noen saker har tittelen bare i overskriften.
    // `.` og `$` stopper også ved U+2028, som kan stå i en tittel.
    tittel: påkrevd("tittel", new RegExp(`^# ${sak}:([^\\n]*)`, "m").exec(innhold)?.[1]?.replace(/\s+/g, " ")),
    status: påkrevd("status", m.status),
    type: påkrevd("type", m.issue_type),
    epic,
    epicTittel: tekst(m.epic_summary),
    etiketter: (tekst(m.labels) ?? "").replace(/^\[|\]$/g, "").split(",").map((e) => e.trim().replace(/^'|'$/g, "")).filter(Boolean),
    endret: påkrevd("endringsdato i kildefilen", endretDag(lesKilde(påkrevd("id", d.id)))),
    tekst: innhold,
  };
}

/** For å kjenne igjen en tittel som er skrevet med andre mellomrom eller store bokstaver. */
const likt = (t: string) => t.replace(/\s+/g, " ").toLowerCase();

/** Sakene uten de i `uten`. En epic som er tatt ut, etterlater bare nøkkelen i sakene under den. */
export function utelat(saker: Sak[], uten: Set<string>): Sak[] {
  return saker.filter((s) => !uten.has(s.sak)).map((s) => {
    if (s.epic === null || !uten.has(s.epic)) return s;
    return { ...s, epicTittel: null, tekst: s.tekst.replace(new RegExp(`^(\\*\\*Epic:\\*\\* \\[${s.epic}\\])[^\\n]*`, "gm"), "$1") };
  });
}

interface Manifest {
  numberOfDocuments?: unknown;
  privacy?: { aliasedAt?: unknown } | null;
}

/** Leser samlingen, eller sier hvorfor den ikke kan brukes. */
export function lesSamling(mappe: string): { saker: Sak[]; utelatt: number } | string {
  let manifest: Manifest;
  let filer: string[];
  try {
    manifest = JSON.parse(readFileSync(path.join(mappe, "manifest.json"), "utf8")) as Manifest;
    filer = (readdirSync(path.join(mappe, "documents"), { recursive: true }) as string[]).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return "mappen har ikke manifest.json og documents/ som kan leses";
  }
  if (tekst(manifest.privacy?.aliasedAt) === null) return "samlingen er ikke bygd med navnene byttet ut (privacy mangler i manifest.json)";
  if (manifest.numberOfDocuments !== filer.length) {
    return `manifest.json sier ${String(manifest.numberOfDocuments)} dokumenter, men mappen har ${filer.length}`;
  }
  // huginn/data/collections/<navn> bygges fra huginn/data/sources/<navn>.
  const kilde = path.join(path.resolve(mappe), "..", "..", "sources", path.basename(path.resolve(mappe)));
  const lesKilde = (id: string) => readFileSync(path.join(kilde, id), "utf8");
  const saker: Sak[] = [];
  let utelatt = 0;
  for (const [i, f] of filer.entries()) {
    try {
      const sak = tilSak(JSON.parse(readFileSync(path.join(mappe, "documents", f), "utf8")) as Dokument, lesKilde);
      if (sak) saker.push(sak);
      else utelatt++;
    } catch (e) {
      // Filnavnet er sakens tittel, og en feil fra JSON.parse kan gjengi innhold.
      if (e instanceof SyntaxError) return `dokument nummer ${i + 1} er ikke gyldig JSON`;
      if ("code" in (e as object)) return `dokument nummer ${i + 1} eller kildefilen til det kan ikke leses`;
      return (e as Error).message;
    }
  }
  return { saker, utelatt };
}

export interface Skann {
  /** Sakene som har noe som ligner et identnummer. */
  numre: string[];
  /** Antall per type av det som slipper gjennom: e-post og NAV-ident. */
  identer: Map<string, number>;
}

/** Leter i hvert felt i hver sak. */
export function skannSaker(saker: Sak[]): Skann {
  const numre: Skann["numre"] = [];
  const identer = new Map<string, number>();
  for (const s of saker) {
    const tekster = Object.values(s as unknown as Record<string, string | string[] | null>).flat().filter((v) => v !== null);
    if (tekster.some(harIdentnummer)) numre.push(s.sak);
    for (const f of tekster.flatMap((t) => skannTekst(t))) if (f.ident) identer.set(f.type, (identer.get(f.type) ?? 0) + f.antall);
  }
  return { numre, identer };
}

/**
 * Hvorfor bøtta ikke kan ta imot Jira-tekst, eller null. Bøttenavn er felles
 * for hele Google, så eieren må sjekkes. Gamle versjoner, myk sletting og en
 * oppbevaringsregel ville beholdt et nummer som er fjernet fra filen.
 */
export function bøttefeil(json: string, prosjektnummer: string): string | null {
  let b: Record<string, any>;
  try {
    b = JSON.parse(json);
  } catch {
    return "kunne ikke lese svaret fra gcloud om bøtta";
  }
  if (typeof b !== "object" || b === null) return "kunne ikke lese svaret fra gcloud om bøtta";
  if (String(b.projectNumber) !== prosjektnummer) return "bøtta tilhører et annet prosjekt enn teammelosys i prod";
  if (b.iamConfiguration?.publicAccessPrevention !== "enforced") return "bøtta er ikke sperret for offentlig tilgang";
  if (b.versioning?.enabled) return "bøtta tar vare på gamle versjoner av filen";
  if (b.retentionPolicy || b.defaultEventBasedHold || b.objectRetention) return "bøtta kan nekte å slette filen (oppbevaringsregel)";
  if (String(b.softDeletePolicy?.retentionDurationSeconds) !== "0") return "bøtta tar vare på slettede filer (myk sletting)";
  return null;
}

function lesArgs(argv: string[]): { mappe: string; dryRun: boolean; ut: string | null; uten: Set<string> } | null {
  let mappe: string | null = null;
  let ut: string | null = null;
  let dryRun = false;
  const uten = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--dry-run") dryRun = true;
    else if (a === "--ut") {
      const v = argv[++i];
      if (!v || v.startsWith("-")) return null;
      // `lenke/../fil` skal bety det samme her og når filen skrives.
      ut = path.resolve(v);
    } else if (a === "--uten") {
      const v = argv[++i];
      if (!v || !SAKSNØKKEL.test(v)) return null;
      uten.add(v);
    } else if (a.startsWith("-") || mappe !== null) return null;
    else mappe = a;
  }
  return mappe === null ? null : { mappe, dryRun, ut, uten };
}

/** Mappen filen skal ligge i, er i et git-repo. Dette repoet er åpent og finnes gjerne utsjekket flere steder. */
function iGit(fil: string): boolean {
  let mappe = realpathSync(path.dirname(fil));
  while (!existsSync(path.join(mappe, ".git"))) {
    const over = path.dirname(mappe);
    if (over === mappe) return false;
    mappe = over;
  }
  return true;
}

export function kjør(argv: string[], o: Omgivelser, minstSaker = MINST_SAKER): number {
  const valg = lesArgs(argv);
  if (!valg) {
    o.feil(BRUK);
    return EXIT_BRUK;
  }
  const lest = lesSamling(valg.mappe);
  if (typeof lest === "string") {
    o.feil(`Feil: ${lest}. Ingenting er lastet opp.`);
    return EXIT_BRUK;
  }
  if (lest.saker.length < minstSaker) {
    o.feil(`Feil: samlingen har bare ${lest.saker.length} saker, og skal ha minst ${minstSaker}. Ingenting er lastet opp.`);
    return EXIT_BRUK;
  }
  const ukjent = [...valg.uten].filter((u) => !lest.saker.some((s) => s.sak === u));
  if (ukjent.length > 0) {
    o.feil(`Feil: samlingen har ikke ${ukjent.join(", ")}, som skulle vært utelatt. Ingenting er lastet opp.`);
    return EXIT_BRUK;
  }
  const saker = utelat(lest.saker, valg.uten);
  const json = JSON.stringify({ versjon: FILVERSJON, sisteEndring: nyesteEndring(saker), saker });
  const bytes = new TextEncoder().encode(json);
  if (bytes.length > MAKS_FIL_BYTE) {
    o.feil(`Feil: filen er ${bytes.length} byte, og jira-sok leser høyst ${MAKS_FIL_BYTE}. Ingenting er lastet opp.`);
    return EXIT_BRUK;
  }
  let fil: ReturnType<typeof lesJiraFil>;
  try {
    // Skannes slik jira-sok leser den, fra de samme bytene som lastes opp.
    fil = lesJiraFil(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (e) {
    o.feil(`Feil: ${(e as Error).message}. Ingenting er lastet opp.`);
    return EXIT_BRUK;
  }
  o.ut(`${fil.saker.length} saker, ${(bytes.length / 1e6).toFixed(1)} MB, siste endring ${fil.sisteEndring}. ${lest.utelatt} dokumenter uten MELOSYS-nøkkel er utelatt.`);
  for (const u of valg.uten) {
    // Epicen kan ha hatt et annet navn da sakene under den ble hentet.
    const titler = lest.saker.flatMap((s) => (s.sak === u ? [s.tittel] : s.epic === u && s.epicTittel !== null ? [s.epicTittel] : [])).map(likt);
    const rest = fil.saker.filter((s) => titler.some((x) => likt(s.tekst).includes(x))).map((s) => s.sak);
    o.ut(`Utelatt med --uten: ${u}.${rest.length > 0 ? ` Tittelen står fortsatt i ${rest.join(", ")}.` : ""}`);
  }

  const skann = skannSaker(fil.saker);
  for (const [type, n] of skann.identer) o.ut(`Slipper gjennom: ${type}, ${n} stk.`);
  if (skann.numre.length > 0) {
    for (const sak of skann.numre) o.ut(`STOPP  ${sak}`);
    o.ut(`\n${skann.numre.length} saker har noe som ligner et fødselsnummer. Ingenting er lastet opp.`);
    o.ut("Fjern nummeret i Jira, hent saken på nytt, bygg samlingen og prøv igjen. En lang id kan også ligne et nummer.");
    o.ut("Haster det, kan en sak holdes helt utenfor med --uten <sak>.");
    return EXIT_AVVIST;
  }
  o.ut("Ingen fødselsnumre funnet.");

  if (valg.dryRun) {
    o.ut("Tørrkjøring: ingenting er lastet opp.");
    return EXIT_OK;
  }
  if (valg.ut !== null) {
    try {
      if (iGit(valg.ut)) {
        o.feil("Feil: filen kan ikke ligge i et git-repo.");
        return EXIT_BRUK;
      }
      // `wx` skriver bare en ny fil: en gammel ville beholdt rettighetene sine, og en symlenke kan peke inn i et repo.
      writeFileSync(valg.ut, bytes, { mode: 0o600, flag: "wx" });
    } catch (e) {
      o.feil((e as { code?: string }).code === "EEXIST" ? `Feil: ${valg.ut} finnes fra før. Velg et annet navn.` : `Feil: kunne ikke skrive ${valg.ut}.`);
      return EXIT_FEILET;
    }
    o.ut(`Skrev ${valg.ut}. Ingenting er lastet opp.`);
    return EXIT_OK;
  }

  const prosjektnummer = o.vars.felles_wiki_project_number;
  if (typeof prosjektnummer !== "string" || !/^\d+$/.test(prosjektnummer)) {
    o.feil("Feil: finner ikke prosjektnummeret i nais/vars.json. Ingenting er lastet opp.");
    return EXIT_BRUK;
  }
  if (!o.gcloud) {
    o.feil("Feil: finner ikke gcloud på PATH. Ingenting er lastet opp.");
    return EXIT_BRUK;
  }
  const b = o.gcloud(["storage", "buckets", "describe", `gs://${JIRA_BØTTE}`, "--raw", "--format=json"]);
  const hinder = b.exitCode !== 0 ? `gcloud fant ikke bøtta (exit ${b.exitCode}); er du logget inn, og er jira-sok deployet?` : bøttefeil(b.stdout, prosjektnummer);
  if (hinder) {
    o.feil(`Feil: ${hinder}. Ingenting er lastet opp.`);
    return EXIT_FEILET;
  }
  const svar = o.spør(`Er TryggNok for Jira-søket godkjent, og vil du laste opp til gs://${JIRA_BØTTE}/${JIRA_OBJEKT} i prod? Boten kan bruke sakene innen ti minutter. Skriv «ja» hvis begge deler stemmer:`);
  if (svar?.trim().toLowerCase() !== "ja") {
    o.ut("Avbrutt. Ingenting er lastet opp.");
    return EXIT_OK;
  }
  const r = o.gcloud(["storage", "cp", "-", `gs://${JIRA_BØTTE}/${JIRA_OBJEKT}`, "--content-type=application/json; charset=utf-8", "--cache-control=no-store"], bytes);
  if (r.exitCode !== 0) {
    o.feil(`Feil: opplastingen feilet (gcloud exit ${r.exitCode}).`);
    return EXIT_FEILET;
  }
  o.ut(`Lastet opp ${fil.saker.length} saker.`);
  return EXIT_OK;
}

if (import.meta.main) {
  const sti = Bun.which("gcloud");
  process.exit(
    kjør(process.argv.slice(2), {
      env: process.env,
      vars: JSON.parse(readFileSync(path.join(REPO, "nais", "vars.json"), "utf8")) as Record<string, unknown>,
      gcloud: sti
        ? (args, stdin) => {
            const r = Bun.spawnSync([sti, ...args], { stdin: stdin ?? "ignore", stdout: "pipe", stderr: "pipe" });
            return { exitCode: r.exitCode ?? 1, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
          }
        : null,
      spør: (s) => prompt(s),
      ut: (l) => console.log(l),
      feil: (l) => console.error(l),
    }),
  );
}
