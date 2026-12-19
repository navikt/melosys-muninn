// Driftssiden (docs/drift-uten-eier.md) navngir steg i de to deploy-arbeidsflytene.
// Et steg som får nytt navn, skal gjøre siden rød her, ikke ukjent for den som leser den.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const les = (sti: string) => readFileSync(join(import.meta.dir, "..", sti), "utf8");

test("hvert steg i tabellen «Rød kjøring» finnes i en av deploy-arbeidsflytene", () => {
  const steg = ["deploy.yml", "deploy-yggdrasil.yml"].flatMap((f) =>
    [...les(`.github/workflows/${f}`).matchAll(/^      - name: (.+)$/gm)].map((m) => m[1]!),
  );
  const rader = les("docs/drift-uten-eier.md").split("\n## Rød kjøring\n")[1]!.split("\n## ")[0]!
    .split("\n").filter((l) => l.startsWith("| `"));
  const navn = rader.flatMap((l) => [...l.split(" | ")[0]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!));
  expect(navn).toContain("Deploy to nais");
  // «Navn …» er starten på et stegnavn; uten «…» er det hele navnet.
  const ukjente = navn.filter((n) => !steg.some((s) => (n.endsWith(" …") ? s.startsWith(n.slice(0, -2)) : s === n)));
  expect(ukjente).toEqual([]);
});
