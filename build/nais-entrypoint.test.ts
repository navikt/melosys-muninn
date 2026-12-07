// Rekkefølgen i build/nais-entrypoint.ts: sjekk, migrering, sjekk igjen, server.
// Sjekken slipper gjennom en database som ligger bak imaget bare fordi den kjøres
// på nytt etter migreringen. Uten den andre kjøringen ville en migrering som ikke
// lager tabellen sin, starte serveren på et ufullstendig skjema.
//
// Testen kopierer det ekte inngangsskriptet inn i en mappe med stand-in-skript
// som skriver hvert kall til en logg, så den trenger ingen database.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const INNGANG = fileURLToPath(new URL("./nais-entrypoint.ts", import.meta.url));

function kjør(feilerPå?: { skript: string; kall: number }): { kode: number; kall: string[] } {
  const mappe = mkdtempSync(join(tmpdir(), "inngang-rekkefolge-"));
  const logg = join(mappe, "kall.log");
  writeFileSync(logg, "");
  mkdirSync(join(mappe, "db"));
  mkdirSync(join(mappe, "src"));
  copyFileSync(INNGANG, join(mappe, "nais-entrypoint.ts"));
  for (const skript of ["db/require-provisioned.ts", "db/migrate.ts"]) {
    const feil = feilerPå?.skript === skript ? feilerPå.kall : 0;
    writeFileSync(
      join(mappe, skript),
      `import { appendFileSync, readFileSync } from "node:fs";
appendFileSync(${JSON.stringify(logg)}, ${JSON.stringify(skript)} + "\\n");
const n = readFileSync(${JSON.stringify(logg)}, "utf8").split("\\n").filter((l) => l === ${JSON.stringify(skript)}).length;
if (n === ${feil}) process.exit(1);
`,
    );
  }
  writeFileSync(
    join(mappe, "src/index.ts"),
    `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(logg)}, "server\\n");`,
  );
  try {
    const prosess = Bun.spawnSync([process.execPath, join(mappe, "nais-entrypoint.ts")], {
      cwd: mappe,
      env: { PATH: process.env.PATH ?? "", DATABASE_URL: "postgres://ubrukt" },
    });
    return { kode: prosess.exitCode ?? -1, kall: readFileSync(logg, "utf8").trim().split("\n") };
  } finally {
    rmSync(mappe, { recursive: true, force: true });
  }
}

describe("build/nais-entrypoint.ts", () => {
  test("sjekker skjemaet, migrerer og sjekker igjen før serveren starter", () => {
    const { kode, kall } = kjør();
    expect(kode).toBe(0);
    expect(kall).toEqual(["db/require-provisioned.ts", "db/migrate.ts", "db/require-provisioned.ts", "server"]);
  });

  test("en avvisning i den andre sjekken stopper oppstarten", () => {
    const { kode, kall } = kjør({ skript: "db/require-provisioned.ts", kall: 2 });
    expect(kode).toBe(1);
    expect(kall).toEqual(["db/require-provisioned.ts", "db/migrate.ts", "db/require-provisioned.ts"]);
  });
});
