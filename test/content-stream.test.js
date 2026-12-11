import test from 'node:test';
import assert from 'node:assert/strict';
import { readContentStream } from '../src/content-stream.js';

const bytes = (text) => new TextEncoder().encode(text);

test('reads image placements with nested transforms', () => {
  const { images } = readContentStream(bytes(`
    q 1 0 0 1 30 500 cm 184.2 0 0 255.12 0 0 cm /Card1 Do Q
    q /Half gs 24 0 0 76 3 687 cm /Logo Do Q
  `), (name) => (name === 'Half' ? 0.5 : 1));
  assert.deepEqual(images, [
    { name: 'Card1', matrix: [184.2, 0, 0, 255.12, 30, 500], opacity: 1 },
    { name: 'Logo', matrix: [24, 0, 0, 76, 3, 687], opacity: 0.5 },
  ]);
});

test('reads stroked lines with their width and color', () => {
  const { lines } = readContentStream(bytes('q 0 0 0 RG 0.72 w [] 0 d 32 900 m 32 -100 l S Q'));
  assert.deepEqual(lines, [{ x1: 32, y1: 900, x2: 32, y2: -100, width: 0.72, color: [0, 0, 0] }]);
});

test('ignores text, strings and filled shapes', () => {
  const { images, lines } = readContentStream(bytes(`
    BT /F1 12 Tf (a \\) tricky (string) Do) Tj <48656C6C6F> Tj ET % /X Do
    0 0 10 10 re f
    q 10 0 0 10 0 0 cm /Only Do Q
  `));
  assert.equal(lines.length, 0);
  assert.deepEqual(images.map((i) => i.name), ['Only']);
});
