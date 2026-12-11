import test from 'node:test';
import assert from 'node:assert/strict';
import { detectBorder, combineBorders } from '../src/detect.js';

/** A light card on black. The content area has round corners. */
function makeCard({ width = 300, height = 420, left, top, right, bottom, radius }) {
  const data = new Uint8ClampedArray(width * height * 4);
  const x1 = width - right;
  const y1 = height - bottom;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let inside = x >= left && x < x1 && y >= top && y < y1;
      if (inside) {
        const cx = Math.min(Math.max(x, left + radius), x1 - 1 - radius);
        const cy = Math.min(Math.max(y, top + radius), y1 - 1 - radius);
        inside = Math.hypot(x - cx, y - cy) <= radius;
      }
      const value = inside ? 200 : 8;
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

test('finds the border widths and the corner radius', () => {
  const found = detectBorder(makeCard({ left: 16, top: 18, right: 14, bottom: 20, radius: 12 }));
  assert.equal(found.left, 16);
  assert.equal(found.top, 18);
  assert.equal(found.right, 14);
  assert.equal(found.bottom, 20);
  assert.ok(Math.abs(found.radius - 12) <= 4, `radius ${found.radius}`);
});

test('reports no border for a card without one', () => {
  const found = detectBorder(makeCard({ left: 0, top: 0, right: 0, bottom: 0, radius: 0 }));
  assert.equal(found.left, null);
  assert.equal(found.top, null);
});

test('combines cards with the median and skips missing values', () => {
  const combined = combineBorders([
    { left: 10, top: 10, right: 10, bottom: null, radius: 3 },
    { left: 12, top: 10, right: 10, bottom: null, radius: 3 },
    { left: null, top: 30, right: 10, bottom: null, radius: null },
  ]);
  assert.deepEqual(combined, { left: 11, top: 10, right: 10, bottom: null, radius: 3 });
});
