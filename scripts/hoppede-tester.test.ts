import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hoppedeTester, ikkeTillatt, TILLATT } from "./hoppede-tester.ts";

// Formen bun 1.3 og 1.4 skriver med --reporter=junit.
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="4" skipped="3">
  <testsuite name="scripts/publiser-felles-wiki.datafiler.test.ts" file="scripts/publiser-felles-wiki.datafiler.test.ts">
    <testcase name="kjører" classname="" time="0" file="scripts/publiser-felles-wiki.datafiler.test.ts" line="2" assertions="1" />
    <testcase name="fasiten er lik muninns kopi (MUNINN_KILDE)" classname="" time="0" file="scripts/publiser-felles-wiki.datafiler.test.ts" line="42" assertions="0">
      <skipped />
    </testcase>
    <testsuite name="gruppe" file="scripts/annen.test.ts" line="4">
      <testcase name="inni &quot;gruppe&quot; &amp; &lt;mer&gt;" classname="gruppe" time="0" file="scripts/annen.test.ts" line="4" assertions="0">
        <skipped />
      </testcase>
    </testsuite>
    <testcase name="todo-test" classname="" time="0" file="scripts/annen.test.ts" line="5" assertions="0">
      <skipped message="TODO" />
    </testcase>
  </testsuite>
</testsuites>`;

test("leser hoppede tester med fil og navn, også i en describe-gruppe og som todo", () => {
  const { kjørt, hoppet } = hoppedeTester(XML);
  expect(kjørt).toBe(4);
  expect(hoppet).toEqual([
    { fil: "publiser-felles-wiki.datafiler.test.ts", navn: "fasiten er lik muninns kopi (MUNINN_KILDE)" },
    { fil: "annen.test.ts", navn: 'inni "gruppe" & <mer>' },
    { fil: "annen.test.ts", navn: "todo-test" },
  ]);
});

test("bare de tre navngitte testene er tillatt å hoppe over", () => {
  expect(TILLATT).toHaveLength(3);
  expect(TILLATT.map((t) => t.fil)).toContain("publiser-felles-wiki.innsatsfil.test.ts");
  expect(ikkeTillatt(hoppedeTester(XML).hoppet).map((h) => h.navn)).toEqual(['inni "gruppe" & <mer>', "todo-test"]);
  expect(ikkeTillatt([{ fil: "annen.test.ts", navn: TILLATT[0]!.navn }])).toHaveLength(1);
});

test("leser rapporten bun selv skriver", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "junit-"));
  const ut = path.join(dir, "junit.xml");
  try {
    const r = Bun.spawnSync([process.execPath, "test", "--reporter=junit", `--reporter-outfile=${ut}`, "scripts/publiser-felles-wiki.datafiler.test.ts"], {
      cwd: path.join(import.meta.dir, ".."),
      env: { ...process.env, MUNINN_KILDE: "" },
    });
    expect(r.exitCode).toBe(0);
    const { kjørt, hoppet } = hoppedeTester(readFileSync(ut, "utf8"));
    expect(kjørt).toBeGreaterThan(1);
    expect(hoppet).toEqual([TILLATT[0]!]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
