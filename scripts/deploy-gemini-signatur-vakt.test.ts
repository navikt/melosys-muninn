// deploy.yml-steget «A Gemini 3+ bot model needs a muninn ref carrying #1003»:
// run-kroppen kjøres mot et lokalt git-repo med en grunn klone, slik
// actions/checkout lager den. Gemini 3 og senere krever at tankesignaturen
// sendes tilbake på hvert verktøykall, og det gjør muninn først fra #1003.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stegKropp } from "./arbeidsflyt-steg.ts";

const ROT = path.join(import.meta.dir, "..");
const YML = readFileSync(path.join(ROT, ".github", "workflows", "deploy.yml"), "utf8");
const STEG = "A Gemini 3+ bot model needs a muninn ref carrying #1003";
/** RuneLind/muninn#1003: «Send Gemini's thought signature back with each tool call». */
const PR_1003 = "283e85ccdf7c8ac2f13cbbda10cb582bfa54cea9";
const EKTE_MODELL = JSON.parse(readFileSync(path.join(ROT, "bots", "melosys", "config.json"), "utf8")).model as string;

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-gemini-signatur-vakt-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

// Et oppdiktet «muninn»: A → MIN → B på main, og C på en sidegren fra A.
const kilde = path.join(tmp, "kilde");
mkdirSync(kilde);
git(kilde, "init", "-q", "-b", "main");
git(kilde, "config", "uploadpack.allowAnySHA1InWant", "true");
const commit = (melding: string) => {
  writeFileSync(path.join(kilde, "f.txt"), `${melding}\n`);
  git(kilde, "add", "f.txt");
  git(kilde, "commit", "-q", "-m", melding);
  return git(kilde, "rev-parse", "HEAD");
};
const A = commit("a");
const MIN = commit("min");
const B = commit("b");
git(kilde, "checkout", "-q", "-b", "side", A);
const C = commit("c");
git(kilde, "checkout", "-q", "main");

const kropp = stegKropp(YML, STEG);

let n = 0;
/** Kjører steget som Actions gjør (`bash -e`), med én bot per modell og en grunn klone av `sha`. */
function vakt(modeller: (string | null)[], sha: string, opts: { kilde?: string } = {}) {
  const dir = path.join(tmp, `kjøring-${++n}`);
  modeller.forEach((modell, i) => {
    const bot = path.join(dir, "deploy", "bots", `bot${i}`);
    mkdirSync(bot, { recursive: true });
    writeFileSync(path.join(bot, "config.json"), JSON.stringify(modell === null ? { connector: "openai-compat" } : { model: modell }));
  });
  mkdirSync(path.join(dir, "deploy"), { recursive: true });
  const m = path.join(dir, "muninn");
  mkdirSync(m);
  git(m, "init", "-q");
  git(m, "remote", "add", "origin", `file://${kilde}`);
  git(m, "fetch", "-q", "--no-tags", "--depth=1", "origin", sha);
  git(m, "checkout", "-q", "FETCH_HEAD");
  if (opts.kilde !== undefined) git(m, "remote", "set-url", "origin", opts.kilde);
  const skript = path.join(dir, "steg.sh");
  writeFileSync(skript, kropp!);
  const r = Bun.spawnSync(["bash", "-e", skript], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, MUNINN_SHA: sha, SIGNATURE_MIN_COMMIT: MIN },
  });
  return { kode: r.exitCode, ut: r.stdout.toString() + r.stderr.toString() };
}

describe("deploy.yml: Gemini 3+ krever en muninn-ref med #1003", () => {
  test("steget finnes og fester #1003", () => {
    expect(kropp).toContain("merge-base --is-ancestor");
    const start = YML.indexOf(`- name: ${STEG}`);
    const neste = YML.indexOf("\n      - name:", start + 1);
    expect(YML.slice(start, neste)).toContain(`SIGNATURE_MIN_COMMIT: ${PR_1003}`);
  });

  test("den ekte boten bruker en modell vakten gjelder for", () => {
    expect(vakt([EKTE_MODELL], A).kode).toBe(1);
  });

  test.each(["google/gemini-3.8-flash", "gemini-3.8-flash", "google/gemini-4-neon", "google/gemini-10-x", "google/gemini-3"])(
    "%s med en ref før #1003 avvises, med en ref etter slipper gjennom",
    (modell) => {
      const før = vakt([modell], A);
      expect(før.kode).toBe(1);
      expect(før.ut).toContain("does not contain #1003");
      expect(vakt([modell], MIN).kode).toBe(0);
      expect(vakt([modell], B).kode).toBe(0);
    },
  );

  test("en sidegren uten #1003 avvises", () => {
    expect(vakt(["google/gemini-3.8-flash"], C).kode).toBe(1);
  });

  test.each([["google/gemini-2.5-flash"], ["gemini-2.5-pro"], [null], ["claude-sonnet-5.5"], ["google/gemini-30x"]])(
    "%s krever ingenting, også med en gammel ref",
    (modell) => {
      const r = vakt([modell], A);
      expect(r.kode).toBe(0);
      expect(r.ut).toContain("nothing to check");
    },
  );

  test("én Gemini 3-bot blant flere er nok til å kreve #1003", () => {
    expect(vakt(["google/gemini-2.5-flash", "google/gemini-3.8-flash"], A).kode).toBe(1);
  });

  test("uten bot-mapper avvises deployen", () => {
    expect(vakt([], B).ut).toContain("no deploy/bots/*/config.json");
  });

  test("en henting som feiler, avviser deployen", () => {
    const r = vakt(["google/gemini-3.8-flash"], B, { kilde: path.join(tmp, "finnes-ikke") });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("could not fetch muninn's commit history");
  });
});
