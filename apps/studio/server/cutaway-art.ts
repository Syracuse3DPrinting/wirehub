/**
 * The cable cutaway on its own, as a file to use anywhere (`docs/exports.md`):
 *
 *   GET /api/definitions/wires/:id/cutaway?format=svg|png|pdf&callouts=0&style=art|drawn&scale=…|dpi=…
 *       a wire stock's cutaway, as the drawing sheet draws it
 *   GET /api/designs/:id/cutaway?segment=…&rev=…&format=…&callouts=0&scale=…|dpi=…
 *       the cutaway a design's drawing prints: its trunk (or `segment`'s stock), from a saved revision's frozen
 *       definitions when `rev` is given, in the drawing's own style (Settings of the drawing: art or drawn)
 *
 * `svg` has its text turned into outlines, so it looks the same in any program with no font installed (the
 * hub's typeface and a jacket marking's own face included); `png` has a transparent background, `scale`
 * pixels per point (default 4: about 2100 px across) or `dpi`; `pdf` is one page the size of the picture,
 * printed at `dpi` (default 600). `callouts=0` leaves off the labelled leaders and crops to the picture
 * (supplied artwork is sent as it is). Read access, as the wire spec sheet.
 */

import { isDesignId } from '@wirehub/catalog';
import { cutawayFor, trunkSegment, type DrawingArt } from '@wirehub/docs';
import type { CableDesign, Db, WireDefinition } from '@wirehub/model';

import type { ApiResponse } from './api.ts';
import { brandingOf, file, load, type DocumentDeps } from './documents.ts';
import { withBranding } from './render/index.ts';
import { pagesToPdf } from './render/pdf.ts';
import { artToPng, svgOutlined, svgToPdfPage } from './render/raster.ts';

export const CUTAWAY_ROUTES = ['GET    /api/definitions/wires/:id/cutaway', 'GET    /api/designs/:id/cutaway'] as const;

export const CUTAWAY_FORMATS = ['svg', 'png', 'pdf'] as const;
export type CutawayFormat = (typeof CUTAWAY_FORMATS)[number];

const MIME: Readonly<Record<CutawayFormat, string>> = { svg: 'image/svg+xml', png: 'image/png', pdf: 'application/pdf' };

function fail(status: number, error: string, hint?: string): ApiResponse {
  return { status, body: { error, ...(hint === undefined ? {} : { hint }) } };
}

export interface CutawayRequest {
  format: CutawayFormat;
  callouts: boolean;
  /** `undefined`: the caller's default (a wire: supplied art first; a design: its drawing's style) */
  style?: 'art' | 'drawn';
  /** PNG pixels per point */
  scale: number;
  /** PDF dots per inch */
  dpi: number;
}

/** The query as a cutaway request, or the refusal. */
export function cutawayQuery(query: URLSearchParams, allowed: readonly string[]): CutawayRequest | ApiResponse {
  for (const key of query.keys()) {
    if (!allowed.includes(key)) return fail(400, `'${key}' is not an option here.`, `Options: ${allowed.join(', ')}.`);
  }
  const format = query.get('format') ?? 'svg';
  if (!(CUTAWAY_FORMATS as readonly string[]).includes(format)) return fail(400, `'${format}' is not a format for the cutaway.`, `Formats: ${CUTAWAY_FORMATS.join(', ')}.`);
  const calloutsText = query.get('callouts');
  if (calloutsText !== null && !['', '0', '1', 'true', 'false'].includes(calloutsText)) return fail(400, `callouts must be 1 or 0, not '${calloutsText}'.`);
  const style = query.get('style');
  if (style !== null && style !== '' && style !== 'art' && style !== 'drawn') return fail(400, `style must be art or drawn, not '${style}'.`, 'art: supplied artwork where the stock has some; drawn: drawn from its construction.');
  const scaleText = query.get('scale');
  const dpiText = query.get('dpi');
  if (scaleText !== null && scaleText !== '' && dpiText !== null && dpiText !== '') return fail(400, 'Give scale or dpi, not both.');
  const scale = scaleText === null || scaleText === '' ? undefined : Number(scaleText);
  if (scale !== undefined && !(Number.isFinite(scale) && scale >= 0.5 && scale <= 16)) return fail(400, `scale must be a number of pixels per point from 0.5 to 16, not '${scaleText}'.`);
  const dpi = dpiText === null || dpiText === '' ? undefined : Number(dpiText);
  if (dpi !== undefined && !(Number.isInteger(dpi) && dpi >= 36 && dpi <= 1200)) return fail(400, `dpi must be a whole number from 36 to 1200, not '${dpiText}'.`);
  return {
    format: format as CutawayFormat,
    callouts: !(calloutsText === '0' || calloutsText === 'false'),
    ...(style === 'art' || style === 'drawn' ? { style } : {}),
    scale: scale ?? (dpi === undefined ? 4 : dpi / 72),
    dpi: dpi ?? (scale === undefined ? 600 : Math.round(scale * 72)),
  };
}

/** A file name stem: the stock's part number (else its id), `-cutaway`, `-bare` without callouts. */
export function cutawayFileStem(wire: Pick<WireDefinition, 'id' | 'partNumber'>, callouts: boolean): string {
  const base = (wire.partNumber ?? wire.id).replace(/[^A-Za-z0-9._-]+/g, '_');
  return `${base}-cutaway${callouts ? '' : '-bare'}`;
}

/** One stock's cutaway as a file, with the hub's branding (its typeface, a marking's face, registered art) in force. */
export async function renderCutaway(wire: WireDefinition, request: CutawayRequest, branding: DrawingArt | undefined): Promise<{ mimeType: string; fileName: string; body: string | Uint8Array }> {
  const style = request.style ?? 'art';
  const art = withBranding(branding, () => cutawayFor(wire, style, { callouts: request.callouts }));
  // a drawn cutaway without callouts is cropped to the picture; supplied art keeps its own frame
  const box = !request.callouts && art.source === 'drawn' && art.picture !== undefined ? art.picture : { x: 0, y: 0, width: art.width, height: art.height };
  const raw = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.width} ${box.height}" width="${box.width}pt" height="${box.height}pt">${art.body}</svg>`;
  const fonts = { ...(branding?.font === undefined ? {} : { brand: branding.font }), ...(branding?.markingFonts === undefined ? {} : { markingFonts: branding.markingFonts }) };
  const stem = cutawayFileStem(wire, request.callouts);
  const out = (body: string | Uint8Array): { mimeType: string; fileName: string; body: string | Uint8Array } => ({ mimeType: MIME[request.format], fileName: `${stem}.${request.format}`, body });
  if (request.format === 'svg') {
    // the rasteriser's simplified SVG gives its size in pixels: put the points back so it opens at its printed size
    const outlined = (await svgOutlined(raw, fonts)).replace(/^<svg width="[\d.]+" height="[\d.]+"/, `<svg width="${box.width}pt" height="${box.height}pt"`);
    return out(outlined);
  }
  if (request.format === 'png') return out(await artToPng(raw, Math.max(1, Math.round(box.width * request.scale)), fonts));
  const page = await svgToPdfPage({ svg: raw, width: box.width, height: box.height, dpi: request.dpi, ...fonts });
  return out(pagesToPdf([page], `${wire.label} — cutaway`));
}

/** `GET /api/definitions/wires/:id/cutaway` */
async function wireCutaway(method: string, id: string, query: URLSearchParams, deps: DocumentDeps): Promise<ApiResponse> {
  if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
  const request = cutawayQuery(query, ['format', 'callouts', 'style', 'scale', 'dpi']);
  if ('status' in request) return request;
  const db = await deps.loadDb();
  const wire = db.wires.find((w) => w.id === id);
  if (wire === undefined) return fail(404, `There is no wire stock called '${id}'.`, 'Pick one from GET /api/definitions/wires.');
  return await respond(wire, request, await brandingOf(deps, db));
}

/** `GET /api/designs/:id/cutaway` */
async function designCutaway(method: string, id: string, query: URLSearchParams, deps: DocumentDeps): Promise<ApiResponse> {
  if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
  if (!isDesignId(id)) return fail(400, `${JSON.stringify(id)} cannot be used as a design id.`);
  const request = cutawayQuery(query, ['format', 'callouts', 'style', 'scale', 'dpi', 'segment', 'rev']);
  if ('status' in request) return request;
  const loaded = await load(deps, id, query.get('rev'));
  if ('status' in loaded) return loaded;
  const wire = stockOf(loaded.design, loaded.db, query.get('segment'));
  if (typeof wire === 'string') return fail(404, wire, `Segments: ${loaded.design.instances.segments.map((s) => s.id).join(', ') || 'none'}.`);
  const style = request.style ?? loaded.drawing.cutaway ?? 'art';
  return await respond(wire, { ...request, style }, await brandingOf(deps, loaded.db));
}

/** The stock a segment (or, without one, the drawing's trunk) is cut from, or why there is none. */
function stockOf(design: CableDesign, db: Db, segment: string | null): WireDefinition | string {
  const chosen = segment === null || segment === '' ? trunkSegment(design, db) : design.instances.segments.find((s) => s.id === segment);
  if (chosen === undefined) return segment === null || segment === '' ? 'The design has no cable segment.' : `The design has no segment '${segment}'.`;
  const wire = db.wires.find((w) => w.id === chosen.def);
  return wire ?? `Segment '${chosen.id}' is cut from '${chosen.def}', which is not a wire stock.`;
}

async function respond(wire: WireDefinition, request: CutawayRequest, branding: DrawingArt | undefined): Promise<ApiResponse> {
  try {
    return file(await renderCutaway(wire, request, branding), request.format !== 'png');
  } catch (error) {
    return fail(422, `The cutaway of ${wire.id} could not be rendered.`, error instanceof Error ? error.message : String(error));
  }
}

/** `undefined` when the path is not a cutaway route. */
export async function handleCutawayRequest(method: string, parts: string[], query: URLSearchParams, deps: DocumentDeps): Promise<ApiResponse | undefined> {
  const [, head, id, third, fourth, ...rest] = parts;
  if (head === 'definitions' && id === 'wires' && third !== undefined && fourth === 'cutaway' && rest.length === 0) return wireCutaway(method, third, query, deps);
  if (head === 'designs' && id !== undefined && third === 'cutaway' && fourth === undefined) return designCutaway(method, id, query, deps);
  return undefined;
}
