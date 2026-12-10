/**
 * How long pg-boss lets a job of each queue run before it expires it (`expireInSeconds`). An expired
 * job is failed by pg-boss while its handler may still be working, so the bound must lie past the
 * longest honest run: for a tool stage, the image pull plus every op its packs run, each at its own
 * timeout (`tools/packs.ts`), and a margin for registering the outputs.
 */

import { IMAGE_PULL_TIMEOUT_MS } from '../tools/docker-engine.ts';
import { TOOL_PACKS } from '../tools/packs.ts';
import type { ToolStageKind } from './tool-stage-availability.ts';

/** The default for a queue that runs no native tool (an import, a sweep, a webhook). */
export const DEFAULT_QUEUE_EXPIRY_SECONDS = 30 * 60;
/** A model-cache sweep converts every live model in turn. */
export const MODEL_CACHE_EXPIRY_SECONDS = 6 * 3600;
const MARGIN_SECONDS = 10 * 60;

/** The packs a stage may run; a job runs one of them (firmware: the target's, print: the slicer's). */
const STAGE_PACKS: Readonly<Record<ToolStageKind, readonly string[]>> = {
  'board-outputs': ['kicad'],
  'firmware-compile': Object.keys(TOOL_PACKS).filter((p) => p.startsWith('firmware-')),
  'enclosure-generate': ['enclosure'],
  'print-prepare': Object.keys(TOOL_PACKS).filter((p) => p.startsWith('slicer-')),
  'device-export': ['enclosure'],
};

/** One pack's worst case: its image pulled, then every op run to its timeout. */
function packSeconds(pack: string): number {
  const ops = Object.values(TOOL_PACKS[pack]?.ops ?? {});
  return Math.ceil((IMAGE_PULL_TIMEOUT_MS + ops.reduce((sum, op) => sum + op.timeoutMs, 0)) / 1000);
}

export function queueExpirySeconds(kind: string): number {
  if (kind === 'model-cache') return MODEL_CACHE_EXPIRY_SECONDS;
  const packs = STAGE_PACKS[kind as ToolStageKind];
  if (packs === undefined || packs.length === 0) return DEFAULT_QUEUE_EXPIRY_SECONDS;
  return Math.max(DEFAULT_QUEUE_EXPIRY_SECONDS, Math.max(...packs.map(packSeconds)) + MARGIN_SECONDS);
}
