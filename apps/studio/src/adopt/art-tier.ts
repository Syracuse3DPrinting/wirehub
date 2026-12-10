/**
 * What a board's art is drawn from, and whether adopting a newer revision would show a poorer
 * picture of it. A board imported from its `.kicad_pcb` gets a `kicad` preview (outline and copper
 * pads only); Gerber art (mask, silk, traces, logo) comes later from a fab run. Adopting a revision
 * whose art is still the preview swaps a finished-looking board for a bare one in every view and on
 * the 3D model, so the adopt rows say so and name the fix.
 */

/** Richer art ranks higher; an unknown kind ranks with drawn art, no art at all ranks lowest. */
const RANK: Record<string, number> = { gerber: 3, photo: 3, kicad: 1 };

export function artRank(sourceKind: string | undefined): number {
  if (sourceKind === undefined) return 0;
  return RANK[sourceKind] ?? 2;
}

const describe = (sourceKind: string | undefined): string => {
  if (sourceKind === undefined) return 'no board art';
  if (sourceKind === 'gerber') return 'Gerber art';
  if (sourceKind === 'kicad') return 'a KiCad preview (outline and pads only)';
  return `${sourceKind} art`;
};

/**
 * A warning when `to`'s board art is poorer than `from`'s, with what to do about it; `undefined`
 * when it is as good or better (or either side is still loading: pass `null` for that).
 */
export function artDowngrade(from: { name: string; art: string | undefined | null }, to: { name: string; art: string | undefined | null }): string | undefined {
  if (from.art === null || to.art === null) return undefined;
  if (artRank(to.art) >= artRank(from.art)) return undefined;
  const fix = to.art === 'kicad' || to.art === undefined ? ` In ${to.name}'s Native outputs, run fab and choose “Use generated Gerbers as art”.` : '';
  return `${to.name} has ${describe(to.art)}; ${from.name} has ${describe(from.art)}.${fix}`;
}
