/**
 * Filen med Jira-saker som scripts/publiser-jira.ts laster opp og jira-sok
 * leser. Begge bruker denne modulen, så de er enige om formatet.
 */

/** Skrevet her og ikke tatt som argument, så Jira-tekst ikke kan havne i en wikibøtte ved en skrivefeil. */
export const JIRA_BØTTE = "melosys-jira-sok";
export const JIRA_OBJEKT = "jira.json";
export const FILVERSJON = 1;
export const MAKS_FIL_BYTE = 64 * 1024 * 1024;

export interface Sak {
  sak: string;
  tittel: string;
  status: string;
  type: string;
  epic: string | null;
  epicTittel: string | null;
  etiketter: string[];
  /** Dagen saken sist ble endret i Jira, YYYY-MM-DD. */
  endret: string;
  tekst: string;
}

export interface JiraFil {
  versjon: typeof FILVERSJON;
  /** Den nyeste `endret` blant sakene: så langt fram går kopien. */
  sisteEndring: string;
  saker: Sak[];
}

export const SAKSNØKKEL = /^MELOSYS-[1-9]\d{0,5}$/;
/** En epic kan ligge i et annet prosjekt enn sakene. */
export const EPICNØKKEL = /^[A-Z][A-Z0-9_]{1,19}-[1-9]\d{0,5}$/;
export const DAG = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

const erObjekt = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const TEKSTFELT = ["sak", "tittel", "status", "type", "endret", "tekst"] as const;
const FELT = new Set<string>([...TEKSTFELT, "epic", "epicTittel", "etiketter"]);

/** Hva som er galt med saken, eller null. Sier aldri hva som står i den. */
function feilISak(v: unknown): string | null {
  if (!erObjekt(v)) return "er ikke et objekt";
  for (const f of TEKSTFELT) if (typeof v[f] !== "string") return `mangler ${f}`;
  for (const f of ["epic", "epicTittel"]) if (v[f] !== null && typeof v[f] !== "string") return `har feil type i ${f}`;
  if (!Array.isArray(v.etiketter) || !v.etiketter.every((e) => typeof e === "string")) return "har feil type i etiketter";
  if (Object.keys(v).some((k) => !FELT.has(k))) return "har et ukjent felt";
  if (!SAKSNØKKEL.test(v.sak as string)) return "har ikke en MELOSYS-nøkkel";
  if (v.epic !== null && !EPICNØKKEL.test(v.epic as string)) return "har en epic uten en gyldig nøkkel";
  if (!DAG.test(v.endret as string)) return "har ikke en dato i endret";
  return null;
}

/** Leser filen, og kaster med en forklaring uten innhold fra filen når noe er galt. */
export function lesJiraFil(tekst: string): JiraFil {
  let v: unknown;
  try {
    v = JSON.parse(tekst);
  } catch {
    // Feilen fra JSON.parse kan gjengi tekst fra filen.
    throw new Error("filen er ikke gyldig JSON");
  }
  if (!erObjekt(v)) throw new Error("filen er ikke et JSON-objekt");
  if (v.versjon !== FILVERSJON) throw new Error(`filen har ikke versjon ${FILVERSJON}`);
  if (!Array.isArray(v.saker) || v.saker.length === 0) throw new Error("filen har ingen saker");
  const sett = new Set<string>();
  v.saker.forEach((s, i) => {
    const feil = feilISak(s);
    if (feil) throw new Error(`sak nummer ${i + 1} ${feil}`);
    const { sak } = s as Sak;
    if (sett.has(sak)) throw new Error(`${sak} står to ganger`);
    sett.add(sak);
  });
  const saker = v.saker as Sak[];
  if (v.sisteEndring !== nyesteEndring(saker)) throw new Error("sisteEndring er ikke datoen til den sist endrede saken");
  if (Object.keys(v).some((k) => !["versjon", "sisteEndring", "saker"].includes(k))) throw new Error("filen har et ukjent felt");
  return v as unknown as JiraFil;
}

export const nyesteEndring = (saker: Sak[]) => saker.reduce((nyest, s) => (s.endret > nyest ? s.endret : nyest), "");
