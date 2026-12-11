// Adds the edits to a PDF as new drawing layers on top of each page.
// It does not change or re-encode the original card images.

import {
  PDFOperator, PDFOperatorNames, pushGraphicsState, popGraphicsState,
  concatTransformationMatrix, drawObject, setGraphicsState, setFillingRgbColor,
  setStrokingRgbColor, setLineWidth, moveTo, lineTo, appendBezierCurve,
  closePath, stroke,
} from 'pdf-lib';
import { invert, then, pageToSheet } from './geometry.js';
import { cardsOnSheet, framePath, cutMarkSegments, watermarkMatrix } from './layout.js';

// PDF draws an image in the unit square with y up. The layout uses y down.
const FLIP_UNIT = [1, 0, 0, -1, 0, 1];

/**
 * `model` comes from describeDocument(pdfDoc). `edits` holds:
 *   rotation    0, 90, 180 or 270. How the user turned the sheet to see upright cards.
 *   border      null, or { color: [r, g, b], borderFor(pageIndex, imageIndex), marks }
 *               borderFor returns { left, top, right, bottom, radius } in points.
 *               marks is null, or { inset, length, width, color }.
 *   watermark   null, or { bytes, x, y, width, aspect, angle, opacity, blend }
 *               bytes must be PNG or JPEG. blend is a CSS blend mode name,
 *               such as 'normal', 'multiply' or 'soft-light'.
 */
export async function applyEdits(pdfDoc, model, edits) {
  const watermarkImage = edits.watermark ? await embedImage(pdfDoc, edits.watermark.bytes) : null;
  const watermarkState = edits.watermark
    ? pdfDoc.context.register(pdfDoc.context.obj({
      Type: 'ExtGState',
      ca: edits.watermark.opacity,
      CA: edits.watermark.opacity,
      BM: pdfBlendMode(edits.watermark.blend),
    }))
    : null;

  pdfDoc.getPages().forEach((page, pageIndex) => {
    const pageModel = model.pages[pageIndex];
    const cards = cardsOnSheet(pageModel, edits.rotation);
    if (cards.length === 0 || (!edits.border && !edits.watermark)) return;

    page.node.normalize();
    const sheetToPage = invert(pageToSheet(edits.rotation, pageModel.width, pageModel.height));
    const ops = [pushGraphicsState(), concatTransformationMatrix(...sheetToPage)];
    const names = new Map();
    const drawImage = (image, tag, matrix) => {
      if (!names.has(image)) names.set(image, page.node.newXObject(tag, image.ref));
      const name = names.get(image);
      ops.push(
        pushGraphicsState(),
        concatTransformationMatrix(...then(FLIP_UNIT, matrix)),
        drawObject(name),
        popGraphicsState(),
      );
    };

    if (edits.border) {
      const { color, marks } = edits.border;
      ops.push(setFillingRgbColor(...color));
      for (const card of cards) {
        ops.push(...pathOps(framePath(card.box, edits.border.borderFor(pageIndex, card.imageIndex))));
        ops.push(PDFOperator.of(PDFOperatorNames.FillEvenOdd));
      }
      if (marks) {
        ops.push(setStrokingRgbColor(...marks.color), setLineWidth(marks.width));
        for (const card of cards) {
          for (const [x1, y1, x2, y2] of cutMarkSegments(card.box, marks.inset, marks.length)) {
            ops.push(moveTo(x1, y1), lineTo(x2, y2));
          }
        }
        ops.push(stroke());
      }
    }

    if (edits.watermark) {
      ops.push(pushGraphicsState());
      ops.push(setGraphicsState(page.node.newExtGState('WmGS', watermarkState)));
      for (const card of cards) {
        drawImage(watermarkImage, 'Watermark', watermarkMatrix(card.box, edits.watermark));
      }
      ops.push(popGraphicsState());
    }

    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  });
}

function pathOps(path) {
  return path.map(([command, ...n]) => {
    switch (command) {
      case 'M': return moveTo(n[0], n[1]);
      case 'L': return lineTo(n[0], n[1]);
      case 'C': return appendBezierCurve(n[0], n[1], n[2], n[3], n[4], n[5]);
      default: return closePath();
    }
  });
}

/** Turns a CSS blend mode name into the PDF name: 'soft-light' becomes 'SoftLight'. */
export function pdfBlendMode(cssName = 'normal') {
  return cssName.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
}

export function imageType(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
  return null;
}

async function embedImage(pdfDoc, bytes) {
  const type = imageType(bytes);
  if (type === 'png') return pdfDoc.embedPng(bytes);
  if (type === 'jpeg') return pdfDoc.embedJpg(bytes);
  throw new Error('The image must be a PNG or a JPEG.');
}
