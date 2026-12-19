/**
 * Fyller inn en mal slik nais/deploy gjør før den tolker fila som YAML
 * (Handlebars, `templatedFile` i nais/deploy): `{{ nøkkel }}` blir verdien, og
 * `\{{ … }}` blir `{{ … }}` uten omvendt skråstrek. Alt annet mellom klammer
 * er en feil her; nais/deploy gjør en ukjent nøkkel om til tom tekst.
 */
export function fyllMal(mal: string, vars: Record<string, string>): string {
  return mal.replace(/(\\?)\{\{\s*(.*?)\s*\}\}/g, (hele, rømt: string, nøkkel: string) => {
    if (rømt) return hele.slice(1);
    const verdi = /^\w+$/.test(nøkkel) ? vars[nøkkel] : undefined;
    if (verdi === undefined) throw new Error(`ukjent i malen: ${hele}`);
    return verdi;
  });
}
