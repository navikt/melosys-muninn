import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagNummer, lagNummer2032 } from "../build/identnummer-fixtur.ts";
import { lesJiraFil } from "../build/jira-fil.ts";
import { bøttefeil, endretDag, kjør } from "./publiser-jira.ts";

const tmp = mkdtempSync(path.join(tmpdir(), "publiser-jira-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const FNR = lagNummer("150385");
const PROSJEKT = "12345";
const GOD_BØTTE = {
  projectNumber: PROSJEKT,
  iamConfiguration: { publicAccessPrevention: "enforced" },
  softDeletePolicy: { retentionDurationSeconds: "0" },
};

interface Tillegg {
  tittel?: string;
  tekst?: string;
  metadata?: Record<string, unknown>;
  kilde?: string;
}
let nr = 0;
/** En samling slik Huginn lager den, med tre saker og én testside. `tillegg` endrer sak 1. */
function samling(tillegg: Tillegg = {}, manifest: Record<string, unknown> = {}): string {
  const rot = path.join(tmp, String(++nr));
  const mappe = path.join(rot, "collections", "jira-x");
  const kilde = path.join(rot, "sources", "jira-x");
  mkdirSync(path.join(mappe, "documents"), { recursive: true });
  mkdirSync(kilde, { recursive: true });
  for (let i = 1; i <= 3; i++) {
    const t = i === 1 ? tillegg : {};
    const id = `MELOSYS-${i}_sak.md`;
    const tittel = t.tittel ?? `Oppdiktet sak ${i}`;
    writeFileSync(path.join(kilde, id), t.kilde ?? `---\nissue_key: "MELOSYS-${i}"\nupdated: 2026-0${i}-04T10:11:12.000+0100\n---\n\ntekst`);
    writeFileSync(path.join(mappe, "documents", `${id}.json`), JSON.stringify({
      id, modifiedTime: "2026-03-08T01:02:03.123456",
      text: `[MELOSYS-${i}_sak]\n\n# MELOSYS-${i}: ${tittel}\n\n${t.tekst ?? "Oppdiktet tekst."}`,
      metadata: { issue_key: `MELOSYS-${i}`, status: "Ferdig", issue_type: "Oppgave", ...t.metadata },
    }));
  }
  writeFileSync(path.join(mappe, "documents", "TEST-1.json"), JSON.stringify({ id: "TEST-1.md", text: "x", metadata: { issue_key: "TEST-1" } }));
  writeFileSync(path.join(mappe, "manifest.json"), JSON.stringify({ numberOfDocuments: 4, privacy: { aliasedAt: "2026-12-29T00:00:00Z" }, ...manifest }));
  return mappe;
}

function kall(argv: string[], valg: { svar?: string | null; bøtte?: unknown; bøttekode?: number; cpKode?: number; minst?: number } = {}) {
  const linjer: string[] = [];
  const gcloud: { args: string[]; stdin?: Uint8Array }[] = [];
  const spørsmål: string[] = [];
  const kode = kjør(argv, {
    env: {},
    vars: { felles_wiki_project_number: PROSJEKT },
    gcloud: (args, stdin) => {
      gcloud.push({ args, stdin });
      if (args[1] === "buckets") return { exitCode: valg.bøttekode ?? 0, stdout: JSON.stringify(valg.bøtte ?? GOD_BØTTE), stderr: "" };
      return { exitCode: valg.cpKode ?? 0, stdout: "", stderr: "" };
    },
    spør: (s) => (spørsmål.push(s), valg.svar === undefined ? "ja" : valg.svar),
    ut: (l) => linjer.push(l),
    feil: (l) => linjer.push(l),
  }, valg.minst ?? 3);
  return { kode, ut: linjer.join("\n"), gcloud, spørsmål, lastetOpp: gcloud.filter((g) => g.args[1] === "cp") };
}

describe("en ren samling", () => {
  test("lastes opp til Jira-bøtta etter et ja, i formatet jira-sok leser", () => {
    const r = kall([samling({
      tekst: "Kommentar\n\n### dev-01 - 2026-01-02T03:04:05.678+0100\n\nhei",
      metadata: { epic_link: "MELOSYS-2", epic_summary: "Epicen", labels: "web, api" },
    })]);
    expect(r.kode).toBe(0);
    expect(r.gcloud.map((g) => g.args.slice(0, 4))).toEqual([
      ["storage", "buckets", "describe", "gs://melosys-jira-sok"],
      ["storage", "cp", "-", "gs://melosys-jira-sok/jira.json"],
    ]);
    const fil = lesJiraFil(new TextDecoder().decode(r.lastetOpp[0]!.stdin));
    expect(fil.sisteEndring).toBe("2026-03-04");
    expect(fil.saker.map((s) => s.sak)).toEqual(["MELOSYS-1", "MELOSYS-2", "MELOSYS-3"]);
    expect(fil.saker[0]).toEqual({
      sak: "MELOSYS-1", tittel: "Oppdiktet sak 1", status: "Ferdig", type: "Oppgave", epic: "MELOSYS-2", epicTittel: "Epicen",
      etiketter: ["web", "api"], endret: "2026-01-04",
      tekst: "# MELOSYS-1: Oppdiktet sak 1\n\nKommentar\n\n### dev-01 - 2026-01-02\n\nhei",
    });
    expect(r.ut).toContain("1 dokumenter uten MELOSYS-nøkkel er utelatt");
  });

  const førsteSak = (t: Tillegg) => {
    const fil = path.join(tmp, `sak-${++nr}.json`);
    expect(kall(["--ut", fil, samling(t)]).kode).toBe(0);
    return lesJiraFil(readFileSync(fil, "utf8")).saker[0]!;
  };

  test("tomme etiketter tas ikke med", () => {
    expect(førsteSak({ metadata: { labels: "[]" } }).etiketter).toEqual([]);
  });

  test("en epic fra et annet prosjekt beholder nøkkelen", () => {
    expect(førsteSak({ metadata: { epic_link: "ANNET-1", epic_summary: "Epicen" } })).toMatchObject({ epic: "ANNET-1", epicTittel: "Epicen" });
  });

  test("tittelen er hel når den har et linjeskilletegn", () => {
    expect(førsteSak({ tittel: "Første del (med \u2028 parentes) og resten" }).tittel).toBe("Første del (med parentes) og resten");
  });

  test("tidspunkter i teksten beholdes, bare datoen i en kommentaroverskrift kuttes", () => {
    const logg = "2026-01-02T03:04:05.678Z feil, ok 2026-01-02T03:04:09.678Z";
    const tekst = (tid: string) => `${logg}\n- start - 2026-01-02T03:04:05Z\n\n### dev-01 - 2026-01-02${tid}\n\n### dev-02 - 2026-01-02${tid}\n\n#### x - 2026-01-02T03:04:05Z\n\n### y - 2026-01-02T03:04:05Z ferdig`;
    expect(førsteSak({ tekst: tekst("T03:04:05.678+0100") }).tekst).toEndWith(tekst(""));
  });

  test.each([["nei"], [""], [null]])("svaret %p laster ikke opp", (svar) => {
    const r = kall([samling()], { svar });
    expect(r.spørsmål).toEqual([expect.stringContaining("Er TryggNok for Jira-søket godkjent")]);
    expect(r.lastetOpp).toEqual([]);
  });

  test("--dry-run kaller ikke gcloud, heller ikke sammen med --ut", () => {
    const fil = path.join(tmp, "tørr.json");
    const r = kall(["--dry-run", "--ut", fil, samling()]);
    expect([r.kode, r.gcloud.length, r.spørsmål.length, existsSync(fil)]).toEqual([0, 0, 0, false]);
  });

  test("--ut skriver filen bare lesbar for eieren", () => {
    const fil = path.join(tmp, "ut.json");
    expect(kall(["--ut", fil, samling()])).toMatchObject({ kode: 0, gcloud: [] });
    expect(statSync(fil).mode & 0o777).toBe(0o600);
  });

  test("--ut skriver ikke over en fil, og følger ikke en symlenke", () => {
    const [fil, lenke, mål] = ["gammel.json", "lenke.json", "mål.json"].map((n) => path.join(tmp, n)) as [string, string, string];
    writeFileSync(fil, "gammelt", { mode: 0o644 });
    symlinkSync(mål, lenke);
    for (const f of [fil, lenke, tmp]) {
      const r = kall(["--ut", f, samling()]);
      expect([r.kode, r.ut.split("\n").at(-1)]).toEqual([3, `Feil: ${f} finnes fra før. Velg et annet navn.`]);
    }
    expect([readFileSync(fil, "utf8"), existsSync(mål)]).toEqual(["gammelt", false]);
  });

  // `.git` er en mappe i en vanlig klone og en fil i en ekstra arbeidsmappe.
  test.each([["mappe", mkdirSync], ["fil", (p: string) => writeFileSync(p, "gitdir: x")]] as const)("--ut nekter å skrive i et git-repo (.git er en %s)", (navn, lag) => {
    const repo = path.join(tmp, `repo-${navn}`);
    mkdirSync(path.join(repo, "under"), { recursive: true });
    lag(path.join(repo, ".git"));
    const inngang = path.join(tmp, `inngang-${navn}`);
    symlinkSync(path.join(repo, "under"), inngang);
    for (const f of [path.join(repo, "under", "..x.json"), path.join(inngang, "x.json")]) {
      const r = kall(["--ut", f, samling()]);
      expect([r.kode, existsSync(f)]).toEqual([2, false]);
      expect(r.ut).toContain("kan ikke ligge i et git-repo");
    }
    // Bak en symlenke betyr `..` mappen over den lenken peker på, for den som skriver filen.
    expect(kall(["--ut", `${inngang}/../y-${navn}.json`, samling()]).kode).toBe(0);
    expect([existsSync(path.join(repo, `y-${navn}.json`)), existsSync(path.join(tmp, `y-${navn}.json`))]).toEqual([false, true]);
  });

  test("en feilet opplasting gir feilkode", () => {
    expect(kall([samling()], { cpKode: 1 })).toMatchObject({ kode: 3 });
  });
});

describe("ett identnummer stopper hele opplastingen", () => {
  const delt = `${FNR.slice(0, 6)}\n${FNR.slice(6)}`;
  test.each<[string, Tillegg]>([
    ["i en kommentar", { tekst: `### dev-01 - 2026-01-02T03:04:05.678+0100\n\nGjelder ${FNR}` }],
    ["i en lenke", { tekst: `https://eksempel.no/person/${FNR}/oversikt` }],
    ["i tittelen", { tittel: `Feil for ${FNR}` }],
    ["i en etikett", { metadata: { labels: `web, ${FNR}` } }],
    ["i tittelen på epicen", { metadata: { epic_summary: `Feil for ${FNR}` } }],
    ["i statusen", { metadata: { status: FNR } }],
    ["med mellomrom", { tekst: `${FNR.slice(0, 6)} ${FNR.slice(6)}` }],
    ["i to tabellceller", { tekst: `| ${FNR.slice(0, 6)} | ${FNR.slice(6)} |` }],
    ["delt over to linjer", { tekst: delt }],
    ["D-nummer", { tekst: lagNummer("550385") }],
    ["testperson i Dolly", { tekst: lagNummer("154385") }],
    ["testperson i Tenor", { tekst: lagNummer("158385") }],
    ["med kontrollsifre fra 2032", { tekst: lagNummer2032("150385") }],
    ["i et søk i en lenke", { tekst: `https://logg.eksempel.no/?q=%22${FNR}%22` }],
    ["med personnummeret for seg", { tekst: `født 15.03.1985, pnr ${FNR.slice(6)}` }],
  ])("%s", (_, tillegg) => {
    const fil = path.join(tmp, "stoppet.json");
    for (const argv of [[], ["--ut", fil]]) {
      const r = kall([...argv, samling(tillegg)]);
      expect(r.kode).toBe(1);
      expect(r.ut).toContain("STOPP  MELOSYS-1\n");
      expect(r.ut).toContain("1 saker har noe som ligner et fødselsnummer");
      expect([r.gcloud.length, r.spørsmål.length, existsSync(fil)]).toEqual([0, 0, false]);
      expect(r.ut.replace(/\s/g, "")).not.toMatch(/\d{11}/);
    }
  });

  test("--uten holder saken helt utenfor filen", () => {
    const r = kall(["--uten", "MELOSYS-1", samling({ tekst: FNR })]);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("Utelatt med --uten: MELOSYS-1.\n");
    const lastetOpp = new TextDecoder().decode(r.lastetOpp[0]!.stdin);
    expect(lesJiraFil(lastetOpp).saker.map((s) => s.sak)).toEqual(["MELOSYS-2", "MELOSYS-3"]);
    expect(lastetOpp).not.toContain(FNR);
  });

  test("--uten med en epic tar også bort tittelen i sakene under den", () => {
    const epic = { epic_link: "MELOSYS-3", epic_summary: "Oppdiktet sak 3" };
    const uten3 = (tekst: string) => {
      const r = kall(["--uten", "MELOSYS-3", samling({ metadata: epic, tekst })]);
      return { ...r, sak1: lesJiraFil(new TextDecoder().decode(r.lastetOpp[0]!.stdin)).saker[0]! };
    };
    const r = uten3("**Status:** Ferdig\n**Epic:** [MELOSYS-3] Oppdiktet sak 3\n\nTekst.");
    expect(r.sak1).toMatchObject({ epic: "MELOSYS-3", epicTittel: null });
    expect(r.sak1.tekst).toEndWith("**Status:** Ferdig\n**Epic:** [MELOSYS-3]\n\nTekst.");
    expect(r.ut).toContain("Utelatt med --uten: MELOSYS-3.\n");
    for (const rest of ["Se Oppdiktet sak 3.", "Se oppdiktet  SAK\n3."]) {
      expect(uten3(rest).ut).toContain("Utelatt med --uten: MELOSYS-3. Tittelen står fortsatt i MELOSYS-1.\n");
    }
  });

  test("--uten finner også et gammelt navn på epicen, og titler i andre titler", () => {
    const r = kall(["--uten", "MELOSYS-3", "--uten", "MELOSYS-2", samling({ metadata: { epic_link: "MELOSYS-3", epic_summary: "Gammelt navn" }, tittel: "Følger opp Oppdiktet sak 2", tekst: "**Epic:** [MELOSYS-3] Gammelt\u2028navn\n**Epic:** [MELOSYS-3] Gammelt navn\n\nSom i gammelt navn. Se **Epic:** [MELOSYS-3] x" })]);
    expect(r.ut).toContain("Utelatt med --uten: MELOSYS-3. Tittelen står fortsatt i MELOSYS-1.\nUtelatt med --uten: MELOSYS-2. Tittelen står fortsatt i MELOSYS-1.\n");
    expect(lesJiraFil(new TextDecoder().decode(r.lastetOpp[0]!.stdin)).saker[0]!.tekst).toEndWith("**Epic:** [MELOSYS-3]\n**Epic:** [MELOSYS-3]\n\nSom i gammelt navn. Se **Epic:** [MELOSYS-3] x");
  });

  test("--uten nevner ikke en sak som bare har navnet på en annen epic", () => {
    const r = kall(["--uten", "MELOSYS-3", samling({ metadata: { epic_link: "MELOSYS-2", epic_summary: "En annen epic" }, tekst: "Hører til En annen epic." })]);
    expect(r.ut).toContain("Utelatt med --uten: MELOSYS-3.\n");
  });

  test("--uten kan gis flere ganger, også for saken som sist ble endret", () => {
    const r = kall(["--uten", "MELOSYS-3", "--uten", "MELOSYS-1", samling()]);
    const fil = lesJiraFil(new TextDecoder().decode(r.lastetOpp[0]!.stdin));
    expect([fil.saker.map((s) => s.sak), fil.sisteEndring]).toEqual([["MELOSYS-2"], "2026-02-04"]);
  });

  test("--uten slipper ikke gjennom et nummer i en annen sak", () => {
    expect(kall(["--uten", "MELOSYS-2", samling({ tekst: FNR })])).toMatchObject({ kode: 1, gcloud: [] });
  });

  test("--uten med en sak som ikke finnes, er en feil", () => {
    const r = kall(["--uten", "MELOSYS-1", "--uten", "MELOSYS-77", samling()]);
    expect(r).toMatchObject({ kode: 2, gcloud: [] });
    expect(r.ut).toContain("har ikke MELOSYS-77,");
  });

  test("NAV-ident og e-post telles, men slipper gjennom", () => {
    const r = kall([samling({ tekst: "Z999999 og ola@eksempel.no" }), "--dry-run"]);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("Slipper gjennom: NAVident, 1 stk.");
    expect(r.ut).toContain("Slipper gjennom: e-post, 1 stk.");
    expect(r.ut).not.toContain("Z999999");
  });
});

describe("en samling som ikke kan brukes", () => {
  test.each<[string, () => string, string]>([
    ["mangler", () => path.join(tmp, "finnes-ikke"), "manifest.json"],
    ["har ikke byttet ut navn", () => samling({}, { privacy: undefined }), "navnene byttet ut"],
    ["er halvferdig", () => samling({}, { numberOfDocuments: 5 }), "sier 5 dokumenter, men mappen har 4"],
    ["har sak uten status", () => samling({ metadata: { status: "" } }), "MELOSYS-1 mangler status"],
    ["har sak med ugyldig epic", () => samling({ metadata: { epic_link: "epic 1" } }), "MELOSYS-1 har en epic uten en gyldig nøkkel"],
    ["har sak uten endringsdato", () => samling({ kilde: "---\nx: 1\n---\nupdated: 2026-01-01" }), "MELOSYS-1 mangler endringsdato"],
  ])("%s", (_, lag, feil) => {
    const r = kall([lag()]);
    expect([r.kode, r.gcloud.length]).toEqual([2, 0]);
    expect(r.ut).toContain(feil);
  });

  test.each<[string, (mappe: string) => void, string]>([
    ["har et ødelagt dokument", (m) => writeFileSync(path.join(m, "documents", "TEST-1.json"), '{"text": "hemmelig'), "dokument nummer 4 er ikke gyldig JSON"],
    ["mangler en kildefil", (m) => rmSync(path.join(m, "..", "..", "sources", "jira-x", "MELOSYS-2_sak.md")), "dokument nummer 2 eller kildefilen til det kan ikke leses"],
  ])("%s, uten å skrive ut innhold eller filnavn", (_, ødelegg, feil) => {
    const mappe = samling();
    ødelegg(mappe);
    const r = kall([mappe]);
    expect(r).toMatchObject({ kode: 2, gcloud: [] });
    expect(r.ut).toBe(`Feil: ${feil}. Ingenting er lastet opp.`);
  });

  test("har for få saker", () => {
    expect(kall([samling()], { minst: 4 })).toMatchObject({ kode: 2, gcloud: [] });
  });
});

describe("bøtta", () => {
  test.each<[string, Record<string, unknown>, string]>([
    ["et annet prosjekt", { projectNumber: "999" }, "et annet prosjekt"],
    ["åpen for alle", { iamConfiguration: { publicAccessPrevention: "inherited" } }, "offentlig tilgang"],
    ["gamle versjoner", { versioning: { enabled: true } }, "gamle versjoner"],
    ["myk sletting", { softDeletePolicy: { retentionDurationSeconds: "604800" } }, "myk sletting"],
    ["oppbevaringsregel", { retentionPolicy: { retentionPeriod: "86400" } }, "nekte å slette"],
    ["sperre på nye filer", { defaultEventBasedHold: true }, "nekte å slette"],
    ["oppbevaring per fil", { objectRetention: { mode: "Enabled" } }, "nekte å slette"],
    ["ukjent myk sletting", { softDeletePolicy: undefined }, "myk sletting"],
  ])("%s stopper opplastingen", (_, avvik, feil) => {
    const r = kall([samling()], { bøtte: { ...GOD_BØTTE, ...avvik } });
    expect([r.kode, r.lastetOpp.length, r.spørsmål.length]).toEqual([3, 0, 0]);
    expect(r.ut).toContain(feil);
  });

  test("som ikke finnes, stopper opplastingen", () => {
    expect(kall([samling()], { bøttekode: 1 })).toMatchObject({ kode: 3, lastetOpp: [] });
  });

  test("uleselig svar er en feil", () => {
    for (const svar of ["", "null", "ikke json"]) expect(bøttefeil(svar, PROSJEKT)).toContain("kunne ikke lese");
  });
});

test.each([[[]], [["--ut"]], [["--ut", "--dry-run", "x"]], [["--bucket", "x"]], [["a", "b"]], [["--uten"]], [["a", "--uten"]], [["--uten", "x", "y"]]])("argumentene %j gir bruksteksten", (argv) => {
  expect(kall(argv)).toMatchObject({ kode: 2, gcloud: [], ut: expect.stringMatching(/^Bruk: /) });
});

test("endringsdatoen leses bare fra toppen av kildefilen", () => {
  expect(endretDag('---\nupdated: "2021-10-13T10:00:00"\n---\n')).toBe("2021-10-13");
  expect(endretDag("---\nx: 1\n---\nupdated: 2021-10-13")).toBeNull();
});
