// Where things go on the sheet. The screen preview and the PDF export both
// use these functions, so the download matches what the user sees.
// All results are in sheet space: points, origin top left, y down.

import {
  chain, then, translate, scale, rotate, pageToSheet, pixelsToUnit,
  unitSquareBox, roundedRectPath, rectPath,
} from './geometry.js';

/**
 * Describes each card on a page as the user sees it:
 *   imageIndex   index into page.images
 *   box          { x, y, w, h } on the sheet
 *   pxToSheet    maps the pixels of the stored image to the sheet
 *   pxW, pxH     pixel size of the upright card
 */
export function cardsOnSheet(page, rotation) {
  const toSheet = pageToSheet(rotation, page.width, page.height);
  return page.cards.map((imageIndex) => {
    const image = page.images[imageIndex];
    const unitToSheet = then(image.matrix, toSheet);
    const box = unitSquareBox(unitToSheet);
    // The stored image lies on its side when its x axis runs along the sheet's y axis.
    const sideways = Math.abs(unitToSheet[1]) > Math.abs(unitToSheet[0]);
    return {
      imageIndex,
      box,
      pxToSheet: then(pixelsToUnit(image.pxW, image.pxH), unitToSheet),
      pxW: sideways ? image.pxH : image.pxW,
      pxH: sideways ? image.pxW : image.pxH,
    };
  });
}

/** Maps upright card pixels to the sheet. */
export function uprightPxToSheet(card) {
  return [card.box.w / card.pxW, 0, 0, card.box.h / card.pxH, card.box.x, card.box.y];
}

/**
 * The frame is the card minus its content area. Fill the result with the
 * even-odd rule. `border` holds { left, top, right, bottom, radius } in points.
 */
export function framePath(box, border) {
  const inner = roundedRectPath(
    box.x + border.left,
    box.y + border.top,
    box.w - border.left - border.right,
    box.h - border.top - border.bottom,
    border.radius,
  );
  return [...rectPath(box.x, box.y, box.w, box.h), ...inner];
}

/**
 * Corner cut marks as line segments [[x1, y1, x2, y2], ...].
 * `inset` is the distance from the card edge to the cut line.
 */
export function cutMarkSegments(box, inset, length) {
  const segments = [];
  for (const [cx, dx] of [[box.x + inset, 1], [box.x + box.w - inset, -1]]) {
    for (const [cy, dy] of [[box.y + inset, 1], [box.y + box.h - inset, -1]]) {
      segments.push([cx - dx * inset, cy, cx + dx * length, cy]);
      segments.push([cx, cy - dy * inset, cx, cy + dy * length]);
    }
  }
  return segments;
}

/**
 * Maps the unit square (origin top left, y down) to the place of the
 * watermark on a card. The watermark holds:
 *   x, y     center, as fractions of the card width and height
 *   width    as a fraction of the card width
 *   aspect   height / width of the watermark image
 *   angle    degrees, clockwise
 */
export function watermarkMatrix(box, watermark) {
  const w = box.w * watermark.width;
  return chain(
    translate(-0.5, -0.5),
    scale(w, w * watermark.aspect),
    rotate(watermark.angle),
    translate(box.x + box.w * watermark.x, box.y + box.h * watermark.y),
  );
}
