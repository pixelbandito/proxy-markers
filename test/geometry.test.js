import test from 'node:test';
import assert from 'node:assert/strict';
import { then, invert, apply, pageToSheet, sheetSize, unitSquareBox, translate, scale } from '../src/geometry.js';

const near = (actual, expected) => actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `${actual} != ${expected}`));

test('then applies the first matrix first', () => {
  near(apply(then(scale(2), translate(10, 0)), 1, 1), [12, 2]);
});

test('invert undoes a matrix', () => {
  const m = [2, 1, -1, 3, 5, 7];
  near(apply(invert(m), ...apply(m, 4, 9)), [4, 9]);
});

test('pageToSheet puts the page top left where the user sees it', () => {
  const [w, h] = [612, 792];
  near(apply(pageToSheet(0, w, h), 0, h), [0, 0]);
  near(apply(pageToSheet(90, w, h), 0, h), [h, 0]);
  near(apply(pageToSheet(180, w, h), 0, h), [w, h]);
  near(apply(pageToSheet(270, w, h), 0, h), [0, w]);
});

test('every corner of the page stays on the sheet', () => {
  const [w, h] = [612, 792];
  for (const rotation of [0, 90, 180, 270]) {
    const size = sheetSize(rotation, w, h);
    for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) {
      const [sx, sy] = apply(pageToSheet(rotation, w, h), x, y);
      assert.ok(sx >= 0 && sx <= size.w && sy >= 0 && sy <= size.h, `rotation ${rotation}`);
    }
  }
});

test('unitSquareBox gives the box of a placed image', () => {
  assert.deepEqual(unitSquareBox([184, 0, 0, 255, 30, 500]), { x: 30, y: 500, w: 184, h: 255 });
});
