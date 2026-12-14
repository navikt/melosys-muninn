// fagwiki_sok og fagwiki_les ser aldri quizbanken (plan muninn-fag-quiz, P5).
// Banken ligger i `<speil>/.quiz/` på poden (WIKI_QUIZ_BANKS i nais/app.yaml),
// altså under roten modellverktøyene leser. Ubekreftede fasiter og distraktorer
// skal ikke nå modellen, så verktøyene må hoppe over punktmappen, slik de gjør
// med speilets egne punktfiler. Alt innhold er oppdiktet.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagFixtur } from "./wiki-sok-fixtur.ts";
import { finnSider, IKKE_SIDE, les, søk } from "./wiki-sok-kjerne.ts";

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "wiki-sok-quiz-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const ROT = path.join(tmp, "wikis", "melosys-fagwiki");
const env = { WIKI_MODEL_ROOTS: ROT, WIKI_READONLY_ROOTS: ROT };
/** Står bare i banken. */
const KANARI = "kanarifuglregelen";
/** Står i banken og på én side: viser at søket ser frasen der den er en side. */
const KONTROLL = "kontrollfrasenforquiz";

beforeAll(() => {
  lagFixtur(ROT);
  mkdirSync(path.join(ROT, ".quiz"));
  writeFileSync(
    path.join(ROT, ".quiz", "x.md"),
    `# Quiz: oppdiktet\n\n\`\`\`quiz\nid: x-1\nquestion: "Gjelder ${KANARI}?"\nexplanation: ${KONTROLL}\n\`\`\`\n`,
  );
  writeFileSync(path.join(ROT, "begreper", "kontroll.md"), `# Kontroll\n\nHer står ${KONTROLL}.\n`);
});

describe("quizbanken i .quiz/ er ingen side for modellverktøyene", () => {
  test("sidelisten har ingen fil fra .quiz/", () => {
    const { sider } = finnSider(ROT);
    expect(sider).toContain("begreper/kontroll.md");
    expect(sider.filter((s) => s.split("/").includes(".quiz"))).toEqual([]);
  });

  test("fagwiki_sok finner aldri en frase som bare står i banken", () => {
    const svar = søk(ROT, env, { tekst: KANARI });
    expect(svar.feil).toBe(false);
    expect(svar.tekst).toStartWith(`Ingen treff for «${KANARI}»`);
  });

  test("fagwiki_sok finner frasen på siden, men ikke i banken", () => {
    const svar = søk(ROT, env, { tekst: KONTROLL });
    expect(svar.tekst).toStartWith(`1 treff for «${KONTROLL}»`);
    expect(svar.tekst).toContain("begreper/kontroll.md:3:");
    expect(svar.tekst).not.toContain(".quiz");
  });

  test("fagwiki_les nekter å lese en bankfil, også via en omvei", () => {
    for (const relPath of [".quiz/x.md", "./.quiz/x.md", "begreper/../.quiz/x.md", ".quiz/../.quiz/x.md"]) {
      const svar = les(ROT, env, { relPath });
      expect(svar.tekst).toBe(IKKE_SIDE);
      expect(svar.tekst).not.toContain(KANARI);
    }
  });
});
