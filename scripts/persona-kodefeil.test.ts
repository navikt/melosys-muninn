// yggdrasil svarer på mange feil med vanlig tekst (`textResponse(…)` i
// src/mcp/server.ts), ikke med et `error`-felt. En slik tekst personaen ikke
// plasserer under en regel, faller gjennom alle reglene: boten gir opp, prøver
// samme kall i det uendelige eller sier at koden ikke finnes. Testene leser
// hver tekst fra yggdrasils kilde og sjekker hvilket punkt i personaen den står
// under, ikke bare at den står der.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const rot = path.join(import.meta.dir, "..");
const personaRå = readFileSync(path.join(rot, "bots", "melosys", "CLAUDE.md"), "utf8");

// Refen melosys-yggdrasil bygges fra. Lista under er tekstene i
// src/mcp/server.ts på RuneLind/yggdrasil@repo-sync (b498aba), skrevet slik
// `tekster()` gjengir dem. CI har ingen yggdrasil-klon og bruker lista; lokalt
// sammenlignes den med kilden, så den ikke eldes ubemerket.
const YGGDRASIL_REF = "origin/repo-sync";
const FIKSTUR = [
  "File not found",
  "No files found in repo \"…\" with the given filters",
  "No indexed repositories found",
  "No matches found for pattern",
  "No symbol found matching",
  "Path escapes repository",
  "Repository not found",
  "Repository … is not indexed yet on this server",
  "Source tree of … is missing on this server",
  "ripgrep error (exit …)",
];
// Svar som ikke er feil: `read_source` begynner koden med `commit:`.
const IKKE_FEIL = new Set(["commit"]);

/** Leser en streng fra `start` (anførselstegnet) og gir teksten med hver `${…}` som «…». */
function lesStreng(kilde: string, start: number): { tekst: string; slutt: number } {
  const q = kilde[start]!;
  let tekst = "";
  let i = start + 1;
  while (kilde[i] !== q) {
    if (kilde[i] === "\\") {
      tekst += kilde[i + 1] === "n" ? "\n" : kilde[i + 1];
      i += 2;
    } else if (q === "`" && kilde.startsWith("${", i)) {
      i = hoppOver(kilde, i + 2, "}");
      tekst += "…";
    } else tekst += kilde[i++];
  }
  return { tekst, slutt: i + 1 };
}

/** Indeksen etter den `lukk` som balanserer, med strenger hoppet over. */
function hoppOver(kilde: string, i: number, lukk: ")" | "}"): number {
  const åpne = lukk === ")" ? "(" : "{";
  let dybde = 1;
  while (dybde > 0) {
    const c = kilde[i]!;
    if (c === '"' || c === "'" || c === "`") {
      i = lesStreng(kilde, i).slutt;
      continue;
    }
    if (c === åpne) dybde++;
    else if (c === lukk) dybde--;
    i++;
  }
  return i;
}

/** Strengene i kildeutsnittet, med indeksen der hver begynner. */
function strenger(utsnitt: string): string[] {
  const ut: string[] = [];
  for (let i = 0; i < utsnitt.length; ) {
    if (`"'\``.includes(utsnitt[i]!)) {
      const s = lesStreng(utsnitt, i);
      ut.push(s.tekst);
      i = s.slutt;
    } else i++;
  }
  return ut;
}

/** Hver tekst `textResponse(` kan få, også via en hjelpefunksjon, fram til første «:». */
function tekster(kilde: string): string[] {
  const funnet = new Set<string>();
  const leggTil = (s: string) => {
    // Bare setninger: «escape», «\n» og andre hjelpestrenger har ingen mellomrom.
    if (!/^[A-Za-z][^\n]* /.test(s)) return;
    const kjerne = s.split(/:(?![^(]*\))/)[0]!.replace(/…+$/, "").trim();
    if (!IKKE_FEIL.has(kjerne)) funnet.add(kjerne);
  };
  for (const m of kilde.matchAll(/\btextResponse\(/g)) {
    const start = m.index! + m[0].length;
    const arg = kilde.slice(start, hoppOver(kilde, start, ")") - 1);
    strenger(arg).forEach(leggTil);
    for (const kall of arg.matchAll(/\b([a-z][A-Za-z]*)\(/g)) {
      const def = new RegExp(`function ${kall[1]}\\([^)]*\\)[^{]*\\{`).exec(kilde);
      if (!def) continue;
      const kropp = kilde.slice(def.index + def[0].length, hoppOver(kilde, def.index + def[0].length, "}"));
      for (const r of kropp.matchAll(/\breturn\s+/g)) {
        const etter = r.index! + r[0].length;
        if (`"'\``.includes(kropp[etter]!)) leggTil(lesStreng(kropp, etter).tekst);
      }
    }
  }
  return [...funnet].sort();
}

function lesYggdrasil(): string | null {
  const repo = process.env.YGGDRASIL_REPO ?? path.join(homedir(), "source", "private", "yggdrasil");
  const r = spawnSync("git", ["-C", repo, "show", `${YGGDRASIL_REF}:src/mcp/server.ts`], { encoding: "utf8" });
  return r.status === 0 ? r.stdout : null;
}

const yggKilde = lesYggdrasil();
const feiltekster = yggKilde ? tekster(yggKilde) : FIKSTUR;

/** Toppnivåpunktene i personaen (linjer som begynner med «- »), med underpunkter og avsnitt. */
const punkter = personaRå
  .split(/\n(?=- )/)
  .filter((p) => p.startsWith("- "))
  .map((p) => p.replace(/\s+/g, " "));
const kodeStart = personaRå.indexOf("Kodeverktøyene (`search`");
const fagwikiPunkter = personaRå
  .slice(personaRå.indexOf("## Når verktøyet ikke virker"), kodeStart)
  .split(/\n(?=- )/)
  .filter((p) => p.startsWith("- "))
  .map((p) => p.replace(/\s+/g, " "));

const RETT_KALLET = "- **Rett kallet ditt selv**";
const IKKE_KLART = "- **Et repo som ikke er klart på serveren:**";
const INGEN_TREFF = "- **Ingen treff:**";
const regel: Record<string, string> = {
  "File not found": RETT_KALLET,
  "No symbol found matching": RETT_KALLET,
  "Path escapes repository": RETT_KALLET,
  "Repository not found": RETT_KALLET,
  "ripgrep error (exit …)": RETT_KALLET,
  "Source tree of … is missing on this server": IKKE_KLART,
  "Repository … is not indexed yet on this server": IKKE_KLART,
  "No indexed repositories found": IKKE_KLART,
  "No matches found for pattern": INGEN_TREFF,
  "No files found in repo \"…\" with the given filters": INGEN_TREFF,
};

describe("yggdrasils tekstsvar", () => {
  test("lista i testen er de tekstene yggdrasil har (lokalt: lest fra kilden)", () => {
    expect(feiltekster).toEqual([...FIKSTUR].sort());
    if (yggKilde) expect(tekster(yggKilde)).toEqual([...FIKSTUR].sort());
  });

  test("hver tekst har en regel i testen", () => {
    expect(feiltekster.filter((t) => !(t in regel))).toEqual([]);
  });

  test.each(feiltekster.map((t) => [t]))("«%s» står under riktig regel for kodeverktøyene", (tekst) => {
    const sitat = `«${tekst}»`;
    const hjem = regel[tekst]!;
    const under = punkter.filter((p) => p.includes(sitat));
    expect(under.filter((p) => p.startsWith(hjem)).length, `${sitat} står ikke under ${hjem}`).toBe(1);
    // Et punkt med en annen regel som også siterer teksten, gir boten to svar.
    const andreRegler = [RETT_KALLET, IKKE_KLART, INGEN_TREFF].filter((r) => r !== hjem);
    expect(under.filter((p) => andreRegler.some((r) => p.startsWith(r)))).toEqual([]);
  });

  test.each(feiltekster.map((t) => [t]))("«%s» står ikke i fagwikiens feilregler", (tekst) => {
    expect(fagwikiPunkter.length).toBeGreaterThan(0);
    for (const p of fagwikiPunkter) expect(p).not.toContain(tekst.split("…")[0]!.trim());
  });
});

describe("feil på et riktig kall", () => {
  const rett = punkter.find((p) => p.startsWith(RETT_KALLET))!;

  test("regelen om å rette kallet forbyr å kalle igjen med samme argumenter", () => {
    expect(rett).toContain("Kall aldri et kodeverktøy på nytt med de samme argumentene");
  });

  test("samme feil på samme kall betyr at kodeoppslaget ikke virker, ikke at noe mangler", () => {
    expect(rett).toMatch(/gir det samme feil igjen, så var kallet ditt riktig: si at \*\*kodeoppslaget ikke virker akkurat nå\*\*, ikke at filen, symbolet eller repoet ikke finnes/);
  });

  test("JavaScript-filer i melosys-web: file_outline og symbol_context ser dem ikke, read_source og search_pattern gjør", () => {
    const js = punkter.filter((p) => p.includes("`.jsx`") && p.includes("`file_outline`"));
    expect(js.length).toBe(1);
    expect(js[0]).toMatch(/`symbol_context`[^.]*`file_outline` kjenner bare `\.java`-, `\.kt`-, `\.ts`- og `\.tsx`-filer/);
    expect(js[0]).toMatch(/leser du med `read_source` og søker i med `search_pattern`/);
    expect(js[0]).toMatch(/«File not found» fra `file_outline` eller `symbol_context` på en slik fil betyr bare at den ikke er indeksert/);
  });
});
