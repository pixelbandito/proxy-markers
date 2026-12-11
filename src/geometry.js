// Matrices use the PDF form [a, b, c, d, e, f]:
//   x' = a*x + c*y + e
//   y' = b*x + d*y + f

export const IDENTITY = [1, 0, 0, 1, 0, 0];

/** Returns the matrix that applies `first`, then `second`. */
export function then(first, second) {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [
    a2 * a1 + c2 * b1,
    b2 * a1 + d2 * b1,
    a2 * c1 + c2 * d1,
    b2 * c1 + d2 * d1,
    a2 * e1 + c2 * f1 + e2,
    b2 * e1 + d2 * f1 + f2,
  ];
}

/** Chains matrices. The first argument applies first. */
export function chain(...matrices) {
  return matrices.reduce(then, IDENTITY);
}

export function invert([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function apply([a, b, c, d, e, f], x, y) {
  return [a * x + c * y + e, b * x + d * y + f];
}

export const translate = (x, y) => [1, 0, 0, 1, x, y];
export const scale = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
export function rotate(degrees) {
  const r = (degrees * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
}

/** Bounding box of the unit square after the matrix transforms it. */
export function unitSquareBox(matrix) {
  const pts = [apply(matrix, 0, 0), apply(matrix, 1, 0), apply(matrix, 0, 1), apply(matrix, 1, 1)];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * The sheet is the page as the user sees it: rotated, in points,
 * origin at the top left, y down.
 * `rotation` is clockwise: 0, 90, 180 or 270.
 */
export function pageToSheet(rotation, pageWidth, pageHeight) {
  switch (((rotation % 360) + 360) % 360) {
    case 90: return [0, 1, 1, 0, 0, 0];
    case 180: return [-1, 0, 0, 1, pageWidth, 0];
    case 270: return [0, -1, -1, 0, pageHeight, pageWidth];
    default: return [1, 0, 0, -1, 0, pageHeight];
  }
}

export function sheetSize(rotation, pageWidth, pageHeight) {
  return rotation % 180 === 0
    ? { w: pageWidth, h: pageHeight }
    : { w: pageHeight, h: pageWidth };
}

/** Maps image pixels (origin top left, y down) to the PDF unit square. */
export function pixelsToUnit(pxW, pxH) {
  return [1 / pxW, 0, 0, -1 / pxH, 0, 1];
}

// Distance of the Bezier control points that approximate a quarter circle.
const KAPPA = 0.5522847498;

/**
 * Path commands for a rounded rectangle, clockwise in a y-down space.
 * Commands: ['M', x, y], ['L', x, y], ['C', x1, y1, x2, y2, x, y], ['Z'].
 */
export function roundedRectPath(x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const k = r * KAPPA;
  const right = x + w;
  const bottom = y + h;
  if (r === 0) return rectPath(x, y, w, h);
  return [
    ['M', x + r, y],
    ['L', right - r, y],
    ['C', right - r + k, y, right, y + r - k, right, y + r],
    ['L', right, bottom - r],
    ['C', right, bottom - r + k, right - r + k, bottom, right - r, bottom],
    ['L', x + r, bottom],
    ['C', x + r - k, bottom, x, bottom - r + k, x, bottom - r],
    ['L', x, y + r],
    ['C', x, y + r - k, x + r - k, y, x + r, y],
    ['Z'],
  ];
}

export function rectPath(x, y, w, h) {
  return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
}

export const MM_PER_POINT = 25.4 / 72;

export function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((p, q) => p - q);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
