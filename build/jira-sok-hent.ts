/**
 * Holder indeksen lik filen i bøtta. En ny fil leses ferdig og sjekkes før den
 * tar over. Er filen slettet, slutter søket å svare. Ved alle andre feil brukes
 * den forrige indeksen videre, men ikke stort lenger enn en time.
 */
import { JIRA_OBJEKT, lesJiraFil, MAKS_FIL_BYTE } from "./jira-fil.ts";
import { type Indeks, lagIndeks } from "./jira-sok-indeks.ts";
import { type Logg, vask } from "./jira-sok-kjerne.ts";

const GOOGLE = "https://storage.googleapis.com";
const NØKKEL_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
export const INTERVALL_MS = 10 * 60_000;
export const ETTER_FEIL_MS = 60_000;
/** Så lenge brukes en indeks uten at bøtta kan leses. En sak som er tatt ut, skal ikke bli stående. */
export const MAKS_UTEN_LESING_MS = 60 * 60_000;

/** Indeksen for innholdet i en Jira-fil, med identnumre fjernet fra hvert felt. */
export function lesIndeks(innhold: string, logg: Logg): Indeks {
  const fil = lesJiraFil(innhold);
  const vaskede: string[] = [];
  const saker = fil.saker.map((s) => {
    let antall = 0;
    const v = <T extends string | null>(t: T): T => {
      if (t === null) return t;
      const r = vask(t);
      antall += r.antall;
      return r.tekst as T;
    };
    const ren = { ...s, tittel: v(s.tittel), status: v(s.status), type: v(s.type), epicTittel: v(s.epicTittel), etiketter: s.etiketter.map(v), tekst: v(s.tekst) };
    if (antall > 0) vaskede.push(s.sak);
    return ren;
  });
  if (vaskede.length > 0) logg("warn", "Fjernet identnummer fra saker i Jira-filen", { saker: vaskede });
  return lagIndeks({ ...fil, saker });
}

export interface Kildevalg {
  bøtte: string;
  /** Prosjektet som må eie bøtta. Bøttenavn er felles for hele Google. */
  prosjektnummer: string;
  logg: Logg;
  /** Testene bruker sin egen server. Nøkkelen sendes bare til Google. */
  adresse?: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export class Kilde {
  indeks: Indeks | null = null;
  /** Første forsøk er ferdig, uansett utfall. Da er poden klar. */
  forsøkt = false;
  #generasjon: string | null = null;
  #sistLest = 0;
  /** Hvordan forrige forsøk gikk, så loggen sier fra når noe endrer seg. */
  #forrige: "fil" | "ingen fil" | "feil" | null = null;
  constructor(private readonly valg: Kildevalg) {}

  /** Ser etter en ny fil. Svarer med hvor lenge det er til neste gang. */
  async sjekk(): Promise<number> {
    try {
      await this.#hent();
      this.#sistLest = Date.now();
      return INTERVALL_MS;
    } catch (e) {
      this.#forrige = "feil";
      if (Date.now() - this.#sistLest > MAKS_UTEN_LESING_MS) this.#tøm();
      // Meldingene er skrevet her og i lesJiraFil, eller kommer fra fetch, og har ikke innhold fra filen.
      this.valg.logg("warn", "Fikk ikke hentet Jira-filen", { grunn: (e as Error).message, bruker_forrige: this.indeks !== null });
      return ETTER_FEIL_MS;
    } finally {
      this.forsøkt = true;
    }
  }

  async #hent(): Promise<void> {
    const adresse = this.valg.adresse ?? GOOGLE;
    const hode = adresse === GOOGLE ? { Authorization: `Bearer ${await this.#nøkkel()}` } : undefined;
    const bøtte = `${adresse}/storage/v1/b/${encodeURIComponent(this.valg.bøtte)}`;

    const eier = await this.#get(`${bøtte}?fields=projectNumber`, 30_000, hode);
    if (!eier.ok) throw new Error(`bøtta svarte ${eier.status}`);
    if (String(((await eier.json()) as { projectNumber?: unknown }).projectNumber) !== this.valg.prosjektnummer) {
      throw new Error("bøtta tilhører et annet prosjekt");
    }

    const om = await this.#get(`${bøtte}/o/${JIRA_OBJEKT}?fields=generation,size`, 30_000, hode);
    if (om.status === 404) {
      if (this.#forrige !== "ingen fil") this.valg.logg("info", "Det ligger ingen Jira-fil i bøtta");
      this.#forrige = "ingen fil";
      this.#tøm();
      return;
    }
    if (!om.ok) throw new Error(`filen svarte ${om.status}`);
    const { generation, size } = (await om.json()) as { generation?: unknown; size?: unknown };
    if (typeof generation !== "string" || !/^\d+$/.test(generation)) throw new Error("filen har ingen generasjon");
    if (generation === this.#generasjon) {
      if (this.#forrige === "feil") this.valg.logg("info", "Får lest bøtta igjen, og filen er den samme", { generasjon: generation });
      this.#forrige = "fil";
      return;
    }
    if (!(Number(size) <= MAKS_FIL_BYTE)) throw new Error("filen er for stor");

    const innhold = await this.#get(`${bøtte}/o/${JIRA_OBJEKT}?alt=media&generation=${generation}`, 120_000, hode);
    if (!innhold.ok) throw new Error(`innholdet svarte ${innhold.status}`);
    const indeks = lesIndeks(await innhold.text(), this.valg.logg);
    this.indeks = indeks;
    this.#generasjon = generation;
    this.#forrige = "fil";
    this.valg.logg("info", "Lastet Jira-filen", { saker: indeks.saker.length, siste_endring: indeks.sisteEndring, generasjon: generation });
  }

  #tøm(): void {
    this.indeks = null;
    this.#generasjon = null;
  }

  async #nøkkel(): Promise<string> {
    const r = await this.#get(NØKKEL_URL, 10_000, { "Metadata-Flavor": "Google" });
    if (!r.ok) throw new Error(`metadatatjenesten svarte ${r.status}`);
    const nøkkel = ((await r.json()) as { access_token?: unknown }).access_token;
    if (typeof nøkkel !== "string" || !nøkkel) throw new Error("metadatatjenesten ga ingen nøkkel");
    return nøkkel;
  }

  #get(url: string, ms: number, headers?: Record<string, string>): Promise<Response> {
    return (this.valg.fetch ?? fetch)(url, { headers, redirect: "error", signal: AbortSignal.timeout(ms) });
  }
}
