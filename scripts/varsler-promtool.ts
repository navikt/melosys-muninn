/**
 * Fyller inn varsler.yaml for hver app slik deployen
 * gjør, og kjører `promtool check rules` og `promtool test rules` på dem i
 * Docker. Testseriene står i scripts/varsler.promtool.yaml.
 *
 *   bun scripts/varsler-promtool.ts
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fyllMal } from "./nais-mal.ts";

// prom/prometheus 3.17.0
const BILDE = "prom/prometheus@sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c";
const rot = path.join(import.meta.dir, "..");
const tmp = mkdtempSync(path.join(tmpdir(), "varsler-promtool-"));

// exitCode er null når docker dør av et signal, og process.exit(null) gir 0.
function promtool(...args: string[]): boolean {
  const bruker = `${process.getuid!()}:${process.getgid!()}`;
  const kommando = ["docker", "run", "--rm", "--network", "none", "--user", bruker, "-v", `${tmp}:/w:ro`, "-w", "/w"];
  return Bun.spawnSync([...kommando, "--entrypoint", "promtool", BILDE, ...args], { stdout: "inherit", stderr: "inherit" }).exitCode === 0;
}

let grønn = false;
try {
  for (const [mappe, navn] of [["nais", "muninn"], ["nais/yggdrasil", "yggdrasil"], ["nais/jira-sok", "jira-sok"]] as const) {
    const vars = JSON.parse(readFileSync(path.join(rot, mappe, "vars.json"), "utf8")) as Record<string, string>;
    const ressurs = Bun.YAML.parse(fyllMal(readFileSync(path.join(rot, mappe, "varsler.yaml"), "utf8"), vars)) as { spec: unknown };
    // promtool leser reglene, ikke Kubernetes-ressursen. JSON er gyldig YAML.
    writeFileSync(path.join(tmp, `${navn}.yaml`), JSON.stringify(ressurs.spec, null, 2));
  }
  copyFileSync(path.join(import.meta.dir, "varsler.promtool.yaml"), path.join(tmp, "test.yaml"));
  grønn = promtool("check", "rules", "muninn.yaml", "yggdrasil.yaml", "jira-sok.yaml") && promtool("test", "rules", "test.yaml");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(grønn ? 0 : 1);
