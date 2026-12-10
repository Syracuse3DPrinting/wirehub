/**
 * Outbound event webhooks: the events, and the versioned JSON payload one carries.
 *
 * Integrations (an ERP, a PLM, a chat bot) subscribe to events instead of being code
 * modules: the payload names what happened with ids, links, the actor and a diff summary,
 * and the receiver fetches whatever it needs through the API with a token
 * (`docs/webhooks.md`). The payload schema is versioned (`schema`): a new field is added
 * to `wirehub.event/1`; a change that could break a receiver becomes `wirehub.event/2`.
 */

import { baseExport } from '@wirehub/docs';

import type { StudioUser } from '../me.ts';
import type { BoardItemRef } from '../search.ts';

/** The exports a design event links to (`fetch.exports`); an id this build does not offer is left out. */
const FETCH_EXPORTS = ['bom.csv', 'wire-list.csv', 'cut-list.csv', 'production.xlsx', 'continuity.json', 'mass.json', 'processes.json'];

export const PAYLOAD_SCHEMA = 'wirehub.event/1';

export const WEBHOOK_EVENTS = [
  { type: 'design.saved', label: 'Cable saved', description: 'A cable design was created, saved, duplicated or renamed (the working copy).' },
  { type: 'design.deleted', label: 'Cable deleted', description: 'A cable design was deleted.' },
  { type: 'version.saved', label: 'Version saved', description: 'A revision of a cable was saved and locked.' },
  { type: 'version.submitted', label: 'Version submitted', description: 'A saved version was submitted for release approval.' },
  { type: 'version.approved', label: 'Version approved', description: 'A submitted version was approved.' },
  { type: 'version.rejected', label: 'Version rejected', description: 'A submitted version was rejected.' },
  { type: 'version.released', label: 'Version released', description: 'A saved version was released: by Release (approvals off) or by approving it (approvals on).' },
  { type: 'product.changed', label: 'Product changed', description: 'A product family was created, changed, merged, split or removed.' },
  { type: 'part-number.assigned', label: 'Part number assigned', description: 'A part number was set or changed on a cable, a drawing or a library part.' },
  { type: 'pack.installed', label: 'Pack installed', description: 'A catalog pack was installed, updated, disabled or released to the hub.' },
  { type: 'job.finished', label: 'Job finished', description: 'A background job (an import, a model build, a backup watch …) finished or failed.' },
  { type: 'inventory.changed', label: 'Inventory changed', description: 'Stock was received, moved, adjusted, reserved, consumed, returned or released, a lot\'s details were edited, units or a print batch were recorded, or a location changed.' },
  { type: 'note.changed', label: 'Note changed', description: 'A note or decision was created, saved or deleted.' },
  { type: 'project.changed', label: 'Project changed', description: 'A project was created, saved or deleted.' },
  { type: 'change.submitted', label: 'Change submitted', description: 'A change order was submitted for review.' },
  { type: 'change.approved', label: 'Change approved', description: 'A change order was approved by its reviewers.' },
  { type: 'change.rejected', label: 'Change rejected', description: 'A change order was rejected.' },
  { type: 'change.released', label: 'Change released', description: 'A change order was released: every revision it names, together.' },
  { type: 'deviation.approved', label: 'Deviation approved', description: 'A deviation from an item revision was approved.' },
  { type: 'item.released', label: 'Item released', description: 'An item of any type (a design, a library record, a custom item, an assembly) moved to the Released lifecycle state.' },
  { type: 'item.superseded', label: 'Item superseded', description: 'An item of any type was marked Superseded (summary.supersededBy names its successor when one is set).' },
  { type: 'item.obsolete', label: 'Item obsolete', description: 'An item of any type was marked Obsolete.' },
  { type: 'structure.changed', label: 'Structure changed on release', description: 'A released revision\'s structure (its BOM lines) differs from the previously released revision\'s, or it is the first release of an item with a structure.' },
  { type: 'catalog.changed', label: 'Catalog changed', description: 'Any committed change to the catalog: the records it touched.' },
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number]['type'];
export const WEBHOOK_EVENT_TYPES: readonly WebhookEventType[] = WEBHOOK_EVENTS.map((e) => e.type);

/** A subscription listing `*` receives every event. */
export const ALL_EVENTS = '*';

export interface EventSubject {
  /** `design`, `connectors` … (a library kind), `pack`, `job`, `note`, `project`, `catalog` */
  kind: string;
  id: string;
  label?: string;
  rev?: number;
  /** an item's type (`cable`, `connector`, `assembly`, a custom type): with `id`, the item in `/api/v1/items/:type/:id` */
  type?: string;
  /** an item's part number when it has one */
  partNumber?: string;
  /** the label of `rev` (`Rev 3`, `Rev 4-PT1`, `1.2.0`) when the event names a labelled revision */
  revLabel?: string;
  /** the item's stable entity uuid (Postgres): unchanged when the item is renamed, unlike `id` */
  uuid?: string;
  /** the saved revision's uuid, when the event names a revision the storage keeps one for */
  revUuid?: string;
  /** a board or revised mechanical record regrouped into an item: its item, revision label and released state */
  boardItem?: BoardItemRef;
}

/** What a handler knows when something happens; the emitter adds who, when, the links. */
export interface DomainEvent {
  type: WebhookEventType;
  subject: EventSubject;
  /** a diff summary: lines, counts, records touched — small, never the full data */
  summary?: Record<string, unknown>;
}

export interface EventContext {
  id: string;
  /** ISO time */
  at: string;
  user?: StudioUser;
  /** the address people open (`WIREHUB_PUBLIC_URL`); absent: links are paths */
  baseUrl?: string;
  env?: string;
  version?: string;
}

export interface WebhookPayload {
  schema: typeof PAYLOAD_SCHEMA;
  id: string;
  type: WebhookEventType | 'webhook.test';
  occurredAt: string;
  hub: { url?: string; env?: string; version?: string };
  actor: { name: string; email?: string; via: 'session' | 'token' | 'local' | 'system' };
  subject: EventSubject;
  summary: Record<string, unknown>;
  links: { ui?: string; api?: string };
  /** where the receiver gets the full data: GET these with `Authorization: Bearer <API token>` */
  fetch: Record<string, unknown>;
}

const enc = encodeURIComponent;

function fetchLinksOf(subject: EventSubject, type: string, summary?: Record<string, unknown>): { ui?: string; api?: string; fetch: Record<string, unknown> } {
  switch (subject.kind) {
    case 'design': {
      const base = `/api/designs/${enc(subject.id)}`;
      const rev = subject.rev === undefined ? '' : `?rev=${subject.rev}`;
      const exports = Object.fromEntries(FETCH_EXPORTS.filter((f) => baseExport(f) !== undefined).map((f) => [f, `${base}/exports/${f}${rev}`]));
      return {
        ui: `/cables/${enc(subject.id)}`,
        api: base,
        fetch: {
          design: base,
          versions: `${base}/versions`,
          ...(subject.rev === undefined ? {} : { version: `${base}/versions/${subject.rev}` }),
          exports,
          ...(type.startsWith('version.') ? { released: `${base}/exports/bom.csv?rev=released` } : {}),
          // the revision's released document manifest: every document's URL and SHA-256 (docs/document-manifest.md)
          ...(type.startsWith('version.') && subject.rev !== undefined ? { documents: `${base}/versions/${subject.rev}/documents` } : {}),
          ...itemLinks(subject, type, summary),
        },
      };
    }
    case 'pack':
      return { ui: '/library', api: '/api/packs', fetch: { packs: '/api/packs' } };
    case 'product':
      return { ui: `/products/${enc(subject.id)}`, api: `/api/products/${enc(subject.id)}`, fetch: { product: `/api/products/${enc(subject.id)}`, lineup: '/api/lineup', 'lineup.csv': '/api/lineup.csv' } };
    case 'job':
      return { ui: '/jobs', api: `/api/jobs/${enc(subject.id)}`, fetch: { job: `/api/jobs/${enc(subject.id)}` } };
    case 'lot':
      return { ui: '/inventory', api: `/api/inventory/lots/${enc(subject.id)}`, fetch: { lot: `/api/inventory/lots/${enc(subject.id)}`, inventory: '/api/inventory' } };
    case 'reservation':
      return { ui: '/inventory', api: `/api/inventory/reservations/${enc(subject.id)}`, fetch: { reservation: `/api/inventory/reservations/${enc(subject.id)}` } };
    case 'location':
      return { ui: '/inventory', api: '/api/inventory', fetch: { inventory: '/api/inventory' } };
    case 'batch':
      return { ui: '/inventory', api: '/api/inventory/batches', fetch: { batches: '/api/inventory/batches' } };
    case 'note':
      return { api: `/api/knowledge/notes/${enc(subject.id)}`, fetch: { note: `/api/knowledge/notes/${enc(subject.id)}`, knowledge: '/api/knowledge' } };
    case 'project':
      return { ui: `/projects/${enc(subject.id)}`, api: `/api/knowledge/projects/${enc(subject.id)}`, fetch: { project: `/api/knowledge/projects/${enc(subject.id)}` } };
    case 'change':
      return { ui: `/changes/${enc(subject.id)}`, api: `/api/changes/${enc(subject.id)}`, fetch: { change: `/api/changes/${enc(subject.id)}`, impact: `/api/changes/${enc(subject.id)}/impact` } };
    case 'catalog':
      return { ui: '/history', api: '/api/history', fetch: { history: '/api/history', db: '/api/db', export: '/api/export' } };
    default:
      // a library kind (connectors, wires, components …)
      return {
        ui: `/library/${enc(subject.kind)}/${enc(subject.id)}`,
        api: `/api/definitions/${enc(subject.kind)}/${enc(subject.id)}`,
        fetch: {
          record: `/api/definitions/${enc(subject.kind)}/${enc(subject.id)}`,
          ...(subject.kind === 'vocab' ? {} : { revisions: `/api/revisions/${enc(subject.kind)}/${enc(subject.id)}` }),
          ...(subject.rev === undefined || subject.kind === 'vocab' ? {} : { revision: `/api/revisions/${enc(subject.kind)}/${enc(subject.id)}/${subject.rev}` }),
          ...itemLinks(subject, type, summary),
        },
      };
  }
}

/** An item's own links, when the subject names its type: the item, and its structure (at the event's revision) with a compare. */
function itemLinks(subject: EventSubject, type: string, summary: Record<string, unknown> | undefined): Record<string, unknown> {
  if (subject.type === undefined) return {};
  const at = `${enc(subject.type)}/${enc(subject.id)}`;
  const rev = subject.rev === undefined ? '' : `?rev=${subject.rev}`;
  // structure.changed: the comparison with the previously released revision
  const before = summary?.['previousRev'];
  const compare = type === 'structure.changed' && typeof before === 'number' && subject.rev !== undefined ? { compare: `/api/structure/${at}/compare?a=${before}&b=${subject.rev}` } : {};
  return { item: `/api/items/${at}`, structure: `/api/structure/${at}${rev}`, 'structure.csv': `/api/structure/${at}${rev === '' ? '?' : `${rev}&`}format=csv`, ...compare, whereUsed: `/api/structure/${at}/where-used` };
}

function absolute(baseUrl: string | undefined, value: string): string {
  return baseUrl === undefined ? value : `${baseUrl.replace(/\/+$/, '')}${value}`;
}

/** A fetch link under the stable prefix: `/api/x` → `/api/v1/x` (`docs/integration.md`). */
const stablePath = (value: string): string => (value.startsWith('/api/') ? `/api/v1/${value.slice('/api/'.length)}` : value);

function mapFetch(value: unknown, baseUrl: string | undefined): unknown {
  if (typeof value === 'string') return absolute(baseUrl, stablePath(value));
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapFetch(v, baseUrl)]));
  return value;
}

export function actorOf(user: StudioUser | undefined): WebhookPayload['actor'] {
  if (user === undefined) return { name: 'WireHub', via: 'system' };
  return { name: user.name, ...(user.email === undefined ? {} : { email: user.email }), via: user.apiTokenId !== undefined ? 'token' : user.source === 'session' ? 'session' : 'local' };
}

export function eventPayload(event: Omit<DomainEvent, 'type'> & { type: WebhookPayload['type'] }, ctx: EventContext): WebhookPayload {
  const links = fetchLinksOf(event.subject, event.type, event.summary);
  return {
    schema: PAYLOAD_SCHEMA,
    id: ctx.id,
    type: event.type,
    occurredAt: ctx.at,
    hub: { ...(ctx.baseUrl === undefined ? {} : { url: ctx.baseUrl }), ...(ctx.env === undefined ? {} : { env: ctx.env }), ...(ctx.version === undefined ? {} : { version: ctx.version }) },
    actor: actorOf(ctx.user),
    subject: event.subject,
    summary: event.summary ?? {},
    links: { ...(links.ui === undefined ? {} : { ui: absolute(ctx.baseUrl, links.ui) }), ...(links.api === undefined ? {} : { api: absolute(ctx.baseUrl, links.api) }) },
    fetch: { auth: 'GET these with the header "Authorization: Bearer <API token>" (Settings, API tokens)', ...(mapFetch(links.fetch, ctx.baseUrl) as Record<string, unknown>) },
  };
}
