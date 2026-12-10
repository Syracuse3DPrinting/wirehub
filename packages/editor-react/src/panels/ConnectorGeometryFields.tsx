/**
 * A connector's outside for a part made around it (`@wirehub/model` connector-geometry.ts): the
 * body's extent and the backshell zone behind it, and the face that mates with its clearance. Both in
 * the frame of the connector's own 3D model, in mm; both optional (blank = not known). Kept among
 * the draft's extras, like mass and cost.
 */

import { MATING_FACES, type ConnectorEnvelope, type ConnectorMating, type MatingFace } from '@wirehub/model';
import { useState, type JSX } from 'react';

import { Choice, Field, MmField } from './fields.tsx';

const shown = (n: number | undefined): string => (n === undefined ? '' : String(n));
const read = (text: string, zeroOk = false): number | undefined => {
  const n = Number(text.trim());
  return text.trim() !== '' && Number.isFinite(n) && (zeroOk ? n >= 0 : n > 0) ? n : undefined;
};

export const envelopeOfExtra = (extra: Record<string, unknown> | undefined): ConnectorEnvelope | undefined => extra?.['envelope'] as ConnectorEnvelope | undefined;
export const matingOfExtra = (extra: Record<string, unknown> | undefined): ConnectorMating | undefined => extra?.['mating'] as ConnectorMating | undefined;

/** `extra` with `key` set (or removed); `undefined` when nothing is left. */
export function withExtraField(extra: Record<string, unknown> | undefined, key: 'envelope' | 'mating', value: unknown): Record<string, unknown> | undefined {
  const { [key]: _old, ...rest } = extra ?? {};
  const next = value === undefined ? rest : { ...rest, [key]: value };
  return Object.keys(next).length === 0 ? undefined : next;
}

export function ConnectorGeometryFields(props: {
  envelope: ConnectorEnvelope | undefined;
  mating: ConnectorMating | undefined;
  onEnvelope: (value: ConnectorEnvelope | undefined) => void;
  onMating: (value: ConnectorMating | undefined) => void;
}): JSX.Element {
  const [w, setW] = useState(shown(props.envelope?.bodyMm[0]));
  const [h, setH] = useState(shown(props.envelope?.bodyMm[1]));
  const [d, setD] = useState(shown(props.envelope?.bodyMm[2]));
  const [zone, setZone] = useState(shown(props.envelope?.backshellZoneMm));
  const [envSrc, setEnvSrc] = useState(props.envelope?.src ?? '');
  const [face, setFace] = useState<MatingFace | ''>(props.mating?.face ?? '');
  const [clearance, setClearance] = useState(shown(props.mating?.clearanceMm));
  const [matSrc, setMatSrc] = useState(props.mating?.src ?? '');

  const envelope = (next: { w?: string; h?: string; d?: string; zone?: string; src?: string }): void => {
    const texts = [next.w ?? w, next.h ?? h, next.d ?? d, next.zone ?? zone];
    if (texts.every((t) => t.trim() === '')) return props.onEnvelope(undefined);
    const [x, y, z] = texts.slice(0, 3).map((t) => read(t));
    const back = read(texts[3]!, true);
    if (x === undefined || y === undefined || z === undefined || back === undefined) return;
    props.onEnvelope({ bodyMm: [x, y, z], backshellZoneMm: back, src: (next.src ?? envSrc).trim() });
  };
  const mating = (next: { face?: MatingFace | ''; clearance?: string; src?: string }): void => {
    const f = next.face ?? face;
    if (f === '') return props.onMating(undefined);
    const c = (next.clearance ?? clearance).trim();
    const n = read(c, true);
    if (c !== '' && n === undefined) return;
    props.onMating({ face: f, ...(n === undefined ? {} : { clearanceMm: n }), src: (next.src ?? matSrc).trim() });
  };
  return (
    <>
      <div className="cs-form-grid" data-testid="connector-envelope-fields">
        <MmField label="Body, x" say="The body's extent along x of its 3D model's frame." value={w} onChange={(v) => { setW(v); envelope({ w: v }); }} placeholder="unknown" />
        <MmField label="Body, y" say="Along y of the model's frame." value={h} onChange={(v) => { setH(v); envelope({ h: v }); }} placeholder="unknown" />
        <MmField label="Body, z" say="Along z of the model's frame." value={d} onChange={(v) => { setD(v); envelope({ d: v }); }} placeholder="unknown" />
        <MmField label="Backshell zone" say="How far behind the body a backshell or mold reaches." value={zone} onChange={(v) => { setZone(v); envelope({ zone: v }); }} placeholder="unknown" />
        <Field label="Envelope source" value={envSrc} onChange={(v) => { setEnvSrc(v); envelope({ src: v }); }} placeholder="datasheet drawing" {...(props.envelope !== undefined && envSrc.trim() === '' ? { problem: 'Say where the dimensions come from.' } : {})} />
      </div>
      <div className="cs-form-grid" data-testid="connector-mating-fields">
        <Choice label="Mating face" say="The face of the 3D model's frame the mating connector meets (its outward normal)." value={face} onChange={(v) => { setFace(v as MatingFace | ''); mating({ face: v as MatingFace | '' }); }} choices={[{ value: '', label: 'not recorded' }, ...MATING_FACES.map((f) => ({ value: f, label: f }))]} />
        <MmField label="Mating clearance" say="Clear space the mating connector needs around that face. Blank = not known." value={clearance} onChange={(v) => { setClearance(v); mating({ clearance: v }); }} placeholder="unknown" />
        <Field label="Mating source" value={matSrc} onChange={(v) => { setMatSrc(v); mating({ src: v }); }} placeholder="datasheet" {...(props.mating !== undefined && matSrc.trim() === '' ? { problem: 'Say where the mating face comes from.' } : {})} />
      </div>
    </>
  );
}
