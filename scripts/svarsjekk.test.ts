// Velkomstteksten lover at svar fra fagwikien blir sjekket. Det holder bare når
// boten ber om det i config.json, og når muninn-SHA-en kjenner innstillingen.
// Eksempelspørsmålene i en tom samtale kommer på samme måte fra startPage.
// Under: innstillingene i config.json, og varselet om en for gammel SHA i
// deploy.yml og i deploy.sh. Begge bruker svarsjekk-finnes.sh.
import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { VERKTØY } from "../build/wiki-sok-kjerne.ts";
import { stegKropp } from "./arbeidsflyt-steg.ts";
import { deploySh, MUNINN_SHA } from "./deploy-sh-stubb.ts";

const rot = path.join(import.meta.dir, "..");
const les = (...del: string[]) => readFileSync(path.join(rot, ...del), "utf8");
const BOT = les("bots", "melosys", "config.json");
const bot = JSON.parse(BOT);

// openNote: 3 til 100 tegn med minst én bokstav eller ett tall, og ingen
// markdown, fordi muninn leter i teksten slik leseren ser den. Et tegn som ikke
// er markdown der det står, er lov: «a_b», «2 * 3», «[utkast] om satser».
const MARKDOWN = [
  /^(?:>|\||#{1,6} |[-*+] |\d+[.)] |\[[ x]\] |\[![\w-]+\])/i, // først på linjen: sitat, tabell, overskrift, liste, boks
  /(?<![`\\])(`+)(?!`).*?(?<!`)\1(?!`)/, // kode
  /\*\*|~~|(?<!\w)([*_])(?:(?!\1).)+\1(?!\w)/, // fet, overstreket, kursiv
  /\[\[[^\]|]+(?:\|[^\]]*)?\]\]|\[[^\]]+\]\([^)]+\)|<https?:\/\/[^>]+>/, // lenker
  /<(Verdict|Pill|Fact|Check)\b[^>]*(?:\/>|>.*<\/\1>)/, // muninns egne merker
];
const erRentOrd = (v: unknown) => {
  if (typeof v !== "string") return false;
  const ord = v.normalize("NFC").trim().replace(/\s+/g, " ");
  const lengde = [...ord].length;
  return lengde >= 3 && lengde <= 100 && /[\p{L}\p{N}]/u.test(ord) && !MARKDOWN.some((m) => m.test(ord));
};

describe("bots/melosys/config.json", () => {
  // Et navn som ikke stemmer, stopper ingenting: muninn regner da wikien som en
  // annen kilde, lar være å sjekke svaret, og sier det med én linje i loggen.
  test("answerSources nevner nøyaktig verktøyene build/wiki-sok.ts gir, hvis den er satt", () => {
    if (!("answerSources" in bot)) return;
    expect(bot.answerSources).toEqual({ tools: VERKTØY.map((v) => v.name) });
  });

  test("startsiden, hvis den er satt, gjelder den første wikien i WIKI_EXTRA: den /wiki gir en nettleser som ikke har åpnet en wiki før", () => {
    if (!("startPage" in bot)) return;
    const env = (Bun.YAML.parse(les("nais", "app.yaml").replace(/\{\{\s*\w+\s*\}\}/g, "x")) as {
      spec: { env: { name: string; value?: string }[] };
    }).spec.env;
    const ekstra = env.filter((e) => e.name === "WIKI_EXTRA").map((e) => e.value!.split(",")[0]!.split("=")[0]);
    expect(ekstra).toEqual([bot.startPage.wiki]);
  });

  // Reglene og grensene er fra muninns src/bots/start-page.ts. Ett galt felt der
  // gjør at hele blokken overses, og et ukjent felt overses, begge med bare en
  // linje i poddens logg.
  test("hvert felt i startPage er et muninn kjenner og godtar", () => {
    if (!("startPage" in bot)) return;
    const tekst = (v: unknown) => typeof v === "string" && v.trim() !== "";
    const mappe = (v: unknown) => {
      if (typeof v !== "string" || v.trim().startsWith("/")) return false;
      const deler = v.trim().split("/").filter((d) => d && d !== ".");
      return deler.length > 0 && !deler.includes("..");
    };
    const godtar = new Map<string, (v: unknown) => boolean>([
      ["wiki", tekst],
      ["folders", (v) => Array.isArray(v) && v.length > 0 && v.every(mappe)],
      ["heading", tekst],
      ["note", (v) => v === undefined || tekst(v)],
      ["examples", (v) => v === undefined || (Array.isArray(v) && v.length <= 4 && v.every((e) => tekst(e) && [...e.trim()].length <= 300))],
      ["openNote", (v) => v === undefined || erRentOrd(v)],
    ]);
    const felt = new Set([...godtar.keys(), ...Object.keys(bot.startPage)]);
    expect([...felt].filter((f) => !godtar.get(f)?.(bot.startPage[f]))).toEqual([]);
  });

  // Alle er prøvd i muninn (d72cbb41): den avviser de første og godtar de andre.
  // Noen få sære verdier dømmer de to reglene ulikt, som «<Fact:/>».
  test("openNote: regelen her avviser og godtar disse verdiene som muninn", () => {
    const avvist = [
      "1. x", "1) x", "| x", "...", "---", "ab", " ab ", "x".repeat(101), null, 123,
      "- abc", "# abc", "> abc", "[x] abc", "[!note] abc", "`abc`", "**abc", "~~abc~~", "*abc*", "_abc_",
      "[[abc]]", "[abc](x.md)", "<https://a.no>", "<Fact>abc</Fact>",
    ];
    const godtatt = [
      "ikke avklart med fag", "abc", `a${" ".repeat(100)}b`, "§ 2", "x".repeat(100), `a${"🙂".repeat(99)}`, "e\u0301".repeat(100),
      "a_b", "a_b_ c", "a*b*c", "2 * 3", "a ` b", "1.a", "#abc", "-abc", "abc|", "[utkast] om satser", "a < b", "<b>abc</b>",
    ];
    expect(avvist.filter(erRentOrd)).toEqual([]);
    expect(godtatt.filter((v) => !erRentOrd(v))).toEqual([]);
  });
});

const STEG = "Warn when the muninn ref does not know a setting of the bot";
const DEPLOY_YML = les(".github", "workflows", "deploy.yml");
const REGEL = path.join(import.meta.dir, "svarsjekk-finnes.sh");
const SVAR = "  answerSources?: AnswerSourcesConfig;\n";
const START = "  startPage?: StartPageConfig;\n";
const MED = SVAR + START;
const UTEN = "  alertDigest?: AlertDigestConfig;\n";
const PÅ = '{"answerSources":{"tools":["fagwiki_les"]},"startPage":{"wiki":"melosys-fagwiki"}}';
const BARE_SVAR = '{"answerSources":{"tools":["fagwiki_les"]}}';
const BARE_START = '{"startPage":{"wiki":"melosys-fagwiki"}}';
const AV = '{"connector":"openai-compat"}';
const KJENNER_IKKE = "denne muninn-SHA-en kjenner ikke alt i bots/melosys/config.json.";
const UTEN_SVAR = " answerSources: svar blir ikke sjekket mot wikien, selv om velkomstteksten lover det.";
const UTEN_START = " startPage: fagwikiens førsteside har ingen boks å spørre i, og en tom samtale har ingen eksempelspørsmål.";
const NYERE = " En nyere SHA kan rette det";
const KJENNER = "denne muninn-SHA-en kjenner answerSources og startPage";
const INGENTING = "bots/melosys/config.json setter verken answerSources eller startPage, så ingenting å sjekke";
// Hver innstilling varsles for seg, og bare når boten har den: [config.json, config.ts, det som mangler].
const MANGLER = [
  [PÅ, UTEN, UTEN_SVAR + UTEN_START],
  [PÅ, SVAR, UTEN_START],
  [PÅ, START, UTEN_SVAR],
  [BARE_SVAR, UTEN, UTEN_SVAR],
  [BARE_START, UTEN, UTEN_START],
] as const;

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-svarsjekk-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function vakt(config: string | null, configTs: string | null, medRegel = true) {
  const dir = path.join(tmp, String(++n));
  for (const d of ["deploy/bots/melosys", "deploy/scripts", "muninn/src/bots"]) mkdirSync(path.join(dir, d), { recursive: true });
  if (medRegel) copyFileSync(REGEL, path.join(dir, "deploy", "scripts", path.basename(REGEL)));
  if (config !== null) writeFileSync(path.join(dir, "deploy", "bots", "melosys", "config.json"), config);
  if (configTs !== null) writeFileSync(path.join(dir, "muninn", "src", "bots", "config.ts"), configTs);
  // Som Actions kjører et steg uten `shell:`: `bash -e {0}`.
  const skript = path.join(dir, "steg.sh");
  writeFileSync(skript, stegKropp(DEPLOY_YML, STEG)!);
  const r = Bun.spawnSync(["bash", "-e", skript], { cwd: dir });
  return { kode: r.exitCode, ut: r.stdout.toString() };
}

describe("deploy.yml: varselet om at muninn-refen ikke kjenner en innstilling", () => {
  test("steget kjører i hver deploy: ingen betingelse, etter begge utsjekkene og før deployen", () => {
    const steg = (Bun.YAML.parse(DEPLOY_YML) as { jobs: Record<string, { steps: Record<string, any>[] }> }).jobs["build-and-deploy"]!.steps;
    const nr = steg.findIndex((s) => s.name === STEG);
    expect(Object.keys(steg[nr]!).sort()).toEqual(["name", "run"]);
    const utsjekk = steg.flatMap((s, i) => (/^actions\/checkout@/.test(s.uses ?? "") ? [i] : []));
    expect(utsjekk).toHaveLength(2);
    expect(nr).toBeGreaterThan(Math.max(...utsjekk));
    expect(nr).toBeLessThan(steg.findIndex((s) => /^nais\/deploy\//.test(s.uses ?? "")));
  });

  test("en ref som kjenner innstillingene boten har: ingen varsel", () => {
    expect(vakt(PÅ, MED)).toEqual({ kode: 0, ut: `${KJENNER}\n` });
    expect(vakt(BARE_SVAR, SVAR)).toEqual({ kode: 0, ut: "denne muninn-SHA-en kjenner answerSources\n" });
  });

  // Et varsel og ikke en stopp: en stopp ville nektet tilbakerulling.
  test("en eldre ref: varsler, men stopper ikke", () => {
    // Én linje: Actions tar bare den første med i varselet.
    for (const [config, configTs, mangler] of MANGLER) {
      expect(vakt(config, configTs)).toEqual({ kode: 0, ut: `::warning::${KJENNER_IKKE}${mangler}${NYERE}\n` });
    }
  });

  test("boten uten innstillingene: ingenting å sjekke", () => {
    expect(vakt(AV, UTEN)).toEqual({ kode: 0, ut: `${INGENTING}\n` });
  });

  test("en fil som ikke kan leses, varsler i stedet for å tie", () => {
    for (const r of [vakt(null, MED), vakt("", MED), vakt("{", MED), vakt("[]", MED), vakt(PÅ, null), vakt(PÅ, MED, false)]) {
      expect(r.kode).toBe(0);
      expect(r.ut).toStartWith("::warning::fikk ikke sjekket om");
    }
  });
});

describe("deploy.sh: det samme varselet før workflowen startes", () => {
  // app.yaml uten CHAT_TEXT_RETENTION_DAYS, så bare varselet om innstillingene kan slå til.
  const kjør = (filer: Record<string, string>, dryRun: string, utenTmpMappe = false) =>
    deploySh(path.join(tmp, String(++n)), { "nais/app.yaml": "spec:\n", "src/config.ts": "\n", ...filer }, dryRun, utenTmpMappe);

  test("en eldre SHA: tørrkjøringen varsler og fullfører", () => {
    for (const [config, configTs, mangler] of MANGLER) {
      const r = kjør({ "bots/melosys/config.json": config, "src/bots/config.ts": configTs }, "1");
      expect(r.ut).toContain(`\n  ADVARSEL: ${KJENNER_IKKE}${mangler}${NYERE}\n`);
      expect({ kode: r.kode, feil: r.feil, startet: r.startet, rester: r.rester }).toEqual({ kode: 0, feil: "", startet: "", rester: [] });
    }
  });

  test("en eldre SHA: en ekte deploy varsler og går videre til å starte workflowen", () => {
    const r = kjør({ "bots/melosys/config.json": PÅ, "src/bots/config.ts": UTEN }, "");
    expect(r.ut).toContain(`\n  ADVARSEL: ${KJENNER_IKKE}`);
    expect(r.startet).toContain(`-f muninn_ref=${MUNINN_SHA}`);
  });

  test("en SHA som kjenner innstillingene, og en bot uten dem: ingen advarsel", () => {
    for (const [config, configTs, linje] of [[PÅ, MED, KJENNER], [AV, UTEN, INGENTING]] as const) {
      const r = kjør({ "bots/melosys/config.json": config, "src/bots/config.ts": configTs }, "1");
      expect(r.ut).toContain(`\n${linje}\n`);
      expect(r.ut).not.toContain("ADVARSEL");
      expect({ kode: r.kode, feil: r.feil }).toEqual({ kode: 0, feil: "" });
    }
  });

  // Regelen kjører ikke da, så teksten er deploy.sh sin egen. Linjeskiftet til slutt skiller den fra regelens.
  test("kan ikke lage en midlertidig mappe: varsler og går videre til å starte workflowen", () => {
    const r = kjør({ "bots/melosys/config.json": PÅ, "src/bots/config.ts": MED }, "", true);
    expect(r.ut).toContain("\n  ADVARSEL: fikk ikke sjekket om denne muninn-SHA-en kjenner innstillingene til boten\n");
    expect(r.startet).toContain(`-f muninn_ref=${MUNINN_SHA}`);
  });

  test("en fil som ikke kan hentes: varsler og fullfører", () => {
    for (const filer of [{ "src/bots/config.ts": MED }, { "bots/melosys/config.json": PÅ }]) {
      const r = kjør(filer, "1");
      expect(r.ut).toContain("\n  ADVARSEL: fikk ikke sjekket om denne muninn-SHA-en kjenner innstillingene til boten");
      expect({ kode: r.kode, feil: r.feil }).toEqual({ kode: 0, feil: "" });
    }
  });
});
