/**
 * What the board import reads at most, in one place. An upload is untrusted:
 * these stop a small file from expanding into gigabytes (a zip bomb) or
 * millions of shapes (a Gerber whose macros or step-and-repeat multiply).
 * Each is well above what a real board needs; the numbers say why.
 */

/** Files in a fabrication zip. A Gerber set is 10–40 files; a panel with every format, a few hundred. */
export const MAX_ZIP_ENTRIES = 512;

/** One file once unpacked. The heaviest real Gerber (a large poured copper layer) is tens of MB. */
export const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;

/** The whole archive once unpacked. A large multilayer set is 20–60 MB. */
export const MAX_ZIP_TOTAL_BYTES = 128 * 1024 * 1024;

/**
 * Vertices of a regular-polygon aperture (`P`) or macro primitive 5. The Gerber
 * spec allows 3–12; a little room for writers that ignore it.
 */
export const MAX_POLYGON_VERTICES = 360;

/** Vertices of one macro outline (primitive 4). Older spec revisions cap it at 5000. */
export const MAX_OUTLINE_VERTICES = 10_000;

/** Copies one step-and-repeat block may make. A dense panel is a few hundred. */
export const MAX_STEP_REPEAT_COPIES = 100_000;

/**
 * Shapes one layer may plot (elements plus stroke polylines), after macros and
 * step-and-repeat are expanded. A dense 6-layer copper layer is a few hundred thousand.
 */
export const MAX_LAYER_SHAPES = 2_000_000;

/** The sentence an over-limit upload is refused with. */
export class ImportLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportLimitError';
  }
}
