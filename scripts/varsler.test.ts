// Varslene i nais/varsler.yaml og de to andre appenes varsler.yaml: deploy-stegene
// tar dem med, malen overlever utfyllingen, ventetidene følger probene og målte deployer, og
// tekstene har hele kommandoer. Selve uttrykkene prøves av scripts/varsler-promtool.ts.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fyllMal } from "./nais-mal.ts";

const rot = path.join(import.meta.dir, "..");
const les = (fil: string) => readFileSync(path.join(rot, fil), "utf8");

interface Regel {
  alert: string;
  expr: string;
  for?: string;
  keep_firing_for?: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
}
interface Varsler {
  kind: string;
  metadata: { name: string; namespace: string; labels: Record<string, string> };
  spec: { groups: { name: string; rules: Regel[] }[] };
}
interface Probe {
  initialDelay: number;
  failureThreshold: number;
  periodSeconds: number;
}

const APPER = [
  { app: "melosys-muninn", mappe: "nais", arbeidsflyt: "deploy.yml" },
  { app: "melosys-yggdrasil", mappe: "nais/yggdrasil", arbeidsflyt: "deploy-yggdrasil.yml" },
  { app: "melosys-jira-sok", mappe: "nais/jira-sok", arbeidsflyt: "deploy-jira-sok.yml" },
];

const vars = (mappe: string) => JSON.parse(les(`${mappe}/vars.json`)) as Record<string, string>;
const varsler = (mappe: string) => Bun.YAML.parse(fyllMal(les(`${mappe}/varsler.yaml`), vars(mappe))) as Varsler;
const regel = (mappe: string, slutt: string) =>
  varsler(mappe).spec.groups.flatMap((g) => g.rules).find((r) => r.alert.endsWith(slutt))!;
function deploySteg(arbeidsflyt: string) {
  const yml = Bun.YAML.parse(les(`.github/workflows/${arbeidsflyt}`)) as {
    jobs: Record<string, { steps: { name?: string; env?: Record<string, string> }[] }>;
  };
  return Object.values(yml.jobs).flatMap((j) => j.steps).find((s) => s.name === "Deploy to nais")!.env!;
}
/** «Alerts» i README, på én linje. */
const alertsTekst = () => les("README.md").split("\n## Alerts\n")[1]!.replace(/\s+/g, " ");
const minutter = (s: string | undefined) => Number(/^(\d+)m$/.exec(s ?? "")?.[1]);
/** Lengste tid fra containeren starter til startup-proben gir opp, i minutter. */
function oppstart(mappe: string) {
  const utfylt = les(`${mappe}/app.yaml`).replace(/\{\{.*?\}\}/g, "x");
  const p = (Bun.YAML.parse(utfylt) as { spec: { startup: Probe } }).spec.startup;
  return (p.initialDelay + p.failureThreshold * p.periodSeconds) / 60;
}

describe.each(APPER)("varslene for $app", ({ app, mappe, arbeidsflyt }) => {
  test("deploy-steget legger dem på sammen med appen, med samme vars-fil", () => {
    const env = deploySteg(arbeidsflyt);
    expect(env.RESOURCE!.split(",")).toEqual([`deploy/${mappe}/app.yaml`, `deploy/${mappe}/varsler.yaml`]);
    expect(env.VARS).toBe(`deploy/${mappe}/vars.json`);
  });

  test("ressursen er en PrometheusRule i teamets navnerom", () => {
    const v = varsler(mappe);
    expect(v.kind).toBe("PrometheusRule");
    expect(v.metadata).toEqual({ name: `${app}-varsler`, namespace: "teammelosys", labels: { team: "teammelosys" } });
  });

  test("hver regel når teamets kanal og sier hva som skal sjekkes", () => {
    const regler = varsler(mappe).spec.groups.flatMap((g) => g.rules);
    expect(regler).toHaveLength(2);
    for (const r of regler) {
      // nais sin standardrute plukker opp varsler på `namespace`.
      expect(r.labels.namespace).toBe("teammelosys");
      expect(r.labels.severity).toMatch(/^(critical|warning)$/);
      expect(r.expr).toContain(app);
      for (const a of ["summary", "consequence", "action", "runbook_url"]) expect(r.annotations[a]).toBeTruthy();
      expect(r.annotations.runbook_url).toBe("https://github.com/navikt/melosys-muninn/blob/main/README.md#alerts");
    }
    expect(les("README.md")).toContain("\n## Alerts\n");
  });

  test("Prometheus-malene står igjen etter utfyllingen", () => {
    const { annotations } = regel(mappe, "StarterPaaNytt");
    expect(annotations.summary).toContain("{{ $labels.container }}");
    expect(annotations.action).toContain("{{ $labels.pod }}");
    expect(JSON.stringify(varsler(mappe))).not.toContain("\\\\{{");
  });

  test("tekstene har hele kommandoer, og sier at målingen kan mangle", () => {
    const uklar = regel(mappe, "IngenKlarPod").annotations;
    const vent = minutter(regel(mappe, "IngenKlarPod").for);
    expect(uklar.summary).toEndWith(` på ${vent === 5 ? "fem" : vent} minutter, eller målingen mangler`);
    expect(uklar.action).toContain("Har deploymenten READY 1/1, er appen klar, og bare målingen mangler.");
    expect(uklar.consequence).toStartWith("Er poden nede, ");
    expect(uklar.action).toContain(`\`kubectl --context prod-gcp -n teammelosys get deploy,pod -l app=${app}\``);
    expect(regel(mappe, "StarterPaaNytt").annotations.action).toContain(
      "`kubectl --context prod-gcp -n teammelosys logs {{ $labels.pod }} -c {{ $labels.container }} --previous`",
    );
    for (const r of varsler(mappe).spec.groups.flatMap((g) => g.rules)) {
      expect(JSON.stringify(r.annotations)).not.toMatch(/make deploy|deploy (forrige ref )?på nytt/);
    }
  });

  test("«ingen klar pod» venter lenger enn startup-proben og ett readiness-intervall", () => {
    expect(minutter(regel(mappe, "IngenKlarPod").for)).toBeGreaterThan(oppstart(mappe) + 10 / 60);
  });
});

test("yggdrasil: «ingen klar pod» venter lenger enn den lengste målte deployen", () => {
  // Deploy-steget i kjøring 48355530284 tok 28 min 5 s.
  expect(minutter(regel("nais/yggdrasil", "IngenKlarPod").for)).toBeGreaterThan(28 + 5);
});

test("yggdrasil: teksten sier at en full indeksering gir ett ventet varsel", () => {
  expect(regel("nais/yggdrasil", "IngenKlarPod").annotations.action).toContain(
    "Etter en deploy som bygger hele indeksen på nytt, er ett varsel ventet, og det slutter når poden er klar.",
  );
  const lengst = minutter(deploySteg("deploy-yggdrasil.yml").TIMEOUT);
  expect(alertsTekst()).toMatch(
    new RegExp(`builds the whole index again \\([^)]*\\) can take up to ${lengst} minutes and then gives one alert, which ends when the pod is ready\\.`),
  );
});

test("tabellen i README har reglenes ventetider og alvorlighet", () => {
  const rader = les("README.md").split("\n").filter((l) => l.startsWith("| `Melosys")).map((l) => l.split("|").map((c) => c.trim()));
  const regler = APPER.flatMap(({ mappe }) => varsler(mappe).spec.groups.flatMap((g) => g.rules));
  expect(rader.flatMap((r) => r[1]!.match(/\w+/g)!).sort()).toEqual(regler.map((r) => r.alert).sort());
  for (const r of regler) {
    const [, , når, alvor] = rader.find((rad) => rad[1]!.includes(r.alert))!;
    expect([r.alert, alvor]).toEqual([r.alert, r.labels.severity]);
    if (r.for) expect(når).toContain(`for ${minutter(r.for)} minutes`);
  }
  expect(alertsTekst()).toContain(`yggdrasil waits ${minutter(regel("nais/yggdrasil", "IngenKlarPod").for)} minutes`);
});

test("README sier at en manglende måling gir samme varsel", () => {
  expect(les("README.md")).toMatch(/\n\| `MelosysMuninnIngenKlarPod` \| .*, or the metric is missing \|/);
  expect(alertsTekst()).toContain(
    "shows `READY 1/1` and the alert says no pod is ready: only the metric is missing, because the rule also fires without one. Do not deploy.",
  );
});

test("omstartsregelen er den samme for alle appene", () => {
  const [a, ...andre] = APPER.map(({ app, mappe }) => {
    const { expr, keep_firing_for } = regel(mappe, "StarterPaaNytt");
    return { expr: expr.replaceAll(app, "APP"), keep_firing_for };
  });
  for (const b of andre) expect(b).toEqual(a!);
});

test("en Prometheus-mal uten omvendt skråstrek stopper utfyllingen", () => {
  expect(() => fyllMal("{{ $labels.pod }}", {})).toThrow("ukjent i malen");
  expect(fyllMal('{a="{{ b }}"} \\{{ $labels.pod }}', { b: "c" })).toBe('{a="c"} {{ $labels.pod }}');
});

test("«Alerts» i README har tilbakerulling for hver app", () => {
  const alerts = les("README.md").split("\n## Alerts\n")[1]!;
  expect(alerts).toContain("\nscripts/deploy.sh <sha>\n");
  expect(alerts).toContain(
    "\ngh workflow run deploy-yggdrasil.yml -R navikt/melosys-muninn --ref main -f yggdrasil_ref=<sha> -f cluster=prod-gcp\n",
  );
  for (const { arbeidsflyt } of APPER) expect(alerts).toContain(arbeidsflyt);
});

test("sjekken av en muninn-SHA i README finner alle *_MIN_COMMIT i deploy.yml", () => {
  const blokk = les("README.md").split("```sh\n").map((b) => b.split("\n```")[0]!).find((b) => b.startsWith("sha=<sha>\n"))!;
  const bin = mkdtempSync(path.join(tmpdir(), "varsler-gh-"));
  try {
    const gh = `#!/bin/sh\ncase "$*" in *deploy.yml*) cat '${path.join(rot, ".github/workflows/deploy.yml")}';; *) echo "$2";; esac\n`;
    writeFileSync(path.join(bin, "gh"), gh, { mode: 0o755 });
    const skript = blokk.replace("<sha>", "abc").replace(/\nDRY_RUN=1 .*$/, "");
    const ut = Bun.spawnSync(["bash", "-c", skript], { env: { PATH: `${bin}:${process.env.PATH}` } }).stdout.toString();
    const minste = [...les(".github/workflows/deploy.yml").matchAll(/^ +(\w+_MIN_COMMIT): (\w+)$/gm)];
    expect(minste.length).toBeGreaterThan(0);
    expect(ut.trim().split("\n")).toEqual(minste.map(([, navn, sha]) => `${navn}: repos/RuneLind/muninn/compare/${sha}...abc`));
    for (const [, navn] of minste) expect(alertsTekst()).toContain(`- \`${navn}: behind\``);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

test("Slack-linjene i README leser bare annotasjoner reglene har", () => {
  const navn = [...alertsTekst().matchAll(/\\\{\{ \.Annotations\.(\w+) \}\}/g)].map((m) => m[1]!);
  const regler = APPER.flatMap(({ mappe }) => varsler(mappe).spec.groups.flatMap((g) => g.rules));
  for (const r of regler) expect(navn.sort()).toEqual(Object.keys(r.annotations).sort());
});

// En docker som svarer slik kroppen sier; `$*` er argumentene til `docker`.
test.each([
  ["begge kjøringene er grønne", "exit 0", true],
  ["docker drept av et signal", "kill -KILL $$", false],
  ["docker drept under «test rules»", 'case "$*" in *" test rules "*) kill -KILL $$;; esac', false],
  ["«check rules» feiler", 'case "$*" in *" check rules "*) exit 3;; esac', false],
  ["«test rules» feiler", 'case "$*" in *" test rules "*) exit 1;; esac', false],
  ["docker finnes ikke", null, false],
] as const)("varsler-promtool.ts: %s", (_, kropp, grønn) => {
  const bin = mkdtempSync(path.join(tmpdir(), "varsler-docker-"));
  try {
    if (kropp) writeFileSync(path.join(bin, "docker"), `#!/bin/sh\n${kropp}\n`, { mode: 0o755 });
    const p = Bun.spawnSync([process.execPath, path.join(rot, "scripts/varsler-promtool.ts")], { env: { PATH: bin } });
    expect(p.exitCode === 0).toBe(grønn);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

test("fnr-guard.yml kjører promtool på varslene", () => {
  expect(les(".github/workflows/fnr-guard.yml")).toContain("run: bun scripts/varsler-promtool.ts\n");
});
