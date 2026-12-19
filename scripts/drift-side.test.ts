// docs/drift-uten-eier.md lærer leseren to regler om skript og arbeidsflyt. De skal holde.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const les = (sti: string) => readFileSync(join(import.meta.dir, "..", sti), "utf8");
const side = les("docs/drift-uten-eier.md");

test("ordet «workflowen» står i hver feilmelding fra deploy.sh etter at deployen kan være startet, og i ingen før", () => {
  expect(side).toContain("se etter ordet `workflowen`");
  const [for_, etter, ...rest] = les("scripts/deploy.sh").split("\nOUT=$(gh workflow run ");
  expect(rest).toEqual([]);
  const meldinger = (del: string) => [...del.matchAll(/\bfail "([^"]*)"/g)].map((m) => m[1]!);
  expect(meldinger(for_!).length).toBeGreaterThan(5);
  expect(meldinger(for_!).filter((m) => m.includes("workflowen"))).toEqual([]);
  expect(meldinger(etter!).length).toBeGreaterThan(5);
  expect(meldinger(etter!).filter((m) => !m.includes("workflowen"))).toEqual([]);
});

test.each(["deploy.yml", "deploy-yggdrasil.yml"])("«Deploy to nais» er siste steg i %s, så et rødt steg før det har ikke endret prod", (fil) => {
  expect(side).toContain("«Deploy to nais»");
  const steg = [...les(`.github/workflows/${fil}`).matchAll(/^      - name: (.+)$/gm)].map((m) => m[1]!);
  expect(steg.filter((s) => s === "Deploy to nais")).toHaveLength(1);
  expect(steg.at(-1)).toBe("Deploy to nais");
});
