/**
 * Planning prices for the live documents and views (`docs/inventory.md` § Cost): the hub's dated
 * offers handed to the one resolution order (`planningPrice` in `@wirehub/model`, through the BOM
 * roll-up's `CostPricing`). The BOM and build sheet of the working copy, the product lineup and
 * the build view's planning cost all read this; a saved revision's documents never do. Pure but
 * for `livePricing`'s read, so the browser's Documents tab builds the same pricing from the same offers.
 */

import type { CostPricing } from '@wirehub/docs';
import type { PlanningOffer } from '@wirehub/model';

import { UNITS, itemKey, type ItemKind } from '../inventory/types.ts';
import type { Offer, OfferStore } from './offers.ts';

/** The library kind a BOM line's part is read from (as the roll-up's own `costOf`). */
export function itemKindOfCategory(category: string): ItemKind {
  return category === 'wire' ? 'wires' : category === 'connector' ? 'connectors' : category === 'component' ? 'components' : category === 'pcba' ? 'pcbas' : 'mechanicals';
}

/** One offer in a line's priced unit: a piece (`each`, count offers) or a metre (`m`, length offers); others do not apply. */
export function planningOfferOf(offer: Offer, unit: 'each' | 'm' | 'base'): PlanningOffer | undefined {
  const u = UNITS[offer.unit];
  if (offer.price === undefined || u === undefined) return undefined;
  const price = offer.price / u.factor;
  const dim = u.dim;
  if ((unit === 'each' && dim !== 'count') || (unit === 'm' && dim !== 'length')) return undefined;
  const scale = unit === 'm' ? 1000 : 1;
  const pack = offer.pack === undefined ? undefined : offer.pack * u.factor;
  return {
    supplier: offer.supplier,
    offeredOn: offer.offeredOn,
    createdAt: offer.createdAt,
    unitPrice: price * scale,
    ...(offer.currency === undefined ? {} : { currency: offer.currency }),
    ...(pack === undefined ? {} : { pack: pack / scale }),
  };
}

/** Pricing over a list of offers, counted from `today` (`YYYY-MM-DD`). */
export function pricingFromOffers(list: readonly Offer[], today: string): CostPricing {
  const byItem = new Map<string, Offer[]>();
  for (const o of list) {
    const key = itemKey(o.item);
    byItem.set(key, [...(byItem.get(key) ?? []), o]);
  }
  return {
    today,
    offers: (category, ref, unit) => (byItem.get(itemKey({ kind: itemKindOfCategory(category), id: ref })) ?? []).flatMap((o) => planningOfferOf(o, unit) ?? []),
  };
}

/** The pricing a live roll-up uses: every offer on file (none when the hub keeps no offers or the read fails). */
export async function livePricing(offers: OfferStore | undefined, today: string): Promise<CostPricing> {
  let list: Offer[] = [];
  try {
    list = (await offers?.list()) ?? [];
  } catch {
    list = [];
  }
  return pricingFromOffers(list, today);
}
