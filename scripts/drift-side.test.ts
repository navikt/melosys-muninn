// docs/drift.md sier at ingenting er endret i prod når «Deploy to nais» ikke ble kjørt.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const les = (sti: string) => readFileSync(join(import.meta.dir, "..", sti), "utf8");

test.each(["deploy.yml", "deploy-yggdrasil.yml", "deploy-jira-sok.yml"])("«Deploy to nais» er det siste steget i %s, og det eneste som deployer", (fil) => {
  expect(les("docs/drift.md")).toContain("**«Deploy to nais» ble ikke kjørt.** Da er ingenting endret i prod.");
  const steg = les(`.github/workflows/${fil}`).split(/^      - /m).slice(1);
  expect(steg.at(-1)).toStartWith("name: Deploy to nais\n");
  expect(steg.filter((s) => s.includes("uses: nais/deploy/"))).toEqual([steg.at(-1)!]);
});
