// Koblingen mellom melosys-muninn og melosys-yggdrasil går gjennom fire filer
// som ingen deploy sammenligner: oppføringen i bots/*/.mcp.json, muninns
// utgående regel i nais/app.yaml, yggdrasils inngående regel i
// nais/yggdrasil/app.yaml og repolista i den samme. En feil i én av dem gir
// ingen feil ved deploy, bare en bot uten kodeverktøy.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const rot = path.join(import.meta.dir, "..");
const les = (...del: string[]) => readFileSync(path.join(rot, ...del), "utf8");

type Regel = { application?: string; namespace?: string; cluster?: string };
type Manifest = {
  spec: {
    accessPolicy?: { inbound?: { rules?: Regel[] }; outbound?: { rules?: Regel[] } };
    env?: { name: string; value?: unknown }[];
  };
};

/** Manifestet med `{{ nøkkel }}` fylt inn fra vars-fila, som nais/deploy gjør. */
function manifest(app: string[], vars: string[]): { app: Manifest; vars: Record<string, string> } {
  const v = JSON.parse(les(...vars)) as Record<string, string>;
  const fylt = les(...app).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => v[k] ?? `fra-arbeidsflyten-${k}`);
  return { app: Bun.YAML.parse(fylt) as Manifest, vars: v };
}

const muninn = manifest(["nais", "app.yaml"], ["nais", "vars.json"]);
const ygg = manifest(["nais", "yggdrasil", "app.yaml"], ["nais", "yggdrasil", "vars.json"]);

/** Regelen slipper til en app i samme namespace og cluster. */
const sammeNamespace = (r: Regel, ns: string) =>
  (r.namespace === undefined || r.namespace === ns) && r.cluster === undefined;

type Server = { type?: string; url?: string; command?: string };
const httpServere = readdirSync(path.join(rot, "bots"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => {
    let tekst: string;
    try {
      tekst = les("bots", d.name, ".mcp.json");
    } catch {
      return [];
    }
    const servere = (JSON.parse(tekst) as { mcpServers?: Record<string, Server> }).mcpServers ?? {};
    return Object.entries(servere)
      .filter(([, s]) => s.url !== undefined)
      .map(([navn, s]) => ({ bot: d.name, navn, server: s }));
  });

describe("bots/*/.mcp.json: HTTP-serverne", () => {
  test("melosys-boten har yggdrasil-serveren", () => {
    expect(httpServere.map((s) => `${s.bot}/${s.navn}`)).toContain("melosys/yggdrasil");
  });

  // muninn kjører en oppføring med en annen type (også yggdrasil-READMEs
  // `streamable-http`) som en stdio-server, som da mangler `command`. Bare
  // `http` får muninns nye økt når serveren har glemt den gamle.
  test.each(httpServere.map((s) => [`${s.bot}/${s.navn}`, s.server] as const))('%s har type "http"', (_, s) => {
    expect(s.type).toBe("http");
  });

  // En vert uten punktum er en app i namespacet, nådd gjennom Service-en på
  // port 80. nais slipper ikke trafikken fram uten en utgående regel her og
  // en inngående regel hos appen.
  test.each(httpServere.map((s) => [`${s.bot}/${s.navn}`, s.server.url!] as const))(
    "%s når en app nais/app.yaml har en utgående regel til",
    (_, url) => {
      const u = new URL(url);
      expect(u.protocol).toBe("http:");
      expect(u.hostname).not.toContain(".");
      expect(u.port).toBe("");
      const regler = muninn.app.spec.accessPolicy?.outbound?.rules ?? [];
      expect(regler.filter((r) => r.application === u.hostname && sammeNamespace(r, muninn.vars.namespace!))).toHaveLength(1);
    },
  );

  test("yggdrasil-serveren peker på appen i nais/yggdrasil/vars.json, på /mcp", () => {
    const url = new URL(httpServere.find((s) => s.bot === "melosys" && s.navn === "yggdrasil")!.server.url!);
    expect(url.hostname).toBe(ygg.vars.app_name!);
    expect(url.pathname).toBe("/mcp");
  });
});

describe("nais/yggdrasil/app.yaml", () => {
  test("slipper inn melosys-muninn fra nais/vars.json", () => {
    const regler = ygg.app.spec.accessPolicy?.inbound?.rules ?? [];
    expect(regler.filter((r) => r.application === muninn.vars.app_name && sammeNamespace(r, ygg.vars.namespace!))).toHaveLength(1);
  });

  // Reglene fra parseSyncRepos i yggdrasils src/config.ts. En oppføring
  // yggdrasil avviser, logges og hoppes over; poden blir klar uten den.
  test("YGGDRASIL_REPOS er en liste yggdrasil godtar hele", () => {
    const env = ygg.app.spec.env ?? [];
    expect(env.filter((e) => e.name === "YGGDRASIL_REPOS")).toHaveLength(1);
    const verdi = env.find((e) => e.name === "YGGDRASIL_REPOS")!.value;
    expect(typeof verdi).toBe("string");
    const repoer = JSON.parse(verdi as string) as { name: unknown; url: unknown; languages?: unknown; exclude?: unknown }[];
    expect(Array.isArray(repoer)).toBe(true);
    expect(repoer.length).toBeGreaterThan(0);
    const navn = new Set<string>();
    for (const r of repoer) {
      expect(Object.keys(r).every((k) => ["name", "url", "languages", "exclude"].includes(k))).toBe(true);
      expect(r.name).toMatch(/^[A-Za-z0-9._-]+$/);
      expect(r.name).not.toMatch(/^\.+$/);
      expect(navn.has(r.name as string)).toBe(false);
      navn.add(r.name as string);
      const m = /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\.git$/.exec(r.url as string);
      expect(m).not.toBeNull();
      // Bare offentlige navikt-repoer: imaget har ingen GitHub-tilgang.
      expect(m![1]).toBe("navikt");
      // Navnet er det boten og personaen kaller repoet; det skal være repoets eget.
      expect(m![2]).toBe(r.name as string);
      if (r.languages !== undefined) {
        expect(Array.isArray(r.languages) && r.languages.length > 0).toBe(true);
        for (const l of r.languages as unknown[]) expect(["java", "kotlin", "typescript", "tsx"]).toContain(l);
      }
      if (r.exclude !== undefined) {
        expect(Array.isArray(r.exclude) && (r.exclude as unknown[]).every((g) => typeof g === "string")).toBe(true);
      }
    }
  });

  // Personaen sier hvilke repoer boten har kode fra, med navnet i fet skrift;
  // et repo lagt til eller fjernet her må legges til eller fjernes der også.
  const repoNavn = () =>
    (JSON.parse(ygg.app.spec.env!.find((e) => e.name === "YGGDRASIL_REPOS")!.value as string) as { name: string }[])
      .map((r) => r.name)
      .sort();
  const persona = les("bots", "melosys", "CLAUDE.md").replace(/\s+/g, " ");

  test("personaen nevner hvert repo i YGGDRASIL_REPOS", () => {
    for (const navn of repoNavn()) expect(persona).toContain(`**${navn}**`);
  });

  test("personaen hevder ikke kode fra et repo utenfor YGGDRASIL_REPOS", () => {
    const fete = [...new Set([...persona.matchAll(/\*\*(melosys-[A-Za-z0-9._-]+)\*\*/g)].map((m) => m[1]!))].sort();
    expect(fete).toEqual(repoNavn());
    // Hintet i kodeverktøyenes feilregel gir modellen repoenes navn.
    const regel = /Repoet heter nøyaktig ([^.]*)\./.exec(persona);
    expect(regel).not.toBeNull();
    const iRegel = [...regel![1]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!).sort();
    expect(iRegel).toEqual(repoNavn());
  });
});

// Personaens kodeavsnitt mot det yggdrasil faktisk svarer, og mot
// akseptansetesten «Hvem kaller SaksrelasjonService.finnVedRinaSaksnummer i
// melosys-eessi?».
describe("bots/melosys/CLAUDE.md: kodeverktøyene", () => {
  const persona = les("bots", "melosys", "CLAUDE.md").replace(/\s+/g, " ");

  // yggdrasils read_source svarer `commit: <sha>\ngithub_url: <url>\n\n<kode>`.
  // En persona som sier at svaret begynner med `github_url:`, kan få modellen
  // til å tro at lenken mangler.
  test("beskriver read_source-svaret med linjen commit: før github_url:", () => {
    expect(persona).toMatch(/fra `read_source`[^.]*`commit:`[^.]*`github_url:`/);
  });

  // Eksempellenken må ikke kunne kopieres som svar for en av kallerne: den
  // åpner da en annen commit og et annet linjespenn enn verktøyet ga.
  const kallerfiler = [
    "SakController",
    "BehandleBucIdentifisertService",
    "KopierBucService",
    "OpprettUtgaaendeJournalpostService",
    "JournalpostSedKoblingService",
    "SedMottakService",
    "SaksrelasjonService",
  ];
  const githubLenker = [...persona.matchAll(/https:\/\/github\.com\/[^\s)`]+/g)].map((m) => m[0]);

  test("personaen har en eksempellenke til GitHub", () => {
    expect(githubLenker.length).toBeGreaterThan(0);
  });

  test.each(kallerfiler)("ingen eksempellenke peker på %s eller testen dens", (klasse) => {
    for (const lenke of githubLenker) {
      const fil = new URL(lenke).pathname.split("/").pop()!;
      expect(fil.startsWith(klasse), lenke).toBe(false);
      expect(lenke).not.toContain(`${klasse}.`);
    }
  });

  // yggdrasil indekserer .js/.jsx som TSX og bygger kallgrafen for
  // TypeScript.
  test("sier ikke at melosys-webs JavaScript mangler i indeksen", () => {
    expect(persona).not.toMatch(/bare TypeScript-filene/);
    expect(persona).not.toMatch(/`\.jsx?`[^.]*ikke indeksert/);
  });

  test("kallerne i melosys-web kommer fra symbol_context, med search_pattern når callers er tom", () => {
    expect(persona).not.toMatch(/Kallgrafen finnes bare for Java og Kotlin/);
    expect(persona).not.toMatch(/`callers` alltid tom/);
    expect(persona).toMatch(/I melosys-web gir `callers` /);
    expect(persona).toMatch(
      /Er `callers` tom for et symbol i melosys-web, søk likevel etter navnet med `search_pattern` og si at svaret bygger på et tekstsøk/,
    );
  });

  // I melosys-web teller JSX som kall, og grafen mangler kall den ikke kan
  // knytte til et symbol (yggdrasils README, «TypeScript calls»).
  test("forklarer hva kallgrafen i melosys-web ser og ikke ser", () => {
    expect(persona).toMatch(/\(`<Alert>` og `<Nav\.Alert>` teller som kall\)/);
    expect(persona).toMatch(
      /Kallgrafen ser ikke kall på en variabel, en prop eller en verdi hentet ut av et objekt, og ikke kall i kode på toppnivå i en fil\./,
    );
  });

  // Kode rett inne i et tilbakekall til testrammeverket (describe/it i
  // *.test.*, test/test.describe i Playwrights *.spec.*) er kode på toppnivå
  // for yggdrasil og har ingen eier; kall i en hjelpefunksjon på toppnivå i
  // testfila eller i en `function` lagres.
  test("testkallere i melosys-web: *.test.* og *.spec.*, bare hjelpefunksjoner, aldri en komplett liste", () => {
    expect(persona).toMatch(/en test ligger under `src\/test` eller i en fil som heter `\*\.test\.\*` eller `\*\.spec\.\*`/);
    expect(persona).toMatch(
      /hjelpefunksjoner [^.]*utenfor testrammeverkets tilbakekall \(som `renderComponent` i en `\*\.test\.tsx`\)[^.]*`function`/,
    );
    expect(persona).toMatch(
      /Kall rett inne i testrammeverkets tilbakekall \(`describe`, `it`, `test`, `test\.describe` og lignende\) er ikke i kallgrafen\./,
    );
    expect(persona).not.toMatch(/`describe`- og `it`-tilbakekallene/);
    expect(persona).toMatch(/si aldri at listen over testkallere er komplett/);
  });

  // I prod 2026-12-09 gikk «Hvor brukes Alert fra navFrontend i melosys-web?»
  // til search_pattern i 2 av 3 kjøringer: steg 2 nevnte bare «hvem kaller».
  // Steg 3 får ingen egen regel om når tekstsøk er lov. yggdrasil lagrer bare
  // kall og JSX-elementer som kanter, så en verdi som sendes videre er ikke med.
  test("«hvor brukes» og «hvor vises» går til symbol_context", () => {
    const rå = les("bots", "melosys", "CLAUDE.md");
    const steg2 = rå.slice(rå.indexOf("2. **Hvem kaller den"), rå.indexOf("3. **Selve koden")).replace(/\s+/g, " ");
    const steg3 = rå.slice(rå.indexOf("3. **Selve koden"), rå.indexOf("4. **Finner du ikke")).replace(/\s+/g, " ");
    expect(persona).toMatch(/hvem som kaller en metode, hvor en funksjon eller komponent brukes, hvor en klasse/);
    expect(steg2).toMatch(/^2\. \*\*Hvem kaller den, hvor brukes den:\*\* `symbol_context`/);
    expect(steg2).toMatch(
      /Det gjelder også «hvor brukes», «hvor vises» og «hvem bruker» en funksjon, hook eller komponent: svaret er `callers`\./,
    );
    // Regelen for tom `callers` gjelder bare melosys-web; ingen henvisning skal love mer.
    expect(steg2).not.toMatch(/gjelder reglene for det lenger ned/);
    expect(steg2).toMatch(/Spør noen hvem som kaller noe eller hvor det brukes, så list opp alle kallerne/);
    expect(steg2).toMatch(
      /Når spørsmålet er hvor noe brukes eller vises, eller hvem som bruker det, i melosys-web, si at listen er fra kallgrafen og ikke er komplett: kall gjennom en variabel, en prop eller en verdi hentet ut av et objekt, en funksjon eller komponent som sendes videre som verdi \(som prop eller tilbakekall\), og bruk i kode på toppnivå er ikke med\./,
    );
    // Forbeholdet skal nevne hvert hull setningen foran nevner.
    const forbehold = steg2.slice(steg2.indexOf("Når spørsmålet er hvor noe brukes"));
    const forbeholdet = forbehold.slice(0, forbehold.indexOf("er ikke med.") + "er ikke med.".length);
    const foran = steg2.slice(steg2.indexOf("Kallgrafen ser ikke kall på"), steg2.indexOf("Når spørsmålet er hvor noe brukes"));
    for (const hull of ["en variabel", "en prop", "en verdi hentet ut av et objekt", "toppnivå"]) {
      expect(foran, hull).toContain(hull);
      expect(forbeholdet, hull).toContain(hull);
    }
    expect(forbeholdet).not.toMatch(/bare viser kall/);
    expect(steg3).toBe("3. **Selve koden:** `read_source` med repo, sti og linjer. `file_outline` viser symbolene i en fil, og `search_pattern` søker etter tekst. ");
  });

  test("ber om search_pattern i melosys-web før boten sier at den ikke fant noe", () => {
    expect(persona).toMatch(/prøv så én gang til \([^)]*`search_pattern` i melosys-web\)\. Først da sier du at du ikke fant det/);
  });
});

// docs/ beskriver personaen; en side som sier at kallgrafen bare dekker Java
// og Kotlin, gir den som leser den et feil bilde av melosys-web.
describe("docs/*.md: kallgrafen", () => {
  const sider = readdirSync(path.join(rot, "docs")).filter((f) => f.endsWith(".md"));

  test("docs/ har sider", () => {
    expect(sider.length).toBeGreaterThan(0);
  });

  test.each(sider)("%s sier ikke at kallgrafen bare dekker Java og Kotlin, eller at callers er tom i melosys-web", (side) => {
    const tekst = les("docs", side).replace(/\s+/g, " ");
    expect(tekst).not.toMatch(/(Java and Kotlin|Java\/Kotlin|Java or Kotlin) only/i);
    expect(tekst).not.toMatch(/only (for )?(Java and Kotlin|Java\/Kotlin)/i);
    expect(tekst).not.toMatch(/no calls from TypeScript/i);
    expect(tekst).not.toMatch(/`callers` is always empty/i);
    expect(tekst).not.toMatch(/melosys-web[^.]*callers[^.]*always empty/i);
  });
});
