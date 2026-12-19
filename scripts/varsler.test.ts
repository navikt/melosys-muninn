// Varslene i nais/varsler.yaml og nais/yggdrasil/varsler.yaml: deploy-stegene
// tar dem med, malen overlever utfyllingen, og tidsvinduene følger probene og
// TIMEOUT. Selve uttrykkene prøves av scripts/varsler-promtool.ts.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fyllMal } from "./nais-mal.ts";

const rot = path.join(import.meta.dir, "..");
const les = (fil: string) => readFileSync(path.join(rot, fil), "utf8");

interface Regel {
  alert: string;
  expr: string;
  for?: string;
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
    expect(annotations.summary).toContain("{{ $labels.pod }}");
    expect(annotations.action).toContain("{{ $labels.pod }}");
    expect(JSON.stringify(varsler(mappe))).not.toContain("\\\\{{");
  });

  test("«ingen klar pod» venter lenger enn startup-proben og ett readiness-intervall", () => {
    expect(minutter(regel(mappe, "IngenKlarPod").for)).toBeGreaterThan(oppstart(mappe) + 10 / 60);
  });
});

test("yggdrasil: stillheten etter en deploy varer lenger enn deploy-stegets TIMEOUT", () => {
  const vindu = /observed_generation\{[^}]*\}\[(\d+m)\]/.exec(regel("nais/yggdrasil", "IngenKlarPod").expr)?.[1];
  expect(minutter(vindu)).toBeGreaterThan(minutter(deploySteg("deploy-yggdrasil.yml").TIMEOUT));
});

test("en Prometheus-mal uten omvendt skråstrek stopper utfyllingen", () => {
  expect(() => fyllMal("{{ $labels.pod }}", {})).toThrow("ukjent i malen");
  expect(fyllMal('{a="{{ b }}"} \\{{ $labels.pod }}', { b: "c" })).toBe('{a="c"} {{ $labels.pod }}');
});

test("fnr-guard.yml kjører promtool på varslene", () => {
  expect(les(".github/workflows/fnr-guard.yml")).toContain("run: bun scripts/varsler-promtool.ts\n");
});
