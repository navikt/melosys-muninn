import { describe, expect, test } from "bun:test";
import { lesJiraFil, type Sak } from "./jira-fil.ts";

const sak = (n: number, endret = "2026-01-02"): Sak => ({
  sak: `MELOSYS-${n}`, tittel: `Oppdiktet sak ${n}`, status: "Ferdig", type: "Oppgave",
  epic: null, epicTittel: null, etiketter: [], endret, tekst: "Oppdiktet tekst.",
});
const fil = (over: Record<string, unknown> = {}) => ({ versjon: 1, sisteEndring: "2026-01-02", saker: [sak(1), sak(2, "2025-12-31")], ...over });

test("en gyldig fil leses uendret", () => {
  const f = fil({ saker: [{ ...sak(1), epic: "MELOSYS-9", epicTittel: "Epic", etiketter: ["web"] }] });
  expect(lesJiraFil(JSON.stringify(f))).toEqual(f as never);
});

describe("filen avvises", () => {
  test.each<[string, unknown, string]>([
    ["en liste", [], "ikke et JSON-objekt"],
    ["en annen versjon", fil({ versjon: 2 }), "versjon 1"],
    ["ingen saker", fil({ saker: [] }), "ingen saker"],
    ["feil siste endring", fil({ sisteEndring: "2026-01-03" }), "sisteEndring"],
    ["ukjent felt", fil({ ekstra: 1 }), "ukjent felt"],
    ["samme sak to ganger", fil({ saker: [sak(1), sak(1)] }), "MELOSYS-1 står to ganger"],
    ["sak uten tekst", fil({ saker: [{ ...sak(1), tekst: undefined }] }), "sak nummer 1 mangler tekst"],
    ["ukjent felt i sak", fil({ saker: [sak(1), { ...sak(2), melder: "x" }] }), "sak nummer 2 har et ukjent felt"],
    ["annen nøkkel", fil({ saker: [{ ...sak(1), sak: "TEST-1" }] }), "MELOSYS-nøkkel"],
    ...["epic 1", "PK-1 tekst", "x PK-1", "pk-1", "PK-0"].map((epic): [string, string, string] => [`epicen «${epic}»`, fil({ saker: [{ ...sak(1), epic }] }), "epic uten en gyldig nøkkel"]),
    ["epic uten verdi", fil({ saker: [{ ...sak(1), epic: undefined }] }), "feil type i epic"],
    ["etiketter som tekst", fil({ saker: [{ ...sak(1), etiketter: "web" }] }), "etiketter"],
    ["ugyldig dato", fil({ saker: [sak(1, "2026-13-01")] }), "dato i endret"],
  ])("%s", (_, innhold, feil) => {
    expect(() => lesJiraFil(JSON.stringify(innhold))).toThrow(feil);
  });

  test("feilen for ugyldig JSON gjengir ikke filen", () => {
    expect(() => lesJiraFil('{"hemmelig ord')).toThrow(/^filen er ikke gyldig JSON$/);
  });
});
