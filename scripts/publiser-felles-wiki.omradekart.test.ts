// Områdekartet `.work-map.json` på rotnivå: stien, sjekken av `kind`,
// versjonen, formen og `aliasert`-merket, den
// dekodede skanningen og at --status og --synk følger det. CLI-testene kjører
// skriptet mot en falsk `gcloud` først på PATH, som i
// publiser-felles-wiki.synk.test.ts. Ingen test her når Google.
//
// Alt innhold er SYNTETISK: numrene bygges fra kontrollsifferalgoritmen, og
// navn, saksnøkler og områder er oppdiktet.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sjekkSti, skannTekst, vurderFil } from "./publiser-felles-wiki.ts";

const SKRIPT = path.join(import.meta.dir, "publiser-felles-wiki.ts");
const KART = ".work-map.json";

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
const FNR_NULL_FØRST = lagNummer("050385");

const sak = (n: number, dag: string, ekstra: object = {}) => ({
  key: `TEST-${100 + n}`,
  summary: `Oppdiktet sak ${n}`,
  status: n % 2 ? "Ferdig" : "Under arbeid",
  assignee: `Person ${String.fromCharCode(65 + (n % 26))}`,
  reporter: `Person ${String.fromCharCode(66 + (n % 25))}`,
  updated: `${dag}T${String(n % 24).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}:07Z`,
  ...ekstra,
});

/**
 * Feltene et kart må ha på toppnivå for å slippe gjennom sjekken før skanningen
 * (versjon, form og `aliasert`), som JSON-tekst uten klammer: de rå testene
 * under skriver sine egne små kart med dem foran sine egne felt.
 */
const FORM =
  '"version":1,"aliasert":true,"runAtMs":1765360987654,"windows":{"logDays":45,"jiraDays":60},"workWiki":{"name":"test-kode-wiki","runAtMs":1765274587123},"snapshotAt":null,"areas":[],"wholeWiki":[],"pageJira":{},"warnings":[]';
const formKart = (felt: string) => `{"kind":"areas",${FORM},${felt}}`;

/** Et områdekart med samme form som muninns `areas`-skjema, mange tider og dager, merket aliasert. */
function lagKart(endre?: (k: Record<string, any>) => void): Record<string, any> {
  const dager = Array.from({ length: 40 }, (_, i) => `2026-${String(10 + Math.floor(i / 28)).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`);
  const område = (o: number) => ({
    id: `omrade-${o}`,
    name: `Område ${o}`,
    pages: [`emner/side-${o}a.md`, `emner/side-${o}b.mdx`],
    efforts: [{ id: `innsats-${o}`, name: `Innsats ${o}`, oneLine: "En linje", state: "active", pages: [{ relPath: `emner/side-${o}a.md`, via: ["sister", `jira:TEST-${o}`] }] }],
    epics: [{ key: `TEST-${o}`, summary: `Epos ${o}`, status: "Åpen", efforts: [`innsats-${o}`], issues: dager.slice(0, 12).map((d, n) => sak(n + o, d)) }],
    issues: dager.map((d, n) => sak(n, d)),
    people: ["Person A", "Person B"],
    log: dager.map((d, n) => ({ date: d, kind: "update", title: `Endring ${n}`, pages: [`emner/side-${o}a.md`], effort: `innsats-${o}` })),
  });
  const kart: Record<string, any> = {
    version: 1,
    kind: "areas",
    aliasert: true,
    runAtMs: 1765360987654,
    windows: { logDays: 45, jiraDays: 60 },
    workWiki: { name: "test-kode-wiki", runAtMs: 1765274587123 },
    snapshotAt: "2026-12-09T23:59:58Z",
    areas: [1, 2, 3, 4, 5].map(område),
    wholeWiki: [],
    pageJira: { "emner/side-1a.md": [sak(7, "2026-12-01")] },
    warnings: [],
  };
  endre?.(kart);
  return kart;
}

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
  tmp = mkdtempSync(path.join(tmpdir(), "felles-wiki-omradekart-"));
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
const vurder = (innhold: string, tillatIdent = false) => vurderFil(skriv(KART, innhold), KART, tillatIdent);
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
  test("områdekartet er tillatt på rotnivå, ikke i en mappe", () => {
    expect(sjekkSti(KART)).toBeNull();
    expect(sjekkSti(`sub/${KART}`)).toContain("skjult");
  });
});

describe("sjekken før skanningen", () => {
  test.each([
    ["ugyldig JSON", '{"kind":"areas",', "ikke gyldig JSON"],
    ["en liste", '[{"kind":"areas"}]', "ikke et JSON-objekt"],
    ["en streng", '"areas"', "ikke et JSON-objekt"],
    ["null", "null", "ikke et JSON-objekt"],
    ["kind mangler", '{"version":1}', "ingen gyldig kind"],
    ["et arbeidskart", '{"version":1,"kind":"work"}', "kind «work»"],
    ["et temakart", '{"version":1,"kind":"themes"}', "kind «themes»"],
  ])("%s avvises", (_navn, innhold, grunn) => {
    const v = vurder(innhold);
    expect(v.avslag).toHaveLength(1);
    expect(v.avslag[0]).toContain(grunn);
    expect(v.bytes).toBeUndefined();
  });
});

describe("versjon og form på toppnivå: poden viser ingen områder ellers", () => {
  test.each([
    ["bare kind", '{"kind":"areas"}', "ingen gyldig versjon"],
    ["versjon 2", JSON.stringify(lagKart((k) => (k.version = 2))), "versjon 2, ikke 1"],
    ["versjon som streng", JSON.stringify(lagKart((k) => (k.version = "1"))), "ingen gyldig versjon"],
    ["runAtMs som streng", JSON.stringify(lagKart((k) => (k.runAtMs = "1765360987654"))), "(runAtMs er ikke et endelig tall)"],
    ["areas som objekt", JSON.stringify(lagKart((k) => (k.areas = {}))), "(areas er ikke en liste)"],
    ["wholeWiki mangler", JSON.stringify(lagKart((k) => delete k.wholeWiki)), "(wholeWiki er ikke en liste)"],
    ["warnings som streng", JSON.stringify(lagKart((k) => (k.warnings = "ingen"))), "(warnings er ikke en liste)"],
    ["pageJira som liste", JSON.stringify(lagKart((k) => (k.pageJira = []))), "(pageJira er ikke et objekt)"],
    ["pageJira som null", JSON.stringify(lagKart((k) => (k.pageJira = null))), "(pageJira er ikke et objekt)"],
  ])("%s avvises før skanningen, også med --tillat-ident", (_navn, innhold, grunn) => {
    for (const tillat of [false, true]) {
      const v = vurder(innhold, tillat);
      expect(v.avslag).toHaveLength(1);
      expect(v.avslag[0]).toContain(grunn);
      expect(v.bytes).toBeUndefined();
    }
  });

  test.each([
    ["et stort heltall", Number(FNR)],
    ["et lite desimaltall med sifrene i", Number(`0.${FNR}`)],
    ["et negativt stort heltall", -Number(FNR)],
  ])("en versjon som ikke er et lite heltall (%s), vises ikke i avslaget", (_navn, versjon) => {
    const v = vurder(JSON.stringify(lagKart((k) => (k.version = versjon))));
    expect(v.avslag).toEqual(["områdekartet har ingen gyldig versjon, ikke 1 — poden viser ingen områder fra et kart med en annen versjon"]);
  });

  const runAt = (tekst: string, verdi: string) => tekst.replace('"runAtMs":1765360987654', `"runAtMs":${verdi}`);
  test.each([
    ["windows mangler", JSON.stringify(lagKart((k) => delete k.windows)), "(windows er ikke et objekt med tallene logDays og jiraDays)"],
    ["windows som liste", JSON.stringify(lagKart((k) => (k.windows = [45, 60]))), "(windows er ikke et objekt med tallene logDays og jiraDays)"],
    ["windows.logDays som streng", JSON.stringify(lagKart((k) => (k.windows.logDays = "45"))), "(windows er ikke et objekt med tallene logDays og jiraDays)"],
    ["windows.jiraDays uendelig", JSON.stringify(lagKart()).replace('"jiraDays":60', '"jiraDays":1e999'), "(windows er ikke et objekt med tallene logDays og jiraDays)"],
    ["workWiki mangler", JSON.stringify(lagKart((k) => delete k.workWiki)), "(workWiki er ikke et objekt med strengen name og tallet runAtMs)"],
    ["workWiki.name som tall", JSON.stringify(lagKart((k) => (k.workWiki.name = 7))), "(workWiki er ikke et objekt med strengen name og tallet runAtMs)"],
    ["workWiki.runAtMs mangler", JSON.stringify(lagKart((k) => delete k.workWiki.runAtMs)), "(workWiki er ikke et objekt med strengen name og tallet runAtMs)"],
    ["snapshotAt mangler", JSON.stringify(lagKart((k) => delete k.snapshotAt)), "(snapshotAt er verken null eller en UTC-tid)"],
    ["snapshotAt som dag", JSON.stringify(lagKart((k) => (k.snapshotAt = "2026-12-09"))), "(snapshotAt er verken null eller en UTC-tid)"],
    ["snapshotAt med tidssone", JSON.stringify(lagKart((k) => (k.snapshotAt = "2026-12-09T23:59:58+0100"))), "(snapshotAt er verken null eller en UTC-tid)"],
    ["runAtMs uendelig", runAt(JSON.stringify(lagKart()), "1e999"), "(runAtMs er ikke et endelig tall)"],
  ])("%s avvises før skanningen; poden parser ikke kartet", (_navn, innhold, grunn) => {
    const v = vurder(innhold);
    expect(v.avslag).toHaveLength(1);
    expect(v.avslag[0]).toContain(grunn);
    expect(v.bytes).toBeUndefined();
  });

  test("snapshotAt kan være null, som når ingen sak har en dato", () => {
    const v = vurder(JSON.stringify(lagKart((k) => (k.snapshotAt = null))));
    expect(v.avslag).toEqual([]);
    expect(v.bytes).toBeDefined();
  });

  // Med MUNINN_KILDE satt til en muninn-arbeidskopi: sjekken her avviser et
  // kart nøyaktig når muninns parseAreasMap gir null, for hvert felt på
  // toppnivå i areasMapSchema (borte eller med feil type) og i windows/workWiki.
  const kilde = process.env.MUNINN_KILDE?.trim();
  test.skipIf(!kilde)("formsjekken er lik muninns areasMapSchema på toppnivå (MUNINN_KILDE)", async () => {
    const skjema = path.join(kilde!, "src", "wiki", "work-map", "areas-schema.ts");
    expect(existsSync(skjema)).toBe(true);
    const { areasMapSchema, parseAreasMap } = (await import(skjema)) as { areasMapSchema: { shape: Record<string, unknown> }; parseAreasMap: (t: string) => unknown };
    const feiltyper: unknown[] = ["x", 7, -1, [], {}, null, true];
    const tilfeller: [string, string][] = [["gyldig", JSON.stringify(lagKart())]];
    const nøkler = Object.keys(areasMapSchema.shape);
    expect(nøkler).toContain("snapshotAt");
    for (const n of nøkler) {
      tilfeller.push([`${n} borte`, JSON.stringify(lagKart((k) => delete k[n]))]);
      for (const f of feiltyper) tilfeller.push([`${n} = ${JSON.stringify(f)}`, JSON.stringify(lagKart((k) => (k[n] = f)))]);
    }
    for (const [o, felt] of [["windows", ["logDays", "jiraDays"]], ["workWiki", ["name", "runAtMs"]]] as const) {
      for (const n of felt) {
        tilfeller.push([`${o}.${n} borte`, JSON.stringify(lagKart((k) => delete k[o][n]))]);
        for (const f of feiltyper) tilfeller.push([`${o}.${n} = ${JSON.stringify(f)}`, JSON.stringify(lagKart((k) => (k[o][n] = f)))]);
      }
    }
    tilfeller.push(["runAtMs = 1e999", runAt(JSON.stringify(lagKart()), "1e999")]);
    tilfeller.push(["windows.logDays = 1e999", JSON.stringify(lagKart()).replace('"logDays":45', '"logDays":1e999')]);
    tilfeller.push(["workWiki.runAtMs = -1e999", JSON.stringify(lagKart()).replace('"runAtMs":1765274587123', '"runAtMs":-1e999')]);
    for (const s of ["2026-12-09", "2026-12-09T23:59:58.000Z", "2026-12-09T23:59:58+0100", "", " 2026-12-09T23:59:58Z"]) {
      tilfeller.push([`snapshotAt = ${s}`, JSON.stringify(lagKart((k) => (k.snapshotAt = s)))]);
    }
    tilfeller.push(["snapshotAt = null", JSON.stringify(lagKart((k) => (k.snapshotAt = null)))]);
    const ulike = tilfeller
      .map(([navn, tekst]) => ({ navn, skript: vurder(tekst).avslag.length > 0, muninn: parseAreasMap(tekst) === null }))
      .filter((t) => t.skript !== t.muninn);
    expect(ulike).toEqual([]);
    expect(tilfeller.length).toBeGreaterThan(100);
  });
});

describe("aliasert-merket: bare den aliaserte kopien går opp", () => {
  const GRUNN = 'områdekartet er ikke merket «"aliasert": true» — publiser bare den aliaserte kopien fra fagwiki-publiseringen, aldri kartet fra den lokale maskinen: skanneren finner ikke navn på personer';
  test.each([
    ["mangler", (k: Record<string, any>) => delete k.aliasert],
    ["false", (k: Record<string, any>) => (k.aliasert = false)],
    ["strengen true", (k: Record<string, any>) => (k.aliasert = "true")],
    ["tallet 1", (k: Record<string, any>) => (k.aliasert = 1)],
  ])("et kart der merket %s, avvises, også med --tillat-ident", (_navn, endre) => {
    const tekst = JSON.stringify(lagKart(endre));
    for (const tillat of [false, true]) {
      const v = vurder(tekst, tillat);
      expect(v.avslag).toEqual([GRUNN]);
      expect(v.advarsler).toEqual([]);
      expect(v.bytes).toBeUndefined();
    }
  });

  test("--synk laster ikke opp et kart uten merket og avslutter med 1", () => {
    skriv(KART, JSON.stringify(lagKart((k) => delete k.aliasert)));
    bøtte({ [KART]: "{}" });
    const r = kjør(["--synk", rot]);
    expect(r.kode).toBe(1);
    expect(opplastinger()).toEqual([]);
    expect(r.ut).toContain("ikke merket");
  });
});

describe("den dekodede skanningen", () => {
  test("et realistisk syntetisk kart med UTC-tider, dager og runAtMs på 13 sifre slipper gjennom byte for byte", () => {
    const tekst = JSON.stringify(lagKart(), null, 2) + "\n";
    const v = vurder(tekst);
    expect(v.avslag).toEqual([]);
    expect(v.advarsler).toEqual([]);
    expect(Buffer.from(v.bytes!).toString("utf8")).toBe(tekst);
  });

  test("en e-postadresse skrevet med \\u0040 i en streng avvises; den rå teksten har ingen @", () => {
    const tekst = JSON.stringify(lagKart()).replace('"Oppdiktet sak 3"', '"ola.nordmann\\u0040example.com"');
    expect(skannTekst(tekst)).toEqual([]);
    const v = vurder(tekst);
    expect(v.avslag).toEqual([`${KART}:areas[0].epics[0].issues[2].summary: e-post ${"*".repeat(22)}om (bruk --tillat-ident hvis dette er med vilje)`]);
  });

  test("et fødselsnummer skrevet med \\u-escapes i en streng avvises, også med --tillat-ident", () => {
    const escaped = [...FNR].map((c) => `\\u00${c.charCodeAt(0).toString(16)}`).join("");
    const tekst = JSON.stringify(lagKart()).replace('"Oppdiktet sak 3"', `"saken gjelder ${escaped}"`);
    expect(skannTekst(tekst).filter((f) => f.type === "fødselsnummer")).toEqual([]);
    const v = vurder(tekst, true);
    expect(v.avslag).toEqual([`${KART}:areas[0].epics[0].issues[2].summary: fødselsnummer *********${FNR.slice(-2)}`]);
  });

  test("et fødselsnummer i en streng avvises med JSON-stien, maskert", () => {
    const v = vurder(JSON.stringify(lagKart((k) => (k.areas[1].log[2].title = `Gjelder ${FNR}`))));
    expect(v.avslag).toEqual([`${KART}:areas[1].log[2].title: fødselsnummer *********${FNR.slice(-2)}`]);
    expect(v.avslag.join("")).not.toContain(FNR);
  });

  test("et fødselsnummer som JSON-tall avvises, også et som har mistet nullen foran", () => {
    const tekst = JSON.stringify(lagKart((k) => (k.windows.logDays = Number(FNR)))).replace('"jiraDays":60', `"jiraDays":${Number(FNR_NULL_FØRST)}`);
    const v = vurder(tekst);
    expect(v.avslag).toEqual([
      `${KART}:windows.logDays: fødselsnummer *********${FNR.slice(-2)}`,
      `${KART}:windows.jiraDays: fødselsnummer *********${FNR_NULL_FØRST.slice(-2)}`,
    ]);
  });

  test("en NAVident avvises uten --tillat-ident og er en advarsel med; filen lastes opp uendret", () => {
    const tekst = JSON.stringify(lagKart((k) => (k.areas[0].people = ["Person A", "Z990123", "Z990123"])));
    const uten = vurder(tekst);
    expect(uten.avslag).toEqual([`${KART}:areas[0].people[1]: NAVident *****23 (2 forekomster) (bruk --tillat-ident hvis dette er med vilje)`]);
    const med = vurder(tekst, true);
    expect(med.avslag).toEqual([]);
    expect(med.advarsler).toEqual([`${KART}:areas[0].people[1]: NAVident *****23 (2 forekomster) (tillatt med --tillat-ident)`]);
    expect(Buffer.from(med.bytes!).toString("utf8")).toBe(tekst);
  });

  test("en nøkkel med et fødselsnummer avvises, og stien nevner nøkkelen bare ved nummer", () => {
    const v = vurder(JSON.stringify(lagKart((k) => (k.pageJira[`emner/${FNR}.md`] = [])), null, 2));
    expect(v.avslag).toEqual([`${KART}:pageJira[nøkkel nr. 2]: fødselsnummer *********${FNR.slice(-2)}`]);
  });
});

describe("stien til et funn", () => {
  test("to nøkler uten funn som sammen danner et fødselsnummer, gir et skjult sted", () => {
    const v = vurder(JSON.stringify(lagKart((k) => (k.ekstra = { [FNR.slice(0, 6)]: { [FNR.slice(6)]: "Z990123" } }))), true);
    expect(v.advarsler).toEqual([`${KART}:[skjult sted]: NAVident *****23 (tillatt med --tillat-ident)`]);
    // Det rå passet ser de to nøklene side om side i teksten som lastes opp.
    expect(v.avslag).toEqual([`${KART}:1: fødselsnummer *********${FNR.slice(-2)}`]);
  });
});

describe("det rå passet: byteene som lastes opp", () => {
  test("en dobbel nøkkel der JSON.parse beholder den siste, avvises på fødselsnummeret i den første", () => {
    const tekst = formKart(`"x":"${FNR}","x":"ok"`);
    expect(JSON.parse(tekst).x).toBe("ok");
    expect(vurder(tekst, true).avslag).toEqual([`${KART}:1: fødselsnummer *********${FNR.slice(-2)}`]);
  });

  test("et tall med eksponent som dekodes til et annet tall, avvises på sifrene i teksten", () => {
    const tekst = formKart(`"a":${FNR[0]}.${FNR.slice(1)}e-5`);
    expect(String(JSON.parse(tekst).a)).not.toContain(FNR);
    expect(vurder(tekst).avslag).toEqual([`${KART}:1: fødselsnummer *********${FNR.slice(-2)}`]);
  });

  test("sifre delt på to strenger avvises, på riktig linje i et kart med innrykk", () => {
    const tekst = JSON.stringify(lagKart((k) => (k.ekstra = [FNR.slice(0, 6), FNR.slice(6)])));
    expect(vurder(tekst).avslag).toEqual([`${KART}:1: fødselsnummer *********${FNR.slice(-2)}`]);
    const linjer = `{\n  "kind": "areas", ${FORM},\n  "ekstra": ["${FNR.slice(0, 6)}", "${FNR.slice(6)}"]\n}\n`;
    expect(vurder(linjer).avslag).toEqual([`${KART}:3: fødselsnummer *********${FNR.slice(-2)}`]);
  });

  test("en NAVident bare det rå passet ser, følger --tillat-ident", () => {
    const tekst = formKart(`"p":"Z990123","p":"Person A"`);
    expect(vurder(tekst).avslag).toEqual([`${KART}:1: NAVident *****23 (bruk --tillat-ident hvis dette er med vilje)`]);
    const med = vurder(tekst, true);
    expect(med.avslag).toEqual([]);
    expect(med.advarsler).toEqual([`${KART}:1: NAVident *****23 (tillatt med --tillat-ident)`]);
  });

  test.each(["\\n", "\\t", "\\r", "\\b", "\\f"])("bokstaven i escapen %s leses ikke som starten på en e-postadresse", (esc) => {
    const tekst = formKart(`"t":"Svar til${esc}@nav.no"`);
    const v = vurder(tekst);
    expect(v.avslag).toEqual([]);
    expect(v.advarsler).toEqual([]);
  });

  test("en e-postadresse etter en \\n-escape gir ett funn, ikke også ett med escapens bokstav", () => {
    const v = vurder(formKart(`"t":"se\\nola@nav.no"`));
    expect(v.avslag).toEqual([`${KART}:t: e-post ********no (bruk --tillat-ident hvis dette er med vilje)`]);
  });

  test("en \\n-escape flytter ikke linjenummeret til et funn bare det rå passet gir", () => {
    const tekst = `{\n  "kind": "areas", ${FORM},\n  "t": "a\\nb\\r\\nc",\n  "x": "${FNR}", "x": "ok"\n}\n`;
    expect(vurder(tekst).avslag).toEqual([`${KART}:4: fødselsnummer *********${FNR.slice(-2)}`]);
  });

  test("en escapet bokstav mellom to siffergrupper slår ikke sammen sifrene", () => {
    const tekst = formKart(`"t":"${FNR.slice(0, 6)}\\u0041${FNR.slice(6)}"`);
    expect(JSON.parse(tekst).t).toBe(`${FNR.slice(0, 6)}A${FNR.slice(6)}`);
    expect(vurder(tekst).avslag).toEqual([]);
  });

  test("et funn bare det rå passet gir, vises også når det dekodede har et funn av samme type", () => {
    const tekst = formKart(`"a":"${FNR}","x":"${FNR_NULL_FØRST}","x":"ok"`);
    expect(FNR.slice(-2)).not.toBe(FNR_NULL_FØRST.slice(-2));
    expect(vurder(tekst).avslag).toEqual([`${KART}:a: fødselsnummer *********${FNR.slice(-2)}`, `${KART}:1: fødselsnummer *********${FNR_NULL_FØRST.slice(-2)}`]);
  });

  test("et UTF-8-merke (BOM) foran kartet avvises; poden kan ikke lese det", () => {
    const tekst = "\ufeff" + JSON.stringify(lagKart());
    expect(() => JSON.parse(tekst)).toThrow();
    const v = vurder(tekst);
    expect(v.avslag).toEqual(["områdekartet starter med et UTF-8-merke (BOM), som poden ikke kan lese — lagre filen uten merket"]);
    expect(v.bytes).toBeUndefined();
  });
});

describe("linjeskift inne i én verdi", () => {
  test.each([
    ["\\n", "\n"],
    ["\\r\\n", "\r\n"],
  ])("et fødselsnummer delt med %s i en streng avvises med JSON-stien; den rå teksten har bare escapen", (_navn, skift) => {
    const tekst = JSON.stringify(lagKart((k) => (k.areas[1].log[2].title = `${FNR.slice(0, 6)}${skift}${FNR.slice(6)}`)));
    expect(skannTekst(tekst).filter((f) => f.type === "fødselsnummer")).toEqual([]);
    expect(vurder(tekst).avslag).toEqual([`${KART}:areas[1].log[2].title: fødselsnummer *********${FNR.slice(-2)}`]);
  });

  test("et linjeskift mellom en bokstav og seks sifre gir ingen NAVident", () => {
    const v = vurder(JSON.stringify(lagKart((k) => (k.areas[0].people = ["Z\n990123"]))));
    expect(v.avslag).toEqual([]);
  });

  test("en NAVident rett før et linjeskift og en bokstav finnes med JSON-stien", () => {
    const v = vurder(JSON.stringify(lagKart((k) => (k.areas[0].people = ["Z990123\nA"]))));
    expect(v.avslag).toEqual([`${KART}:areas[0].people[0]: NAVident *****23 (bruk --tillat-ident hvis dette er med vilje)`]);
  });

  test("et fødselsnummer delt med linjeskift i en nøkkel avvises, og stien nevner nøkkelen bare ved nummer", () => {
    const tekst = JSON.stringify(lagKart((k) => (k.pageJira[`${FNR.slice(0, 6)}\n${FNR.slice(6)}`] = [])));
    expect(vurder(tekst).avslag).toEqual([`${KART}:pageJira[nøkkel nr. 2]: fødselsnummer *********${FNR.slice(-2)}`]);
  });
});

describe("--status, --synk, publisering og --fjern", () => {
  const TEKST = JSON.stringify(lagKart(), null, 2) + "\n";

  test("--status følger områdekartet på rotnivå, ikke et i en mappe", () => {
    skriv(KART, TEKST);
    skriv("a.md", "# A\n");
    bøtte({ [KART]: "{}", "x/.work-map.json": "{}", "a.md": "# A\n" });
    const r = kjør(["--status", "--json", rot]);
    expect(r.kode).toBe(0);
    const data = JSON.parse(r.stdout);
    expect(data.sider.map((s: { relPath: string; tilstand: string }) => [s.relPath, s.tilstand])).toEqual([
      [KART, "endret"],
      ["a.md", "uendret"],
    ]);
    const tekst = kjør(["--status", rot]);
    expect(tekst.ut).toMatch(/ENDRET +\.work-map\.json/);
  });

  test("--status viser et arbeidskart i stedet for et områdekart som avvist", () => {
    skriv(KART, '{"version":1,"kind":"work"}\n');
    bøtte({ [KART]: TEKST });
    const data = JSON.parse(kjør(["--status", "--json", rot]).stdout);
    expect(data.sider).toEqual([{ relPath: KART, tilstand: "avvist", endredeFiler: [], avslag: [expect.stringContaining("kind «work»")], advarsler: [] }]);
  });

  test("--synk laster opp et endret områdekart som JSON, byte for byte", () => {
    skriv(KART, TEKST);
    bøtte({ [KART]: "{}" });
    const r = kjør(["--synk", rot]);
    expect(r.kode).toBe(0);
    const opp = opplastinger();
    expect(opp.map((k) => k.args.at(-1))).toEqual([`gs://felles-test/${KART}`]);
    expect(opp[0]!.args).toContain("--content-type=application/json; charset=utf-8");
    expect(opp[0]!.stdin).toBe(TEKST);
  });

  test("publiseres med navn i en tørrkjøring, og --fjern godtar det", () => {
    skriv(KART, TEKST);
    bøtte({});
    const r = kjør(["--dry-run", rot, KART]);
    expect(r.kode).toBe(0);
    expect(r.ut).toMatch(/OK +\.work-map\.json/);
    const f = kjør(["--fjern", "--dry-run", KART]);
    expect(f.kode).toBe(0);
    expect(f.ut).toContain(`vil slette gs://felles-test/${KART}`);
  });
});
