/**
 * A wire stock's fit facts (`@wirehub/model` stock-facts.ts): the smallest bend radius, static and
 * flexing, rated by the maker or a default; and the twist pitch of the lay-up with its hand. Both
 * optional: blank = not known. A part made for the stock (a mold, a shell) reads them through the
 * fit context.
 */

import { BEND_RADIUS_BASES, LAY_HANDS, type BendRadiusBasis, type LayHand, type WireBendRadius, type WireLayPitch } from '@wirehub/model';
import { useState, type JSX } from 'react';

import { Choice, Field, MmField } from './fields.tsx';

const shown = (n: number | undefined): string => (n === undefined ? '' : String(n));
const read = (text: string): number | undefined => {
  const n = Number(text.trim());
  return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : undefined;
};

export function BendRadiusFields(props: { value: WireBendRadius | undefined; onChange: (value: WireBendRadius | undefined) => void }): JSX.Element {
  const [statik, setStatic] = useState(shown(props.value?.staticMm));
  const [dynamic, setDynamic] = useState(shown(props.value?.dynamicMm));
  const [basis, setBasis] = useState<BendRadiusBasis>(props.value?.basis ?? 'rated');
  const [src, setSrc] = useState(props.value?.src ?? '');
  const commit = (next: { s?: string; d?: string; b?: BendRadiusBasis; src?: string }): void => {
    const s = read(next.s ?? statik);
    const d = read(next.d ?? dynamic);
    const cite = (next.src ?? src).trim();
    if ((next.s ?? statik).trim() === '' && (next.d ?? dynamic).trim() === '') return props.onChange(undefined);
    if (s === undefined || d === undefined) return;
    props.onChange({ staticMm: s, dynamicMm: d, basis: next.b ?? basis, src: cite });
  };
  const incomplete = (statik.trim() === '') !== (dynamic.trim() === '');
  return (
    <div className="cs-form-grid" data-testid="bend-radius-fields">
      <MmField label="Bend radius, static" say="The smallest radius the cable may be installed at and left. Blank = not known." value={statik} onChange={(v) => { setStatic(v); commit({ s: v }); }} placeholder="unknown" {...(incomplete ? { problem: 'Give both radii, or neither.' } : {})} />
      <MmField label="Bend radius, flexing" say="The smallest radius it may be flexed at in use; at least the static one." value={dynamic} onChange={(v) => { setDynamic(v); commit({ d: v }); }} placeholder="unknown" />
      <Choice label="Basis" say="Rated: the cable maker's figure. Default: a multiple of Ø, not the maker's." value={basis} onChange={(v) => { setBasis(v as BendRadiusBasis); commit({ b: v as BendRadiusBasis }); }} choices={BEND_RADIUS_BASES.map((b) => ({ value: b, label: b }))} />
      <Field label="Bend radius source" say="The datasheet line, or the rule a default came from." value={src} onChange={(v) => { setSrc(v); commit({ src: v }); }} placeholder="datasheet · 6 × Ø default" {...(props.value !== undefined && src.trim() === '' ? { problem: 'Say where the radius comes from.' } : {})} />
    </div>
  );
}

export function LayPitchFields(props: { value: WireLayPitch | undefined; onChange: (value: WireLayPitch | undefined) => void }): JSX.Element {
  const [length, setLength] = useState(shown(props.value?.lengthMm));
  const [hand, setHand] = useState<LayHand>(props.value?.hand ?? 'right');
  const [src, setSrc] = useState(props.value?.src ?? '');
  const commit = (next: { l?: string; h?: LayHand; src?: string }): void => {
    const text = next.l ?? length;
    if (text.trim() === '') return props.onChange(undefined);
    const l = read(text);
    if (l === undefined) return;
    props.onChange({ lengthMm: l, hand: next.h ?? hand, src: (next.src ?? src).trim() });
  };
  return (
    <div className="cs-form-grid" data-testid="lay-pitch-fields">
      <MmField label="Lay length" say="How far along the cable a core takes to go once round (the twist pitch). Not the lay order: that is where each core sits." value={length} onChange={(v) => { setLength(v); commit({ l: v }); }} placeholder="unknown" />
      <Choice label="Hand" say="Right-hand (Z) or left-hand (S) lay." value={hand} onChange={(v) => { setHand(v as LayHand); commit({ h: v as LayHand }); }} choices={LAY_HANDS.map((h) => ({ value: h, label: `${h}-hand` }))} />
      <Field label="Lay length source" value={src} onChange={(v) => { setSrc(v); commit({ src: v }); }} placeholder="datasheet" {...(props.value !== undefined && src.trim() === '' ? { problem: 'Say where the lay length comes from.' } : {})} />
    </div>
  );
}
