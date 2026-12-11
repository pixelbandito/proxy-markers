// Reads a PDF page content stream. It records the images and the straight
// lines that the page draws. It ignores everything else.

import { IDENTITY, then, apply } from './geometry.js';

const WHITESPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITERS = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)));

/** Yields { type: 'number' | 'name' | 'operator' | 'other', value }. */
export function* tokenize(bytes) {
  let i = 0;
  const n = bytes.length;
  const isRegular = (b) => !WHITESPACE.has(b) && !DELIMITERS.has(b);
  const word = () => {
    const start = i;
    while (i < n && isRegular(bytes[i])) i++;
    return String.fromCharCode(...bytes.subarray(start, i));
  };

  while (i < n) {
    const b = bytes[i];
    if (WHITESPACE.has(b)) { i++; continue; }
    if (b === 0x25) { // % comment
      while (i < n && bytes[i] !== 10 && bytes[i] !== 13) i++;
    } else if (b === 0x2f) { // /Name
      i++;
      yield { type: 'name', value: word() };
    } else if (b === 0x28) { // (string)
      let depth = 0;
      do {
        if (bytes[i] === 0x5c) i++;
        else if (bytes[i] === 0x28) depth++;
        else if (bytes[i] === 0x29) depth--;
        i++;
      } while (i < n && depth > 0);
      yield { type: 'other', value: 'string' };
    } else if (b === 0x3c && bytes[i + 1] !== 0x3c) { // <hex string>
      while (i < n && bytes[i] !== 0x3e) i++;
      i++;
      yield { type: 'other', value: 'string' };
    } else if (DELIMITERS.has(b)) { // [ ] << >> { }
      i += (b === 0x3c || b === 0x3e) && bytes[i + 1] === b ? 2 : 1;
      yield { type: 'other', value: 'delimiter' };
    } else {
      const text = word();
      if (text === '') { i++; continue; }
      const number = Number(text);
      if (!Number.isNaN(number)) {
        yield { type: 'number', value: number };
      } else if (text === 'ID') {
        // Inline image data. Skip to the end marker.
        while (i < n - 2 && !(WHITESPACE.has(bytes[i]) && bytes[i + 1] === 0x45 && bytes[i + 2] === 0x49)) i++;
        i += 3;
        yield { type: 'operator', value: 'EI' };
      } else {
        yield { type: 'operator', value: text };
      }
    }
  }
}

/**
 * Returns what the content stream draws, in page coordinates:
 *   images: [{ name, matrix, opacity }]  matrix maps the unit square to the page
 *   lines:  [{ x1, y1, x2, y2, width, color: [r, g, b] }]
 * `opacityOf(name)` gives the fill opacity of a named graphics state.
 */
export function readContentStream(bytes, opacityOf = () => 1) {
  const images = [];
  const lines = [];
  const stack = [];
  let state = { ctm: IDENTITY, opacity: 1, lineWidth: 1, stroke: [0, 0, 0] };
  let operands = [];
  let lastName = null;
  let segments = [];
  let start = null;
  let current = null;

  const lineTo = (x, y) => {
    if (current) segments.push([current, [x, y]]);
    current = [x, y];
  };

  for (const token of tokenize(bytes)) {
    if (token.type === 'number') { operands.push(token.value); continue; }
    if (token.type === 'name') { lastName = token.value; continue; }
    if (token.type !== 'operator') continue;

    const o = operands;
    switch (token.value) {
      case 'q': stack.push({ ...state }); break;
      case 'Q': if (stack.length) state = stack.pop(); break;
      case 'cm': if (o.length >= 6) state.ctm = then(o.slice(-6), state.ctm); break;
      case 'w': state.lineWidth = o[0] ?? 1; break;
      case 'RG': state.stroke = o.slice(-3); break;
      case 'G': state.stroke = [o[0], o[0], o[0]]; break;
      case 'gs': state.opacity = opacityOf(lastName) ?? 1; break;
      case 'Do': images.push({ name: lastName, matrix: state.ctm, opacity: state.opacity }); break;
      case 'm': start = current = o.slice(-2); break;
      case 'l': lineTo(o[0], o[1]); break;
      case 're': {
        const [x, y, w, h] = o;
        start = current = [x, y];
        lineTo(x + w, y); lineTo(x + w, y + h); lineTo(x, y + h); lineTo(x, y);
        break;
      }
      case 'h': if (start) lineTo(start[0], start[1]); break;
      case 's': if (start) lineTo(start[0], start[1]); // falls through
      case 'S':
        for (const [p, q] of segments) {
          const [x1, y1] = apply(state.ctm, p[0], p[1]);
          const [x2, y2] = apply(state.ctm, q[0], q[1]);
          const unit = Math.hypot(state.ctm[0], state.ctm[1]);
          lines.push({ x1, y1, x2, y2, width: state.lineWidth * unit, color: state.stroke });
        }
        segments = []; current = start = null;
        break;
      case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'n':
        segments = []; current = start = null;
        break;
    }
    operands = [];
  }
  return { images, lines };
}
