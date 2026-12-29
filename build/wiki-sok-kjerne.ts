/**
 * Søk og lesing i fagwikien for MCP-serveren i wiki-sok.ts. Bare innebygde
 * moduler, så `bun test build/` kjører den i dette repoet uten muninn.
 *
 * muninn starter serveren én gang og starter den aldri på nytt, så hvert kall
 * sjekker alt på nytt og kaster aldri:
 *   1. roten må stå i både WIKI_MODEL_ROOTS og WIKI_READONLY_ROOTS, og på Linux
 *      må den være sin egen realpath (ingen symlenke i stien, se rotGjennomSymlenke).
 *      Kan realpath ikke finnes (en symlenke som peker på noe som ikke finnes ennå),
 *      behandles roten som en rot som ikke finnes ennå: søket svarer at wikien lastes
 *      til målet finnes, og først da avvises roten,
 *   2. stien holdes innenfor roten (leksikalsk og etter realpath) og må være en .md-side,
 *      og filen som åpnes, må ligge innenfor roten (se lesFil),
 *   3. wikien må være lastet: index.md finnes, lenker til minst én side, og
 *      minst 90 % av sidene den lenker til finnes. Ellers svarer verktøyet at
 *      wikien lastes, aldri «ingen treff».
 */
import { closeSync, constants, fstatSync, openSync, readdirSync, readlinkSync, readSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

export const WIKI_NAVN = "melosys-fagwiki";
export const MAKS_TREFF = 50;
export const STANDARD_TREFF = 20;
export const MAKS_LINJELENGDE = 300;
export const MAKS_LINJER = 400;
/** muninn tar vare på 16 KB verktøyutdata i sporene (TOOL_OUTPUT_MAX_BYTES); hvert svar kuttes til dette i `kallVerktøy`. */
export const MAKS_SVAR_BYTE = 15_000;
/** Lengste linje fagwiki_les viser hel. Den lengste i fagwikien er 3 948 tegn (målt desember 2026).
 *  Alle tegngrenser teller kodepunkter, som er høyst 4 byte hver. */
export const MAKS_LESELINJE = 4_000;
export const MAKS_EKKO = 100;
export const LASTET_ANDEL = 0.9;
/** Grensene verner prosessen mot en wiki som vokser ut av proporsjoner; søket sier fra når de slår inn. */
const MAKS_FILER = 20_000;
const MAKS_DYBDE = 20;
const MAKS_FILSTØRRELSE = 4 * 1024 * 1024;

export const AVVIST_STI = "Avvist: stien ligger utenfor fagwikien. Oppgi en sti relativt til wikiens rot, slik fagwiki_sok viser den.";
export const AVVIST_ROT = "Fagwikien er ikke tilgjengelig: roten er ikke godkjent for lesing (den må stå i både WIKI_MODEL_ROOTS og WIKI_READONLY_ROOTS).";
export const AVVIST_SYMLENKEROT =
  "Fagwikien er ikke tilgjengelig: roten nås gjennom en symlenke. Oppgi den ekte stien i både WIKI_MODEL_ROOTS og WIKI_READONLY_ROOTS.";
export const AVVIST_LENKEBASE =
  "Fagwikien er ikke tilgjengelig: WIKI_READER_BASE_URL er ikke en gyldig adresse. Den kan ikke være tom og må begynne med " +
  "http:// eller https:// rett fulgt av et vertsnavn. Den kan ikke inneholde brukernavn eller passord, ?, #, mellomrom " +
  "eller linjeskift (heller ikke til slutt).";
export const IKKE_SIDE = "Ikke en wikiside: fagwiki_les leser bare .md-sider, slik fagwiki_sok viser dem.";
export const LASTES = "Wikien lastes ennå, så søket kan ikke svare nå. Prøv igjen om et minutt.";
export const KUTTET_SVAR = `\n\n[Svaret er kuttet ved ${MAKS_SVAR_BYTE} byte.]`;

export interface Verktøysvar {
  tekst: string;
  feil: boolean;
}

/** Skjemaene er skrevet for hånd med bare `type`, `properties` og `required`:
 *  et skjema laget fra zod har `$schema` og `additionalProperties`, som Gemini
 *  sine funksjonsdeklarasjoner kan avvise. */
export const VERKTØY = [
  {
    name: "fagwiki_sok",
    description:
      "Søker etter en tekst i fagwikien for Melosys (bokstavelig, uten regex, uavhengig av store og små bokstaver). " +
      `Gir sti, linjenummer, linjen og lenke til siden, høyst ${MAKS_TREFF} treff. ` +
      "Står ikke hele teksten noe sted, søkes det på hvert ord (uten fyllord og bøyningsendelser), " +
      "og sidene med flest av ordene vises først.",
    inputSchema: {
      type: "object",
      properties: {
        tekst: { type: "string", description: "Teksten det søkes etter, for eksempel et fagbegrep." },
        maks: { type: "integer", description: `Høyst så mange treff (1–${MAKS_TREFF}, standard ${STANDARD_TREFF}).` },
      },
      required: ["tekst"],
    },
  },
  {
    name: "fagwiki_les",
    description:
      `Leser én side i fagwikien med linjenummer, høyst ${MAKS_LINJER} linjer om gangen. ` +
      "Blir svaret for langt, stopper det tidligere og sier hvilken linje du leser videre fra.",
    inputSchema: {
      type: "object",
      properties: {
        relPath: { type: "string", description: "Sidens sti relativt til wikiens rot, slik fagwiki_sok viser den." },
        fra: { type: "integer", description: "Første linje som leses (standard 1)." },
        antall: { type: "integer", description: `Antall linjer (1–${MAKS_LINJER}, standard ${MAKS_LINJER}).` },
      },
      required: ["relPath"],
    },
  },
] as const;

/** Lenke til siden i muninns leser, absolutt med `base`. Chatten lager bare lenke av `[tekst](url)` eller `<url>`,
 *  og av dem bare når url-en er http(s). `( ) ! ' *` kodes også: chatten avslutter en markdown-lenke ved første `)`. */
export function sideLenke(relPath: string, base: string | null = null): string {
  const kodet = encodeURIComponent(relPath).replace(/[()!'*]/g, (t) => `%${t.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${base ?? ""}/wiki?wiki=${WIKI_NAVN}&relPath=${kodet}`;
}

/** Leserens adresse fra WIKI_READER_BASE_URL, uten skråstrek til slutt. Ikke satt gir `null`
 *  (relative lenker). En satt verdi som bryter en regel i AVVIST_LENKEBASE, gir `ugyldig`, med ett unntak:
 *  en tom `@` eller `:@` foran vertsnavnet godtas og fjernes. `http`/`https` kan stå med store bokstaver,
 *  og mellomrom til slutt avvises i stedet for å fjernes. Det som godtas, normaliseres av `new URL`:
 *  vertsnavnet får små bokstaver, standardporten fjernes, og `\` i stien blir `/`. */
export function lenkebase(env: Record<string, string | undefined>): { base: string | null } | "ugyldig" {
  const verdi = env.WIKI_READER_BASE_URL;
  if (verdi === undefined) return { base: null };
  // `new URL` godtar også `https:vert`, `http:///vert` og `https:\\vert` og gjør dem til `https://vert`.
  if (/[?#\s]/.test(verdi) || !/^https?:\/\/[^/\\]/i.test(verdi)) return "ugyldig";
  let url: URL;
  try {
    url = new URL(verdi);
  } catch {
    return "ugyldig";
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname || url.username || url.password) return "ugyldig";
  return { base: `${url.origin}${url.pathname.replace(/\/+$/, "")}` };
}

function liste(verdi: string | undefined): string[] {
  return (verdi ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => path.resolve(s));
}

/** Roten tjenes bare når den står i begge listene, sammenlignet som eksakte stier etter path.resolve. */
export function rotGodkjent(rot: string | undefined, env: Record<string, string | undefined>): boolean {
  if (!rot) return false;
  const r = path.resolve(rot);
  return liste(env.WIKI_MODEL_ROOTS).includes(r) && liste(env.WIKI_READONLY_ROOTS).includes(r);
}

const LINUX = process.platform === "linux";

/** På Linux godtas bare en rot uten symlenke i stien. Da er den konfigurerte stien selv
 *  ankeret håndtaket sjekkes mot, og en forelder som byttes mot en symlenke, flytter det ikke.
 *  macOS har symlenker i tmp-stiene (/tmp, /var), så der er ankeret realpath av roten. */
export function rotGjennomSymlenke(rot: string): boolean {
  if (!LINUX) return false;
  const r = path.resolve(rot);
  try {
    return realpathSync(r) !== r;
  } catch {
    return false;
  }
}

function ekteRot(rot: string): string | null {
  try {
    const ekte = realpathSync(rot);
    if (LINUX && ekte !== rot) return null;
    return statSync(ekte).isDirectory() ? ekte : null;
  } catch {
    return null;
  }
}

function innenfor(rot: string, p: string): boolean {
  const rel = path.relative(rot, p);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Nærmeste eksisterende sti oppover fra `p`, gjennom realpath. */
function ekteNærmeste(p: string): string | null {
  let cur = p;
  for (;;) {
    try {
      return realpathSync(cur);
    } catch {
      const opp = path.dirname(cur);
      if (opp === cur) return null;
      cur = opp;
    }
  }
}

type Avgrenset = { ok: true; relPath: string } | { ok: false; svar: Verktøysvar };

/** Holder `relPath` innenfor roten. Kjøres før lastesjekken, så en avvisning aldri skjules bak «lastes». */
export function avgrens(rot: string, relPath: unknown): Avgrenset {
  const avvist = { ok: false as const, svar: { tekst: AVVIST_STI, feil: true } };
  if (typeof relPath !== "string" || relPath.trim() === "" || relPath.includes("\0")) return avvist;
  if (path.isAbsolute(relPath) || /^[\\/]/.test(relPath)) return avvist;
  const rotAbs = path.resolve(rot);
  const abs = path.resolve(rotAbs, relPath);
  if (abs === rotAbs || !innenfor(rotAbs, abs)) return avvist;
  const rel = path.relative(rotAbs, abs).split(path.sep).join("/");
  const ikkeSide = { ok: false as const, svar: { tekst: IKKE_SIDE, feil: true } };
  const erSide = !rel.split("/").some((del) => del.startsWith(".")) && /\.md$/i.test(rel);
  // Uten roten kan realpath ikke sjekkes; da lastes wikien, og ingenting leses.
  const ekteR = ekteRot(rotAbs);
  if (!ekteR) return erSide ? { ok: false, svar: { tekst: LASTES, feil: false } } : ikkeSide;
  const ekte = ekteNærmeste(abs);
  if (ekte === null || !innenfor(ekteR, ekte)) return avvist;
  return erSide ? { ok: true, relPath: rel } : ikkeSide;
}

interface Sideliste {
  sider: string[];
  /** Mapper under MAKS_DYBDE som ikke ble gått gjennom. */
  dypeMapper: number;
  /** Gjennomgangen fant flere enn MAKS_FILER sider og tok bare med de første. */
  forMange: boolean;
}

/** Alle .md-filer under roten, sortert; serveren leser ikke .mdx. Hopper over punktum-navn
 *  (speilets markør, lås og midlertidige filer) og symlenker. */
export function finnSider(ekteR: string): Sideliste {
  const sider: string[] = [];
  let dypeMapper = 0;
  let forMange = false;
  const gå = (dir: string, dybde: number) => {
    if (dybde > MAKS_DYBDE) {
      dypeMapper++;
      return;
    }
    if (forMange) return;
    let oppføringer;
    try {
      oppføringer = readdirSync(path.join(ekteR, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of oppføringer) {
      if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) gå(rel, dybde + 1);
      else if (e.isFile() && /\.md$/i.test(e.name)) {
        // Merknaden settes først når side nummer MAKS_FILER + 1 finnes, så nøyaktig MAKS_FILER sider gir ingen.
        if (sider.length >= MAKS_FILER) forMange = true;
        else sider.push(rel);
      }
      if (forMange) return;
    }
  };
  gå("", 0);
  return { sider: sider.sort(), dypeMapper, forMange };
}

/** `[[mål]]`- og `[[mål|tekst]]`-lenker uten linjeskift, samme form som muninns
 *  WIKILINK_RE, lest lineært. Escape-tegn og `#anker` fjernes som i muninns
 *  `wikilinkTarget`; et rent `[[#anker]]` er ingen lenke. */
export function wikilenker(tekst: string): string[] {
  const mål = new Set<string>();
  let i = 0;
  while ((i = tekst.indexOf("[[", i)) !== -1) {
    let j = i + 2;
    while (j < tekst.length && tekst[j] !== "]" && tekst[j] !== "|" && tekst[j] !== "\n") j++;
    const rå = tekst.slice(i + 2, j);
    if (tekst[j] === "|") {
      j++;
      while (j < tekst.length && tekst[j] !== "]" && tekst[j] !== "\n") j++;
    }
    if (rå.length > 0 && tekst.startsWith("]]", j)) {
      let t = rå.replace(/\\/g, "").trim();
      const hash = t.indexOf("#");
      if (hash > 0) t = t.slice(0, hash).trim();
      if (hash !== 0 && t) mål.add(t);
      i = j + 2;
    } else {
      i = Math.max(j, i + 2);
    }
  }
  return [...mål];
}

const nøkkel = (s: string) => s.normalize("NFC").toLowerCase();

/** Løser et lenkemål som muninns `resolve` gjør for filnavn og stier: uten `/`
 *  mot sidens filnavn uten endelse, med `/` som sti fra roten (med `.md` når
 *  endelsen mangler). Bare .md-sider teller. Tittel og alias løses ikke. */
export function lagLøser(sider: string[]): (mål: string) => boolean {
  const navn = new Set<string>();
  const stier = new Set<string>();
  for (const s of sider) {
    stier.add(nøkkel(path.posix.normalize(s)));
    navn.add(nøkkel(path.posix.basename(s).replace(/\.md$/i, "")));
  }
  return (mål) => {
    const t = nøkkel(mål.trim());
    if (!t.includes("/")) return navn.has(t);
    if (/\.mdx?$/.test(t)) return stier.has(path.posix.normalize(t));
    return stier.has(path.posix.normalize(`${t}.md`));
  };
}

type Lastet = ({ lastet: true; ekteR: string } & Sideliste) | { lastet: false; svar: Verktøysvar };

/** Lastet betyr at index.md finnes og at minst 90 % av sidene den lenker til finnes.
 *  En index.md uten lenker kan ikke vise det, så den regnes som under lasting. */
export function lastestatus(rot: string): Lastet {
  const lastes = { lastet: false as const, svar: { tekst: LASTES, feil: false } };
  const ekteR = ekteRot(path.resolve(rot));
  if (!ekteR) return lastes;
  const indeks = lesFil(ekteR, "index.md");
  if (!indeks.ok) return lastes;
  const liste = finnSider(ekteR);
  const lenker = wikilenker(indeks.tekst);
  if (lenker.length === 0) return lastes;
  const løs = lagLøser(liste.sider);
  const funnet = lenker.filter(løs).length;
  if (funnet < Math.ceil(lenker.length * LASTET_ANDEL)) {
    return { lastet: false, svar: { tekst: `${LASTES} (${funnet} av ${lenker.length} sider i index.md er på plass.)`, feil: false } };
  }
  return { lastet: true, ekteR, ...liste };
}

function heltall(verdi: unknown, standard: number, min: number, maks: number): number {
  const n = typeof verdi === "number" ? verdi : typeof verdi === "string" && verdi.trim() !== "" ? Number(verdi) : NaN;
  if (!Number.isFinite(n)) return standard;
  return Math.min(maks, Math.max(min, Math.trunc(n)));
}

type Lest = { ok: true; tekst: string } | { ok: false; grunn: "mangler" | "for-stor" | "utenfor" | "byttet" };

/** Leser `rel` under den realpath-sjekkede roten `ekteR` (på Linux den konfigurerte stien selv). Filen åpnes først med
 *  O_NOFOLLOW (ingen symlenke i siste ledd) og O_NONBLOCK (en FIFO henger ikke),
 *  og det som leses, er filen bak håndtaket.
 *  På Linux avgjøres det om filen ligger innenfor roten, av stien kjernen oppgir
 *  for håndtaket (/proc/self/fd/<fd>). Kan den ikke leses, avvises filen. Ender
 *  stien på « (deleted)», har speilet erstattet filen etter åpningen.
 *  Uten /proc/self/fd (macOS, der testene også kjøres) må realpath av stien ligge
 *  innenfor roten og være samme fil (enhet og inode) som håndtaket. Den sjekken
 *  går på stien, ikke håndtaket, så en mappe som byttes fram og tilbake mot en
 *  symlenke mens den kjører, kan slippe gjennom en fil utenfor roten.
 *  Er filen byttet, prøves hele lesingen én gang til; er den byttet igjen, er
 *  grunnen «byttet». */
function lesFil(ekteR: string, rel: string): Lest {
  const første = lesFilÉnGang(ekteR, rel);
  return !første.ok && første.grunn === "byttet" ? lesFilÉnGang(ekteR, rel) : første;
}

const SLETTET = " (deleted)";

/** Hvor den åpnede filen ligger, sett fra håndtaket på Linux og fra stien ellers. */
function plassering(ekteR: string, sti: string, fd: number, st: { dev: number; ino: number }): "innenfor" | "utenfor" | "byttet" {
  if (LINUX) {
    let ekte: string;
    try {
      ekte = readlinkSync(`/proc/self/fd/${fd}`);
    } catch {
      return "utenfor";
    }
    // En relativ sti ville path.relative løse mot arbeidsmappen.
    if (!path.isAbsolute(ekte)) return "utenfor";
    if (ekte.endsWith(SLETTET)) return "byttet";
    return innenfor(ekteR, ekte) ? "innenfor" : "utenfor";
  }
  const ekte = realpathSync(sti);
  if (!innenfor(ekteR, ekte)) return "utenfor";
  let ekteSt;
  try {
    ekteSt = statSync(ekte);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "byttet";
    throw e;
  }
  return ekteSt.dev === st.dev && ekteSt.ino === st.ino ? "innenfor" : "byttet";
}

function lesFilÉnGang(ekteR: string, rel: string): Lest {
  const sti = path.join(ekteR, rel);
  let fd: number;
  try {
    fd = openSync(sti, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return { ok: false, grunn: "mangler" };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { ok: false, grunn: "mangler" };
    const sted = plassering(ekteR, sti, fd, st);
    if (sted !== "innenfor") return { ok: false, grunn: sted };
    if (st.size > MAKS_FILSTØRRELSE) return { ok: false, grunn: "for-stor" };
    // Høyst st.size byte, så en fil som vokser etter fstat heller ikke leses forbi grensen.
    const buf = Buffer.alloc(st.size);
    let lest = 0;
    for (let n; lest < buf.length && (n = readSync(fd, buf, lest, buf.length - lest, null)) > 0; ) lest += n;
    return { ok: true, tekst: buf.toString("utf8", 0, lest) };
  } catch {
    return { ok: false, grunn: "mangler" };
  } finally {
    closeSync(fd);
  }
}

const grafemer = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const byte = (s: string) => Buffer.byteLength(s, "utf8");

/** Antall kodepunkter, enheten for «tegn» i grensene og kuttemerkene. */
export function tegn(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Kutter `tekst` til høyst `maks` tegn og, med merket, høyst `maksByte` byte UTF-8,
 *  på en grafemgrense, så verken en emoji eller en bokstav med aksent deles. */
export function kutt(tekst: string, maks: number, merke = "…", maksByte = Infinity): string {
  const hel = tekst.toWellFormed();
  if ((hel.length <= maks || tegn(hel) <= maks) && byte(hel) <= maksByte) return hel;
  const plass = maksByte - byte(merke);
  let slutt = 0;
  let n = 0;
  let b = 0;
  for (const { segment } of grafemer.segment(hel)) {
    n += tegn(segment);
    b += byte(segment);
    if (n > maks || b > plass) break;
    slutt += segment.length;
  }
  return `${hel.slice(0, slutt)}${merke}`;
}

export const ekko = (tekst: string) => kutt(tekst, MAKS_EKKO);

type Verktøy = (rot: string | undefined, env: Record<string, string | undefined>, args: Record<string, unknown>) => Verktøysvar;

/** Kaller verktøyet `navn` og kutter svaret, også feilmeldinger, til MAKS_SVAR_BYTE. Kaster aldri. */
export function kallVerktøy(
  rot: string | undefined,
  env: Record<string, string | undefined>,
  navn: unknown,
  args: unknown,
  verktøy: Record<string, Verktøy> = { fagwiki_sok: søk, fagwiki_les: les },
): Verktøysvar {
  let svar: Verktøysvar;
  try {
    const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
    const v = typeof navn === "string" && Object.hasOwn(verktøy, navn) ? verktøy[navn]! : null;
    svar = v ? v(rot, env, a) : { tekst: `Ukjent verktøy: ${ekko(String(navn))}`, feil: true };
  } catch {
    svar = { tekst: "Verktøyet feilet uventet. Prøv igjen.", feil: true };
  }
  return { tekst: kutt(svar.tekst, Infinity, KUTTET_SVAR, MAKS_SVAR_BYTE), feil: svar.feil };
}

export function søk(rot: string | undefined, env: Record<string, string | undefined>, args: Record<string, unknown>): Verktøysvar {
  if (!rot || !rotGodkjent(rot, env)) return { tekst: AVVIST_ROT, feil: true };
  if (rotGjennomSymlenke(rot)) return { tekst: AVVIST_SYMLENKEROT, feil: true };
  const lenker = lenkebase(env);
  if (lenker === "ugyldig") return { tekst: AVVIST_LENKEBASE, feil: true };
  const tekst = typeof args.tekst === "string" ? args.tekst.normalize("NFC") : "";
  if (tekst.trim() === "") return { tekst: "Oppgi en tekst å søke etter.", feil: true };
  const maks = heltall(args.maks, STANDARD_TREFF, 1, MAKS_TREFF);
  const status = lastestatus(rot);
  if (!status.lastet) return status.svar;
  const nål = tekst.toLowerCase();
  // Plass til hode og hale med et tall på inntil 12 sifre.
  const tall = "9".repeat(12);
  let brukt = byte(hode(tall, tekst)) + byte(søkHale(tall)) + byte(grensemerknad(Number(tall), Number(tall), true));
  let fullt = false;
  const treff: string[] = [];
  let totalt = 0;
  let store = 0;
  for (const rel of status.sider) {
    if (!/\.md$/i.test(rel)) continue;
    const innhold = lesFil(status.ekteR, rel);
    if (!innhold.ok) {
      if (innhold.grunn === "for-stor") store++;
      continue;
    }
    const linjer = innhold.tekst.split(/\r?\n/);
    for (let i = 0; i < linjer.length; i++) {
      if (!linjer[i]!.normalize("NFC").toLowerCase().includes(nål)) continue;
      totalt++;
      if (fullt || treff.length >= maks) continue;
      const linje = `${rel}:${i + 1}: ${kutt(linjer[i]!.trim(), MAKS_LINJELENGDE)}\n  lenke: ${sideLenke(rel, lenker.base)}`;
      const størrelse = byte(linje) + 1;
      if (brukt + størrelse > MAKS_SVAR_BYTE) fullt = true;
      else {
        treff.push(linje);
        brukt += størrelse;
      }
    }
  }
  const merknad = grensemerknad(store, status.dypeMapper, status.forMange);
  if (totalt === 0) {
    const ord = ordsøk(status.ekteR, status.sider, tekst, maks, lenker.base);
    const utelatt = utelatteOrd(tekst);
    if (ord) return { tekst: `${ord}${utelatt}${merknad}`, feil: false };
    return { tekst: `Ingen treff for «${ekko(tekst)}» i fagwikien.${utelatt}${merknad}`, feil: false };
  }
  const flere = totalt - treff.length;
  return { tekst: `${hode(String(totalt), tekst)}${treff.join("\n")}${flere > 0 ? søkHale(String(flere)) : ""}${merknad}`, feil: false };
}

export const STOPPORD = new Set(
  ("og i på til av for med som er en et ei den det de der når hvis om at å ikke noe nav har hva hvordan hvor hvilke hvilken " +
    "skal kan vil må blir ble bli være vært tas fra eller men seg sin sitt sine ved under etter over per mellom dette denne " +
    "disse også bare alle annen annet andre jeg du vi dere meg oss da så nå").split(" "),
);
/** Lengste endelse først. Ordet beholder minst fire tegn, så korte ord ikke blir til et vilkårlig prefiks. */
const ENDELSER = ["ene", "ane", "ende", "ets", "ens", "er", "en", "et", "ar", "e", "a"];

export function stamme(ord: string): string {
  for (const e of ENDELSER) if (ord.endsWith(e) && ord.length - e.length >= 4) return ord.slice(0, -e.length);
  return ord;
}

const ORDMØNSTER = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu;

/** Søkeordene i `tekst`: uten fyllord, med endelsen fjernet og uten like ord. Et ord under tre tegn tas bare med når det har et siffer (A1). */
export function søkeord(tekst: string): string[] {
  const ord = tekst.toLowerCase().match(ORDMØNSTER) ?? [];
  const valgt = ord.filter((o) => !STOPPORD.has(o) && (o.length >= 3 || (o.length >= 2 && /\p{N}/u.test(o))));
  return [...new Set(valgt.map(stamme))];
}

/** Hvor mange av `n` søkeord en side må ha: alle når det er ett eller to, ellers minst halvparten og minst to. */
export const kravAntall = (n: number) => (n <= 2 ? n : Math.max(2, Math.ceil(n / 2)));

const LINJER_PER_SIDE = 2;
/** Flere ord enn dette i søketeksten brukes ikke; hvert ord sjekkes mot hver linje i hele wikien. */
const MAKS_SØKEORD = 20;
/** Vanlige BM25-verdier: k1 demper gjentatte treff, b hvor mye en lang side trekkes ned. */
const K1 = 1.2;
const B = 0.75;

/** Merknaden når søketeksten har flere ord enn ordsøket bruker; tom ellers. */
export function utelatteOrd(tekst: string): string {
  const n = søkeord(tekst).length;
  return n > MAKS_SØKEORD ? `\n\nMerk: Bare de ${MAKS_SØKEORD} første av ${n} søkeord ble brukt.` : "";
}

/** Søkeordene som står fritt på linjen: et ord telles i et ord på linjen bare når det samme ordet på linjen
 *  ikke også har et lengre søkeord som inneholder det («pliktig» i «et pliktig medlem», ikke i «skattepliktig»).
 *  Linjen deles i ord bare når et treff kan ligge inne i et lengre søkeord; tiden er lineær i linjens lengde. */
function friOrd(l: string, ord: string[], lengre: Map<string, string[]>): string[] {
  const her = ord.filter((o) => l.includes(o));
  if (!her.some((o) => lengre.get(o)!.length > 0)) return her;
  const linjeord = l.match(ORDMØNSTER) ?? [];
  return her.filter((o) => {
    const større = lengre.get(o)!;
    return linjeord.some((t) => t.includes(o) && !større.some((p) => t.includes(p)));
  });
}

interface Sidefunn {
  rel: string;
  ord: string[];
  poeng: number;
  linjer: { nr: number; linje: string; antall: number }[];
}

/** Reserven når hele teksten ikke står noe sted. En side må ha nok av søkeordene (kravAntall);
 *  sidene rangeres etter hvor mange av ordene de har, så etter BM25 med antall linjer som sidelengde,
 *  så ord som står på få sider, teller mer, og en lang side ikke vinner bare fordi den er lang.
 *  `null` når teksten bare har ett ord som ikke ble endret, eller når ingen side har nok av ordene. */
function ordsøk(ekteR: string, sider: string[], tekst: string, maks: number, base: string | null): string | null {
  const ord = søkeord(tekst).slice(0, MAKS_SØKEORD);
  const hel = tekst.trim().toLowerCase();
  if (ord.length === 0 || (ord.length === 1 && ord[0] === hel)) return null;
  const krav = kravAntall(ord.length);
  const lengre = new Map(ord.map((o) => [o, ord.filter((p) => p !== o && p.includes(o))]));
  const kandidater: { rel: string; tf: Map<string, number>; linjetall: number; linjer: Sidefunn["linjer"] }[] = [];
  const df = new Map<string, number>();
  let lestSider = 0;
  let linjerTotalt = 0;
  for (const rel of sider) {
    const innhold = lesFil(ekteR, rel);
    if (!innhold.ok) continue;
    const linjer = innhold.tekst.split(/\r?\n/);
    lestSider++;
    linjerTotalt += linjer.length;
    const tf = new Map<string, number>();
    const beste: Sidefunn["linjer"] = [];
    for (let i = 0; i < linjer.length; i++) {
      const l = linjer[i]!.normalize("NFC").toLowerCase();
      const her = friOrd(l, ord, lengre);
      if (her.length === 0) continue;
      for (const o of her) tf.set(o, (tf.get(o) ?? 0) + 1);
      beste.push({ nr: i + 1, linje: linjer[i]!, antall: her.length });
    }
    if (tf.size === 0) continue;
    for (const o of tf.keys()) df.set(o, (df.get(o) ?? 0) + 1);
    kandidater.push({ rel, tf, linjetall: linjer.length, linjer: beste });
  }
  const snitt = linjerTotalt / Math.max(1, lestSider);
  const funn: Sidefunn[] = [];
  for (const k of kandidater) {
    const egne = ord.filter((o) => k.tf.has(o));
    if (egne.length < krav) continue;
    let poeng = 0;
    for (const o of egne) {
      const n = df.get(o)!;
      const t = k.tf.get(o)!;
      poeng += Math.log(1 + (lestSider - n + 0.5) / (n + 0.5)) * ((t * (K1 + 1)) / (t + K1 * (1 - B + (B * k.linjetall) / snitt)));
    }
    k.linjer.sort((a, b) => b.antall - a.antall || a.nr - b.nr);
    funn.push({ rel: k.rel, ord: egne, poeng, linjer: k.linjer.slice(0, LINJER_PER_SIDE) });
  }
  if (funn.length === 0) return null;
  funn.sort((a, b) => b.ord.length - a.ord.length || b.poeng - a.poeng || (a.rel < b.rel ? -1 : 1));
  const visteOrd = (liste: string[]) => kutt(liste.map((o) => `«${o}»`).join(", "), MAKS_EKKO);
  const hode =
    `Ingen treff for hele teksten «${ekko(tekst)}». Sider med flest av ordene ${visteOrd(ord)} ` +
    `(${funn.length} ${funn.length === 1 ? "side" : "sider"}, de beste først; les sidene før du svarer):\n\n`;
  const hale = (flere: number) => `\n\n…og ${flere} ${flere === 1 ? "side" : "sider"} til. Søk mer presist for å se dem.`;
  let brukt = byte(hode) + byte(hale(99_999)) + byte(grensemerknad(99_999, 99_999, true)) + byte(utelatteOrd(tekst));
  const blokker: string[] = [];
  for (const f of funn.slice(0, maks)) {
    const linjer = f.linjer.map((l) => `${f.rel}:${l.nr}: ${kutt(l.linje.trim(), MAKS_LINJELENGDE)}`).join("\n");
    const blokk = `${f.rel} — ${f.ord.length} av ${ord.length} ord (${kutt(f.ord.join(", "), MAKS_EKKO)})\n${linjer}\n  lenke: ${sideLenke(f.rel, base)}`;
    const størrelse = byte(blokk) + 2;
    if (brukt + størrelse > MAKS_SVAR_BYTE) break;
    blokker.push(blokk);
    brukt += størrelse;
  }
  const flere = funn.length - blokker.length;
  return `${hode}${blokker.join("\n\n")}${flere > 0 ? hale(flere) : ""}`;
}

/** Sier hvilke sider grensene holdt utenfor søket; tom når ingen ble holdt utenfor. */
function grensemerknad(store: number, dypeMapper: number, forMange: boolean): string {
  const deler: string[] = [];
  if (store > 0) deler.push(`${store} ${store === 1 ? "side" : "sider"} over 4 MB ble ikke søkt i.`);
  if (dypeMapper > 0) deler.push(`${dypeMapper} ${dypeMapper === 1 ? "mappe" : "mapper"} dypere enn ${MAKS_DYBDE} mapper ble ikke søkt i.`);
  if (forMange) deler.push(`Søket stoppet etter 20 000 sider; resten ble ikke søkt i.`);
  return deler.length > 0 ? `\n\nMerk: ${deler.join(" ")}` : "";
}

const hode = (totalt: string, tekst: string) => `${totalt} treff for «${ekko(tekst)}» i fagwikien:\n\n`;
const søkHale = (flere: string) => `\n\n…og ${flere} treff til. Søk mer presist for å se dem.`;

export function les(rot: string | undefined, env: Record<string, string | undefined>, args: Record<string, unknown>): Verktøysvar {
  if (!rot || !rotGodkjent(rot, env)) return { tekst: AVVIST_ROT, feil: true };
  if (rotGjennomSymlenke(rot)) return { tekst: AVVIST_SYMLENKEROT, feil: true };
  const lenker = lenkebase(env);
  if (lenker === "ugyldig") return { tekst: AVVIST_LENKEBASE, feil: true };
  const sti = avgrens(rot, args.relPath);
  if (!sti.ok) return sti.svar;
  const status = lastestatus(rot);
  if (!status.lastet) return status.svar;
  let relPath = sti.relPath;
  let innhold = lesFil(status.ekteR, relPath);
  // Speilets filnavn er NFC; en sti i NFD finner dem ikke på Linux. Eksakt stavemåte først.
  const nfc = relPath.normalize("NFC");
  if (!innhold.ok && innhold.grunn === "mangler" && nfc !== relPath) {
    const nfcSti = avgrens(rot, nfc);
    if (!nfcSti.ok) return nfcSti.svar;
    const nfcInnhold = lesFil(status.ekteR, nfcSti.relPath);
    if (nfcInnhold.ok || nfcInnhold.grunn !== "mangler") {
      innhold = nfcInnhold;
      relPath = nfcSti.relPath;
    }
  }
  if (!innhold.ok) {
    if (innhold.grunn === "utenfor") return { tekst: AVVIST_STI, feil: true };
    if (innhold.grunn === "byttet") return { tekst: LASTES, feil: false };
    if (innhold.grunn === "for-stor") return { tekst: `«${ekko(relPath)}» er for stor til å leses: fagwiki_les leser bare sider på høyst 4 MB.`, feil: true };
    return { tekst: `Fant ingen side «${ekko(relPath)}» i fagwikien. Bruk fagwiki_sok for å finne riktig sti.`, feil: true };
  }
  const linjer = innhold.tekst.split(/\r?\n/);
  if (linjer.length > 1 && linjer[linjer.length - 1] === "") linjer.pop();
  const fra = heltall(args.fra, 1, 1, Number.MAX_SAFE_INTEGER);
  const antall = heltall(args.antall, MAKS_LINJER, 1, MAKS_LINJER);
  if (fra > linjer.length) return { tekst: `«${ekko(relPath)}» har bare ${linjer.length} linjer.`, feil: true };
  const sisteMulige = Math.min(linjer.length, fra + antall - 1);
  const bredde = String(sisteMulige).length;
  const hode = (til: number) => `${relPath} (linje ${fra}–${til} av ${linjer.length})\nlenke: ${sideLenke(relPath, lenker.base)}\n\n`;
  const hale = (til: number) => (til < linjer.length ? `\n\nSiden fortsetter: les videre med fra=${til + 1}.` : "");
  // Hode og hale med det største linjenummeret er like lange eller lengre enn de som blir brukt.
  const ramme = byte(hode(sisteMulige)) + byte(hale(sisteMulige - 1));
  const kropp: string[] = [];
  let brukt = ramme;
  let til = fra - 1;
  while (til < sisteMulige) {
    const l = linjer[til]!;
    const nr = `${String(til + 1).padStart(bredde)}: `;
    // Den første linjen vises alltid, kuttet til plassen som er igjen, så fra=N alltid går framover.
    const plass = kropp.length === 0 ? MAKS_SVAR_BYTE - brukt - byte(nr) - 1 : Infinity;
    const linje = `${nr}${kutt(l, MAKS_LESELINJE, ` … [linjen er kuttet, ${tegn(l)} tegn]`, plass)}`;
    const størrelse = byte(linje) + 1;
    if (kropp.length > 0 && brukt + størrelse > MAKS_SVAR_BYTE) break;
    kropp.push(linje);
    brukt += størrelse;
    til++;
  }
  return { tekst: `${hode(til)}${kropp.join("\n")}${hale(til)}`, feil: false };
}
