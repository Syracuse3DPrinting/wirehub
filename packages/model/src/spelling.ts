/**
 * "Mold", not "mould": the documents' own words, and the old spelling a released revision keeps.
 *
 * Documents spell it mold since 2026-11. A revision released before (its release carries no
 * `spelling: 'mold'`, `item-revisions.ts`) keeps its documents byte for byte, so while its sheets
 * are drawn (`withMouldSpelling(true, …)`) the renderers' own fixed text reads "mould" again.
 * Only the literal parts of a `spell` template change; the values in it (names, ids, notes: data)
 * are printed as they are. The switch is shared and synchronous, like the drawing-art registry:
 * set it around a synchronous render only.
 */

let legacy = 0;

/** Run a synchronous render with the old spelling on (`on`), and only then. */
export function withMouldSpelling<T>(on: boolean, render: () => T): T {
  if (!on) return render();
  legacy += 1;
  try {
    return render();
  } finally {
    legacy -= 1;
  }
}

/** Whether a render under `withMouldSpelling(true, …)` is running. */
export function mouldSpelling(): boolean {
  return legacy > 0;
}

const old = (text: string): string => text.replace(/mold/g, 'mould').replace(/Mold/g, 'Mould').replace(/MOLD/g, 'MOULD');

/**
 * A renderer's own text that says mold: as it is, or spelled "mould" under `withMouldSpelling(true, …)`.
 * As a tag (spell`terminated in the mold on ${where}`) only the literal parts change.
 */
export function spell(strings: TemplateStringsArray | string, ...values: readonly unknown[]): string {
  if (typeof strings === 'string') return legacy > 0 ? old(strings) : strings;
  let out = '';
  strings.forEach((part, i) => {
    out += legacy > 0 ? old(part) : part;
    if (i < values.length) out += String(values[i]);
  });
  return out;
}
