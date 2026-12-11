// Finds where the black bleed and border of a card end and its content starts.
// Input is an upright card image: { data, width, height }, 4 bytes per pixel.

import { median } from './geometry.js';

const DARK_LEVEL = 56;        // A pixel is dark when all channels are below this.
const RUN = 4;                // This many light pixels in a row end the border.
const MAX_INSET = 0.15;       // Search this fraction of the card from each edge.
const SAMPLES = 41;

function isDark(image, x, y) {
  const i = (y * image.width + x) * 4;
  const d = image.data;
  return d[i] < DARK_LEVEL && d[i + 1] < DARK_LEVEL && d[i + 2] < DARK_LEVEL;
}

/** Steps from (x, y) by (dx, dy). Returns the steps before content starts, or null. */
function darkLength(image, x, y, dx, dy, maxSteps) {
  let light = 0;
  for (let step = 0; step < maxSteps; step++) {
    const px = x + dx * step;
    const py = y + dy * step;
    if (px < 0 || py < 0 || px >= image.width || py >= image.height) return null;
    light = isDark(image, px, py) ? 0 : light + 1;
    if (light === RUN) return step - RUN + 1;
  }
  return null;
}

function edgeInset(image, side) {
  const { width, height } = image;
  const horizontal = side === 'left' || side === 'right';
  const span = horizontal ? height : width;
  const maxSteps = Math.round((horizontal ? width : height) * MAX_INSET);
  const found = [];
  for (let s = 0; s < SAMPLES; s++) {
    const along = Math.round(span * (0.25 + (0.5 * s) / (SAMPLES - 1)));
    const length = side === 'left' ? darkLength(image, 0, along, 1, 0, maxSteps)
      : side === 'right' ? darkLength(image, width - 1, along, -1, 0, maxSteps)
      : side === 'top' ? darkLength(image, along, 0, 0, 1, maxSteps)
      : darkLength(image, along, height - 1, 0, -1, maxSteps);
    if (length !== null && length >= 2) found.push(length);
  }
  return found.length > SAMPLES / 2 ? median(found) : null;
}

/**
 * Returns the border widths in pixels: { left, top, right, bottom, radius }.
 * A value is null when the card has no clear black border on that side.
 * `radius` is the corner radius of the content area.
 */
export function detectBorder(image) {
  const left = edgeInset(image, 'left');
  const top = edgeInset(image, 'top');
  const right = edgeInset(image, 'right');
  const bottom = edgeInset(image, 'bottom');

  // Walk the diagonal from each top corner of the content area.
  // A round corner with radius r stays dark for r * (1 - 1/sqrt(2)) steps.
  const radii = [];
  const maxSteps = Math.round(image.width * 0.1);
  if (left !== null && top !== null) {
    const d = darkLength(image, left, top, 1, 1, maxSteps);
    if (d !== null) radii.push(d / (1 - Math.SQRT1_2));
  }
  if (right !== null && top !== null) {
    const d = darkLength(image, image.width - 1 - right, top, -1, 1, maxSteps);
    if (d !== null) radii.push(d / (1 - Math.SQRT1_2));
  }
  return { left, top, right, bottom, radius: median(radii) };
}

/** Combines the results of several cards. Each value is the median of the cards that have it. */
export function combineBorders(results) {
  const pick = (key) => median(results.map((r) => r[key]).filter((v) => v !== null && v !== undefined));
  return { left: pick('left'), top: pick('top'), right: pick('right'), bottom: pick('bottom'), radius: pick('radius') };
}
