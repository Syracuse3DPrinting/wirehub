/**
 * One pass over an SVG's markup that keeps only what a drawing needs (`stripUnsafeSvg`,
 * `sanitizeSvgBody`). It tokenises the text itself rather than matching patterns over it, so
 * nothing re-forms after a removal (`<scr<script></script>ipt>`), and it keeps elements by an
 * allow-list of SVG drawing elements, matched case-insensitively on an unprefixed name: an element
 * with a namespace prefix (`<x:script xmlns:x="http://www.w3.org/2000/svg">`, Inkscape's
 * `sodipodi:namedview`) or any other name is dropped with everything inside it. Comments,
 * processing instructions, CDATA sections and DOCTYPEs are dropped. Prefixed attributes are dropped
 * but `xlink:href`, `xml:space` and `xml:lang`; `xmlns` declarations are kept only for the SVG and
 * XLink namespaces. Attribute values are decoded before the caller sees them (so `&#106;avascript:`
 * reads as what it is) and escaped again on the way out.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** The elements kept, by their canonical (case-correct) name. */
const ALLOWED = [
  'svg', 'g', 'defs', 'symbol', 'use', 'switch', 'view', 'a',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textPath', 'title', 'desc',
  'clipPath', 'mask', 'pattern', 'marker', 'linearGradient', 'radialGradient', 'stop',
  'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix', 'feDiffuseLighting',
  'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR',
  'feGaussianBlur', 'feMerge', 'feMergeNode', 'feMorphology', 'feOffset', 'fePointLight', 'feSpecularLighting',
  'feSpotLight', 'feTile', 'feTurbulence',
] as const;
const CANONICAL = new Map<string, string>(ALLOWED.map((name) => [name.toLowerCase(), name]));

export interface SvgAttribute {
  /** as written (an unprefixed name, or `xlink:href` / `xml:space` / `xml:lang`) */
  name: string;
  /** decoded; undefined for a bare attribute */
  value: string | undefined;
}

export interface SvgScanResult {
  body: string;
  /** names of the elements dropped, as written, in order of first sight */
  removed: string[];
  /** prefixed attributes, foreign namespace declarations and undecodable values dropped */
  foreignAttributes: number;
}

/**
 * Scan `source`; `attributes` decides what each kept element keeps: it gets the element's
 * canonical name and its attributes, and returns them, filtered or rewritten (values unescaped:
 * the scanner escapes them).
 */
export function scanSvg(source: string, attributes: (element: string, attrs: SvgAttribute[]) => SvgAttribute[]): SvgScanResult {
  let out = '';
  const removed = new Set<string>();
  let foreign = 0;
  // open elements: the name, and whether it is output (false: dropped, or inside a dropped one)
  const stack: { raw: string; kept: boolean }[] = [];
  let dropDepth = 0; // how many entries of the stack are not output
  const push = (raw: string, kept: boolean): void => {
    stack.push({ raw, kept });
    if (!kept) dropDepth += 1;
  };
  let i = 0;
  const n = source.length;
  const skipTo = (marker: string, from: number): number => {
    const at = source.indexOf(marker, from);
    return at === -1 ? n : at + marker.length;
  };
  while (i < n) {
    const lt = source.indexOf('<', i);
    const textEnd = lt === -1 ? n : lt;
    if (textEnd > i) {
      if (dropDepth === 0) out += source.slice(i, textEnd).replace(/>/g, '&gt;');
      i = textEnd;
      continue;
    }
    // at a '<'
    if (source.startsWith('<!--', i)) {
      i = skipTo('-->', i + 4);
      continue;
    }
    if (source.startsWith('<![CDATA[', i)) {
      i = skipTo(']]>', i + 9);
      continue;
    }
    if (source.startsWith('<?', i)) {
      i = skipTo('?>', i + 2);
      continue;
    }
    if (source.startsWith('<!', i)) {
      const close = source.indexOf('>', i);
      const bracket = source.indexOf('[', i);
      i = bracket !== -1 && (close === -1 || bracket < close) ? skipTo(']>', bracket) : close === -1 ? n : close + 1;
      continue;
    }
    if (source.startsWith('</', i)) {
      const m = /^<\/([A-Za-z_][\w:.-]*)\s*>/.exec(source.slice(i, i + 256));
      if (m === null) {
        if (dropDepth === 0) out += '&lt;';
        i += 1;
        continue;
      }
      i += m[0].length;
      const name = (m[1] as string).toLowerCase();
      let at = stack.length - 1;
      while (at >= 0 && stack[at]!.raw.toLowerCase() !== name) at -= 1;
      if (at < 0) continue; // a close tag nothing opened: ignored
      while (stack.length > at) {
        const top = stack.pop()!;
        if (top.kept) out += `</${top.raw}>`;
        else dropDepth -= 1;
      }
      continue;
    }
    const nameMatch = /^<([A-Za-z_][\w:.-]*)/.exec(source.slice(i, i + 256));
    if (nameMatch === null) {
      if (dropDepth === 0) out += '&lt;';
      i += 1;
      continue;
    }
    // the attributes, to the tag's end
    const raw = nameMatch[1] as string;
    let j = i + nameMatch[0].length;
    const attrs: { name: string; value: string | undefined }[] = [];
    let selfClosing = false;
    for (;;) {
      while (j < n && /\s/.test(source[j]!)) j += 1;
      if (j >= n) break;
      const c = source[j]!;
      if (c === '>') {
        j += 1;
        break;
      }
      if (c === '/' && source[j + 1] === '>') {
        selfClosing = true;
        j += 2;
        break;
      }
      if (c === '<') break; // malformed: the tag ends here
      const an = /^[^\s=/>"'<]+/.exec(source.slice(j, j + 256));
      if (an === null) {
        j += 1;
        continue;
      }
      j += an[0].length;
      let k = j;
      while (k < n && /\s/.test(source[k]!)) k += 1;
      if (source[k] !== '=') {
        attrs.push({ name: an[0], value: undefined });
        continue;
      }
      k += 1;
      while (k < n && /\s/.test(source[k]!)) k += 1;
      const q = source[k];
      if (q === '"' || q === "'") {
        const end = source.indexOf(q, k + 1);
        if (end === -1) {
          j = n; // an unterminated value swallows the rest: nothing after it is trusted
          break;
        }
        attrs.push({ name: an[0], value: source.slice(k + 1, end) });
        j = end + 1;
      } else {
        const un = /^[^\s>]*/.exec(source.slice(k, k + 4096))![0];
        attrs.push({ name: an[0], value: un });
        j = k + un.length;
      }
    }
    i = j;
    if (dropDepth > 0) {
      if (!selfClosing) push(raw, false);
      continue;
    }
    const canonical = raw.includes(':') ? undefined : CANONICAL.get(raw.toLowerCase());
    if (canonical === undefined) {
      removed.add(raw);
      if (!selfClosing) push(raw, false);
      continue;
    }
    const clean: SvgAttribute[] = [];
    for (const a of attrs) {
      const name = a.name;
      const value = a.value === undefined ? undefined : decodeEntities(a.value);
      if (a.value !== undefined && value === undefined) {
        foreign += 1;
        continue;
      }
      const lower = name.toLowerCase();
      if (lower === 'xmlns') {
        if (value === SVG_NS) clean.push({ name: 'xmlns', value });
        else foreign += 1;
        continue;
      }
      if (lower.startsWith('xmlns:')) {
        if (lower === 'xmlns:xlink' && value === XLINK_NS) clean.push({ name: 'xmlns:xlink', value });
        else foreign += 1;
        continue;
      }
      if (name.includes(':') && lower !== 'xlink:href' && lower !== 'xml:space' && lower !== 'xml:lang') {
        foreign += 1;
        continue;
      }
      clean.push({ name, value });
    }
    const kept = attributes(canonical, clean);
    const rendered = kept.map((a) => (a.value === undefined ? `${a.name}=""` : `${a.name}="${escapeAttribute(a.value)}"`));
    out += `<${canonical}${rendered.length === 0 ? '' : ` ${rendered.join(' ')}`}${selfClosing ? '/' : ''}>`;
    if (!selfClosing) push(canonical, true);
  }
  // anything left open is closed, so the output is well formed
  while (stack.length > 0) {
    const top = stack.pop()!;
    if (top.kept) out += `</${top.raw}>`;
  }
  return { body: out, removed: [...removed], foreignAttributes: foreign };
}

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** XML's five named entities and numeric references; undefined when the value names another entity. */
export function decodeEntities(value: string): string | undefined {
  let bad = false;
  const out = value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (_m, ref: string) => {
    if (ref.startsWith('#')) {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) {
        bad = true;
        return '';
      }
      return String.fromCodePoint(code);
    }
    const named = NAMED[ref];
    if (named === undefined) bad = true;
    return named ?? '';
  });
  return bad ? undefined : out;
}

export function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** A reference that stays inside the file: a `#fragment`, or an embedded raster image. */
export function isLocalReference(value: string): boolean {
  const v = value.trim();
  return v.startsWith('#') || /^data:image\/(png|jpe?g|webp);base64,/i.test(v);
}

/** A value that reaches outside the file or runs code: `url(…)` to anything but a fragment, `javascript:`. */
export function reachesOutside(value: string): boolean {
  // control characters and whitespace inside a scheme are ignored by browsers: compare without them
  // eslint-disable-next-line no-control-regex
  const squeezed = value.replace(/[\u0000- ]/g, '').toLowerCase();
  return /url\((?!['"]?#)/.test(squeezed) || /^(javascript|vbscript|data):/.test(squeezed);
}
