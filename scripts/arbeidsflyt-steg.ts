/** `run: |`-kroppen til steget med navnet `steg`, uten innrykket. */
export function stegKropp(yml: string, steg: string): string | undefined {
  const linjer = yml.split("\n");
  const start = linjer.findIndex((l) => l.trim() === `- name: ${steg}`);
  if (start === -1) return undefined;
  const stegInnrykk = linjer[start]!.indexOf("-");
  for (let i = start + 1; i < linjer.length; i++) {
    const l = linjer[i]!;
    const innrykk = l.length - l.trimStart().length;
    if (l.trim() && innrykk <= stegInnrykk) return undefined;
    const m = /^(\s*)run: \|\s*$/.exec(l);
    if (!m) continue;
    const kropp: string[] = [];
    for (let j = i + 1; j < linjer.length; j++) {
      const k = linjer[j]!;
      if (k.trim() && k.length - k.trimStart().length <= m[1]!.length) break;
      kropp.push(k);
    }
    const minst = Math.min(...kropp.filter((k) => k.trim()).map((k) => k.length - k.trimStart().length));
    return kropp.map((k) => k.slice(minst)).join("\n");
  }
  return undefined;
}
