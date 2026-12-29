import { describe, expect, test } from "bun:test";
import { skannJson } from "../scripts/publiser-felles-wiki.ts";
import { erIdentnummer, harIdentnummer, kandidater, MASKE, maskerIdentnumre, utenKlokkeslett } from "./identnummer.ts";
import { lagNummer, lagNummer2032 } from "./identnummer-fixtur.ts";

const FNR = lagNummer("150385");

describe("erIdentnummer", () => {
  test.each([
    ["fødselsnummer", lagNummer("150385")],
    ["D-nummer", lagNummer("550385")],
    ["testperson i Dolly (måned + 40)", lagNummer("154385")],
    ["testperson i Tenor (måned + 80)", lagNummer("158385")],
    ["D-nummer for testperson", lagNummer("558385")],
    ["født 29. februar", lagNummer("290284")],
    ["kontrollsifre fra 2032", lagNummer2032("150385")],
  ])("%s godtas", (_, n) => {
    expect(erIdentnummer(n)).toBe(true);
  });

  test("et galt kontrollsiffer avvises, i begge posisjoner", () => {
    const siste = FNR.slice(0, 10) + String((Number(FNR[10]) + 1) % 10);
    expect(erIdentnummer(siste)).toBe(false);
    // Fire av elleve rester er gyldige for det første kontrollsifferet, og det andre avhenger av det.
    const gyldige = [...Array(100).keys()].filter((k) => erIdentnummer(FNR.slice(0, 9) + String(k).padStart(2, "0")));
    expect(gyldige.length).toBeGreaterThan(0);
    expect(gyldige.length).toBeLessThanOrEqual(4);
  });

  test("det første kontrollsifferet er gyldig med rest 0, 1, 2 og 3, og ingen andre", () => {
    const rester = new Set<number>();
    for (let k = 0; k < 100_000; k++) {
      const n = `150385${String(k).padStart(5, "0")}`;
      if (!erIdentnummer(n)) continue;
      rester.add([3, 7, 6, 1, 8, 9, 4, 5, 2, 1].reduce((sum, v, i) => sum + v * Number(n[i]), 0) % 11);
    }
    expect([...rester].sort()).toEqual([0, 1, 2, 3]);
  });

  test("datoer som ikke finnes, avvises for alle kontrollsifre", () => {
    for (const dato of ["000185", "320185", "310485", "300285", "151385", "150085", "155385", "159385", "720185", "154085", "158085"]) {
      const treff = [...Array(100_000).keys()].filter((k) => erIdentnummer(dato + String(k).padStart(5, "0")));
      expect([dato, treff.length]).toEqual([dato, 0]);
    }
  });

  test("bare elleve sifre godtas", () => {
    for (const n of ["", FNR.slice(1), `${FNR}0`, `${FNR.slice(0, 6)} ${FNR.slice(6)}`]) expect(erIdentnummer(n)).toBe(false);
  });
});

describe("maskerIdentnumre", () => {
  const [a, b] = [FNR.slice(0, 6), FNR.slice(6)];
  test.each([
    ["alene", FNR],
    ["med mellomrom", `${a} ${b}`],
    ["med hardt mellomrom", `${a}\u00a0${b}`],
    ["med bindestrek", `${a}-${b}`],
    ["med tankestrek og mellomrom", `${a} – ${b}`],
    ["med punktum", `${a}.${b}`],
    ["delt over to linjer", `${a}\r\n${b}`],
  ])("%s", (_, skrevet) => {
    expect(maskerIdentnumre(`før ${skrevet} etter`)).toEqual({ tekst: `før ${MASKE} etter`, antall: 1 });
    expect(maskerIdentnumre(`https://eksempel.no/person/${skrevet}/sak`)).toEqual({ tekst: `https://eksempel.no/person/${MASKE}/sak`, antall: 1 });
  });

  test("flere numre telles hver for seg", () => {
    expect(maskerIdentnumre(`${FNR}, ${lagNummer("550385")} og ${FNR}`)).toEqual({ tekst: `${MASKE}, ${MASKE} og ${MASKE}`, antall: 3 });
  });

  test.each([
    ["en del av et lengre tall", `1${FNR}`],
    ["et lengre tall", `${FNR}1`],
    ["for stor avstand, som bare harIdentnummer tar", `${a}    ${b}`],
    ["et ord mellom", `${a} og ${b}`],
    ["saksnøkkel, dato og beløp", "MELOSYS-1234 endret 2026-12-18, 123 456 kroner"],
  ])("lar stå: %s", (_, tekst) => {
    expect(maskerIdentnumre(tekst)).toEqual({ tekst, antall: 0 });
  });
});

describe("harIdentnummer", () => {
  const TYPER: [string, string][] = [
    ["fødselsnummer", lagNummer("150385")],
    ["fødselsnummer, tidlig dato", lagNummer("050312")],
    ["D-nummer", lagNummer("550385")],
    ["testperson i Dolly", lagNummer("154385")],
    ["testperson i Tenor", lagNummer("158385")],
    ["testperson i Tenor med D-nummer", lagNummer("558385")],
    ["kontrollsifre fra 2032", lagNummer2032("150385")],
  ];
  type Skriv = (d: string, m: string, å: string) => string;
  const DATO: [string, Skriv, "to sifre" | "fire sifre"][] = [
    ["DDMMÅÅ", (d, m, å) => d + m + å, "to sifre"],
    ["DD.MM.ÅÅ", (d, m, å) => `${d}.${m}.${å}`, "to sifre"],
    ["DD MM ÅÅ", (d, m, å) => `${d} ${m} ${å}`, "to sifre"],
    ["DD/MM-ÅÅ", (d, m, å) => `${d}/${m}-${å}`, "to sifre"],
    ["DDMMÅÅÅÅ", (d, m, å) => `${d}${m}19${å}`, "fire sifre"],
    ["DDMM20ÅÅ", (d, m, å) => `${d}${m}20${å}`, "fire sifre"],
    ["DD.MM.ÅÅÅÅ", (d, m, å) => `${d}.${m}.19${å}`, "fire sifre"],
    ["DD. MM. ÅÅÅÅ", (d, m, å) => `${d}. ${m}. 20${å}`, "fire sifre"],
    ["ÅÅÅÅMMDD", (d, m, å) => `19${å}${m}${d}`, "fire sifre"],
    ["ÅÅÅÅ-MM-DD", (d, m, å) => `20${å}-${m}-${d}`, "fire sifre"],
    ["ÅÅÅÅ/MM/DD", (d, m, å) => `19${å}/${m}/${d}`, "fire sifre"],
  ];
  const MELLOM: [string, string][] = [
    ["ingenting", ""],
    ["mellomrom", " "],
    ["ti mellomrom", " ".repeat(10)],
    ["linjeskift", "\r\n"],
    ["bindestrek", "-"],
    ["skråstrek", "/"],
    ["tabellceller", " | "],
    ["HTML-celler", '</td>\n<td class="kol12">'],
    ["halvfet", "**"],
    ["entitet", "&nbsp;"],
    ["usynlig tegn", "\u200b"],
    ["fargekode", "{color:#de350b}"],
    ["lenke", "](https://eksempel.no/2024/1) "],
    ["pnr", " pnr "],
    ["p.nr.", ", p.nr. "],
    ["(pnr: ", " (pnr: "],
    ["personnummer", " og personnummer: "],
    ["fnr", " fnr "],
    ["PNR med store bokstaver", " PNR "],
    ["fødselsnr", " fødselsnr. "],
    ["ident", " ident: "],
    ["klokkeslett", " 00:00:00 "],
    ["klokkeslett i ISO-dato", "T10:11:12.345Z "],
    ["klokkeslett uten sekunder", " 00:00;"],
    ["klokkeslett uten null foran", " 0:00:00;"],
    ["klokkeslett med tidssone", "T00:00:00+01:00 "],
    ["klokkeslett med tidssone uten kolon", "T00:00:00.000+0000 "],
  ];
  const ORD_MELLOM: [string, string][] = [["andre ord", " som er lagt til på "], ["tretti tegn", " ord".repeat(7) + ": "]];
  const PERSONNUMMER: [string, (p: string) => string][] = [
    ["fem", (p) => p],
    ["tre og to", (p) => `${p.slice(0, 3)} ${p.slice(3)}`],
    ["to og tre", (p) => `${p.slice(0, 2)}\n${p.slice(2)}`],
  ];
  const KODET: [string, (t: string) => string][] = [
    ["som det er", (t) => `Før ${t} etter`],
    ["rett bak en kodet å", (t) => `?q=${encodeURIComponent("på")}${t}`],
    ["%22", (t) => `?q=%22${t}%22`],
    ["%2522", (t) => `?q=%2522${t}%2522`],
    ["%252522", (t) => `?q=%252522${t}%252522`],
    ["jokertegn, %25", (t) => `?q=%25${t}%25`],
    ["\\u0022", (t) => `{\\u0022a\\u0022:\\u0022${t}\\u0022}`],
    ["\\x22", (t) => `\\x22${t}\\x22`],
    ["i en HTML-tag", (t) => `<a title="${t}">`],
    ["i en Jira-kode", (t) => `{panel:title=${t}}`],
    ["i adressen til en lenke", (t) => `[sak](https://eksempel.no/${t})`],
    ["rett bak et prosenttegn", (t) => `50 %${t}`],
    ["rett bak &#", (t) => `&#${t}`],
    ["med fotnotetegn", (t) => `${t}¹`],
    ["med null bak, som entitet", (t) => `${t}&#49;`],
    ["etter et klokkeslett og komma", (t) => `10:11:12,${t}`],
    ["etter et klokkeslett og punktum", (t) => `10:11:12.${t}`],
    ["mellom klokkeslett", (t) => `2026-01-02 10:11:12.345 ${t} 10:11:12`],
    ["brede sifre", (t) => t.replace(/\d/g, (s) => String.fromCodePoint(0xff10 + Number(s)))],
    ["%20 for mellomrom", (t) => encodeURIComponent(t)],
  ];
  const deler = (n: string) => [n.slice(0, 2), n.slice(2, 4), n.slice(4, 6), n.slice(6)] as const;
  /** Skrivemåtene som ikke ble funnet, uten nummeret. */
  function ikkeFunnet(rader: [string, string][]): string[] {
    return rader.filter(([, tekst]) => !harIdentnummer(tekst)).map(([navn]) => navn);
  }

  test.each(TYPER)("%s: hver dato med hvert mellomrom og hvert personnummer", (_, nummer) => {
    const [d, m, å, p] = deler(nummer);
    const rader = DATO.flatMap(([dn, dato, år]) =>
      [...MELLOM, ...(år === "to sifre" ? ORD_MELLOM : [])].flatMap(([mn, mellom]) =>
        // «Ingenting» foran et delt personnummer gir en gruppe på åtte sifre eller mer, som ikke er en skrivemåte.
        PERSONNUMMER.filter(([pn]) => mellom !== "" || pn === "fem").map(([pn, pnr]): [string, string] => [`${dn}, ${mn}, ${pn}`, `Født ${dato(d, m, å)}${mellom}${pnr(p)}.`]),
      ),
    );
    expect(rader.length).toBeGreaterThan(600);
    expect(ikkeFunnet(rader)).toEqual([]);
  });

  test.each(TYPER)("%s: hver koding rundt nummeret", (_, nummer) => {
    const [d, m, å, p] = deler(nummer);
    const rader = KODET.flatMap(([kn, kod]) =>
      [["i ett", d + m + å + p], ["med mellomrom", `${d}${m}${å} ${p}`], ["med pnr", `${d}${m}${å} pnr ${p}`]].map(([n, t]): [string, string] => [`${kn}, ${n}`, kod(t!)]),
    );
    expect(ikkeFunnet(rader)).toEqual([]);
  });

  test("hver dato rett bak et klokkeslett i kolonnen før", () => {
    for (const [, nummer] of TYPER) {
      const [d, m, å, p] = deler(nummer);
      const rader = DATO.flatMap(([dn, dato]) => [",", ".", ";"].flatMap((s) => [",", ";", " pnr "].map((t): [string, string] => [`${dn} etter ${s} før ${t}`, `2026-01-02 10:11:12${s}${dato(d, m, å)}${t}${p}`])));
      expect(ikkeFunnet(rader)).toEqual([]);
    }
  });

  // Testnumrene i Tenor og numre fra 2032 finnes bare når delingen følger dato og personnummer.
  test("et linjeskift hvor som helst i et fødselsnummer", () => {
    for (const nummer of TYPER.slice(0, 4).map(([, n]) => n)) {
      const [d, m, å, p] = deler(nummer);
      for (const t of [nummer, `${d}${m}${å} ${p}`, `${d}.${m}.${å} ${p}`]) {
        expect(ikkeFunnet(Array.from({ length: t.length - 1 }, (_, i): [string, string] => [`plass ${i + 1}`, `${t.slice(0, i + 1)}\n${t.slice(i + 1)}`]))).toEqual([]);
      }
    }
  });

  test("dag og måned uten null foran", () => {
    const n = lagNummer("050385");
    expect(ikkeFunnet([["med år", `5.3.1985 ${n.slice(6)}`], ["kort år", `5.3.85 ${n.slice(6)}`], ["år først", `1985-3-5 ${n.slice(6)}`], ["tallfelt", `{"fnr": ${n.slice(1)}}`]])).toEqual([]);
    const t = n.slice(1);
    expect(ikkeFunnet([["SQL", `VALUES (1,${t},'Ola')`], ["liste", `[${t},${t}]`], ["CSV", `1,${t},Ola`], ["foran et tall", `${t},7`], ["flyttall", `${t}.0`]])).toEqual([]);
  });

  test("et punkt i en liste rett foran en dato leses ikke som et klokkeslett", () => {
    for (const [, nummer] of TYPER) {
      const [d, m, å, p] = deler(nummer);
      expect(harIdentnummer(`1:${d}.${m}.19${å} ${p}`)).toBe(true);
    }
  });

  test("et klokkeslett som kan være en dato, skjuler ikke et fødselsnummer", () => {
    const n = lagNummer("150312");
    expect(harIdentnummer(`15:03:12 ${n.slice(6)}`)).toBe(true);
  });

  // Tallene under har gyldige kontrollsifre, og stanses av reglene for hva som kan stå mellom.
  const n = lagNummer("150385");
  const p = n.slice(6);
  test.each([
    ["en dato med hele året og et tall lenger ute i setningen", `15.03.1985 ble det ${p} rader`],
    ["en dato med hele året og et tall elleve tegn unna", `15.03.1985${" ".repeat(11)}${p}`],
    ["en kort dato og et tall 31 tegn unna", `15.03.85${"x".repeat(31)}${p}`],
    ["et tall mellom", `150385 7 ${p}`],
    ["et årstall som ikke er 1900 eller 2000", `15032185 ${p}`],
    ["dag langt fra måned", `15 ------ 03 85 ${p}`],
    ["måned langt fra år", `15 03 ------ 85 ${p}`],
    ["ord mellom dag, måned og år", `15 og 03 og 85 ${p}`],
    ["et tall med desimaler", `${lagNummer("050385").slice(1)}.5`],
    ["desimaler", `7.${lagNummer("050385").slice(1)}`],
    ["et lengre tall", `1${n}`],
    ["et maskert nummer", "150385***** og ***********"],
  ])("lar stå: %s", (_, tekst) => {
    expect(harIdentnummer(tekst)).toBe(false);
  });

  test("klokkeslett i en logg blir ikke til tall mellom dato og nummer i den generelle letingen", () => {
    const rader = Array.from({ length: 2000 }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 43_217_123).toISOString());
    const tekster = rader.map((t) => `${t} feil ${t.slice(0, 10)} ${t.slice(11, 23)}`);
    expect(tekster.flatMap((t) => [...utenKlokkeslett(t)].flatMap((u) => [...kandidater(u)]))).toEqual([]);
  });

  test.each<[string, (iso: string) => string]>([
    ["Z", (t) => t],
    ["+01:00", (t) => t.replace("Z", "+01:00")],
    ["+0100", (t) => t.replace("Z", "+0100")],
    ["mellomrom", (t) => t.replace("T", " ").replace("Z", "")],
    ["mellomrom og komma", (t) => t.replace("T", " ").replace(".", ",").replace("Z", "")],
    ["fire desimaler", (t) => t.replace("Z", `${t.slice(18, 19)}Z`)],
    ["fem desimaler", (t) => t.replace("Z", `${t.slice(17, 19)}Z`)],
    ["mikrosekunder", (t) => t.replace("Z", `${t.slice(14, 16)}${t.slice(18, 19)}Z`)],
    ["mikrosekunder og +01:00", (t) => t.replace("Z", `${t.slice(14, 16)}${t.slice(18, 19)}+01:00`)],
    ["åtte desimaler og +0100", (t) => t.replace("Z", `${t.slice(14, 16)}${t.slice(17, 19)}${t.slice(20, 21)}+0100`)],
  ])("et tidsstempel i en logg er ikke et nummer: %s", (_, skriv) => {
    const rader = Array.from({ length: 3000 }, (_, i) => `${skriv(new Date(Date.UTC(2020, 0, 1) + i * 71_234_561).toISOString())} INFO oppdiktet`);
    expect(rader.filter(harIdentnummer)).toEqual([]);
    expect(harIdentnummer(rader.join("\n"))).toBe(false);
    const bak = [" - app - INFO", '"', ")", ",", ".", " |", "]", ": ", '","nivå":1', ""];
    expect(rader.flatMap((r) => bak.map((b) => r.replace(" INFO oppdiktet", b))).filter(harIdentnummer)).toEqual([]);
  });

  test("et nummer rett bak et tidsstempel, eller som begynner i det, finnes", () => {
    const n = lagNummer("150385");
    const del = (...lengder: number[]) => (skille: string) => { let i = 0; return [...lengder.map((l) => n.slice(i, (i += l))), n.slice(i)].join(skille); };
    // Et tidsstempel som selv ligner et nummer, behandles for seg. Dag og time prøves til det finnes ett som ender på `slutt`, fra sekundene.
    const ligner = (slutt: string, fra = 0) => {
      for (let i = fra; i < fra + 5000; i++) {
        const t = new Date(Date.UTC(2020, 0, 1) + i * 71_234_561).toISOString().replace("T", " ").slice(0, 17) + slutt;
        if (skannJson(t).some((f) => !f.ident)) return t;
      }
      throw new Error("fant ikke noe tidsstempel");
    };
    const foran = [
      "2026-01-02 10:11:12,", "2026-01-02 10:11:12.345 ", "2026-01-02T10:11:12.345+01:00 ", "2026-01-02T10:11:12Z ", "2026-01-02 10:11:12-", "2026-01-02 10:11:12+", "2026-01-02 10:11:12.345-",
      `${ligner("12.345")} `, `${ligner("12.345")}-`, `${ligner("12.345+0100")} `, "2026-01-02T10:11:12.345678901Z ",
    ];
    const skiller = [" ", "-", ".", " | ", "&nbsp;", "</td><td>", " | <b>", "-<b>", " |&nbsp;", " ".repeat(12), `\n${" ".repeat(10)}`];
    const rader = foran.flatMap((f) => [del(), del(6), del(3), del(3, 3), del(4), del(4, 2)].flatMap((d, i) => skiller.map((s): [string, string] => [`${f} ${i} ${JSON.stringify(s)}`, f + d(s)])));
    rader.push(
      ["fra minuttene", `2026-01-02 10:${n.slice(0, 2)}:${n.slice(2, 4)} | ${n.slice(4)}`],
      ["fra brøken og over i det som ligner en tidssone", `${ligner(`12.${n.slice(0, 3)}-${n.slice(3, 7)}`)}-${n.slice(7)}`],
    );
    rader.push(["fra sekundene", `${ligner(`${n.slice(0, 2)}.${n.slice(2, 5)}`)} | ${n.slice(5)}`]);
    // Et nummer som slutter i året, måneden eller dagen til tidsstempelet, og som skanneren finner når datoen står alene.
    for (const sifre of [4, 6, 8]) {
      let funnet: string | undefined;
      for (let fra = 0; !funnet && fra < 5000; fra += 50) {
        const t = ligner("12.345", fra);
        const slutt = t.slice(0, 10).replaceAll("-", "").slice(0, sifre);
        const plass = 11 - sifre;
        // 487 sprer prøvene over dagene når det er for mange til å prøve alle.
        const start = Array.from({ length: Math.min(10 ** plass, 20_000) }, (_, i) => String(i * (sifre === 4 ? 487 : 1)).padStart(plass, "0"))
          .find((a) => erIdentnummer(a + slutt) && skannJson(`${a} | ${t.slice(0, 10)}`).some((f) => !f.ident));
        if (start) funnet = `${start} | ${t}`;
      }
      rader.push([`foran og inn i datoen, ${sifre} sifre`, funnet!]);
    }
    expect(ikkeFunnet(rader)).toEqual([]);
  });

  // Listen «Not found» i docs/jira-sok.md sier det samme.
  test("grensene som er beskrevet", () => {
    const n = lagNummer("050385");
    const kodet = [`%${[...n].map((c) => c.charCodeAt(0).toString(16)).join("%")}`];
    while (kodet.length < 5) kodet.push(kodet.at(-1)!.replaceAll("%", "%25"));
    expect(kodet.map(harIdentnummer)).toEqual([true, true, true, false, false]);
    const tusen = (t: string) => t.replace(/\B(?=(\d{3})+$)/g, ",");
    expect([n, n.slice(1)].map((t) => harIdentnummer(tusen(t)))).toEqual([true, false]);
    expect([lagNummer("158385"), lagNummer2032("150385")].map((t) => harIdentnummer(tusen(t)))).toEqual([false, false]);
  });

  test("lang tekst tar kort tid", () => {
    const start = performance.now();
    for (const bit of ["15.03.85 ", "1234567890 ", "%25", "{", "<", "\n", "&#", "12:", "p"]) harIdentnummer(bit.repeat(100_000 / bit.length));
    expect(performance.now() - start).toBeLessThan(4000);
  });
});
