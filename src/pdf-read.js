// Reads a PDF into a plain description of each page: its size, the images
// it draws, and its cut lines. It also finds which images are cards.

import {
  PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber, PDFRawStream, PDFStream,
  decodePDFRawStream,
} from 'pdf-lib';
import { readContentStream } from './content-stream.js';
import { unitSquareBox, median } from './geometry.js';

export async function loadDocument(bytes) {
  return PDFDocument.load(bytes, { updateMetadata: false });
}

/**
 * Returns { pages: [{ width, height, rotate, images, lines, cards }] }.
 * Each image is { name, matrix, opacity, pxW, pxH, source }.
 * `cards` lists the indexes of the images that are cards.
 */
export function describeDocument(pdfDoc) {
  const pages = pdfDoc.getPages().map((page) => describePage(page));
  markCards(pages);
  return { pages };
}

function describePage(page) {
  const { width, height } = page.getSize();
  const resources = page.node.Resources();
  const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const graphicsStates = resources?.lookupMaybe(PDFName.of('ExtGState'), PDFDict);

  const opacityOf = (name) => {
    const gs = graphicsStates?.lookupMaybe(PDFName.of(name), PDFDict);
    const ca = gs?.lookupMaybe(PDFName.of('ca'), PDFNumber);
    return ca ? ca.asNumber() : 1;
  };

  const drawn = readContentStream(pageContentBytes(page), opacityOf);
  const images = [];
  for (const item of drawn.images) {
    const stream = xObjects?.lookup(PDFName.of(item.name));
    if (!(stream instanceof PDFStream)) continue;
    if (stream.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    images.push({
      ...item,
      pxW: numberOf(stream.dict, 'Width'),
      pxH: numberOf(stream.dict, 'Height'),
      source: imageSource(stream),
    });
  }
  return { width, height, rotate: page.getRotation().angle, images, lines: drawn.lines, cards: [] };
}

function pageContentBytes(page) {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray
    ? contents.asArray().map((ref) => page.doc.context.lookup(ref))
    : contents ? [contents] : [];
  const parts = streams
    .filter((s) => s instanceof PDFRawStream)
    .map((s) => decodePDFRawStream(s).decode());
  const total = parts.reduce((sum, p) => sum + p.length + 1, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
    out[offset++] = 10;
  }
  return out;
}

function numberOf(dict, key) {
  return dict.lookupMaybe(PDFName.of(key), PDFNumber)?.asNumber() ?? 0;
}

function filtersOf(dict) {
  const filter = dict.lookup(PDFName.of('Filter'));
  if (filter instanceof PDFName) return [filter.decodeText()];
  if (filter instanceof PDFArray) return filter.asArray().map((f) => f.decodeText());
  return [];
}

/**
 * How to show the image:
 *   { type: 'jpeg', bytes }             the browser decodes it
 *   { type: 'rgba', data }              pixels, 4 bytes each
 *   { type: 'unknown' }                 a format this app does not decode
 */
function imageSource(stream) {
  if (!(stream instanceof PDFRawStream)) return { type: 'unknown' };
  const filters = filtersOf(stream.dict);
  if (filters.length === 1 && filters[0] === 'DCTDecode') {
    return { type: 'jpeg', bytes: stream.contents };
  }
  try {
    return { type: 'rgba', data: decodeToRgba(stream) };
  } catch {
    return { type: 'unknown' };
  }
}

function decodeToRgba(stream) {
  const dict = stream.dict;
  const w = numberOf(dict, 'Width');
  const h = numberOf(dict, 'Height');
  const colorSpace = dict.lookup(PDFName.of('ColorSpace'));
  const channels = colorSpace === PDFName.of('DeviceRGB') ? 3
    : colorSpace === PDFName.of('DeviceGray') ? 1 : 0;
  if (!channels || numberOf(dict, 'BitsPerComponent') !== 8) throw new Error('unsupported image');
  const pixels = decodePDFRawStream(stream).decode();
  if (pixels.length < w * h * channels) throw new Error('short image data');

  const mask = dict.lookup(PDFName.of('SMask'));
  let alpha = null;
  if (mask instanceof PDFRawStream && numberOf(mask.dict, 'Width') === w && numberOf(mask.dict, 'Height') === h) {
    alpha = decodePDFRawStream(mask).decode();
  }

  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = 0, o = 0; i < w * h; i++, p += channels, o += 4) {
    out[o] = pixels[p];
    out[o + 1] = pixels[channels === 3 ? p + 1 : p];
    out[o + 2] = pixels[channels === 3 ? p + 2 : p];
    out[o + 3] = alpha ? alpha[i] : 255;
  }
  return out;
}

// A card is at least this wide and high, in points. This excludes logos.
const MIN_CARD_SIDE = 100;

/** Cards are the images that share the most common size on the sheets. */
function markCards(pages) {
  const sizeKey = (image) => {
    const box = unitSquareBox(image.matrix);
    return `${Math.round(box.w)}x${Math.round(box.h)}`;
  };
  const counts = new Map();
  for (const page of pages) {
    for (const image of page.images) {
      const box = unitSquareBox(image.matrix);
      if (Math.min(box.w, box.h) < MIN_CARD_SIDE) continue;
      counts.set(sizeKey(image), (counts.get(sizeKey(image)) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return;
  const cardSize = [...counts.entries()].sort((p, q) => q[1] - p[1])[0][0];
  for (const page of pages) {
    page.cards = page.images.flatMap((image, index) => (sizeKey(image) === cardSize ? [index] : []));
  }
}

/**
 * Distance from the card edge to the cut line, in points.
 * Returns null when the page has no cut lines near the card edges.
 */
export function findCutInset(pages) {
  const insets = [];
  for (const page of pages) {
    const verticals = page.lines.filter((l) => Math.abs(l.x1 - l.x2) < 0.01).map((l) => l.x1);
    for (const index of page.cards) {
      const box = unitSquareBox(page.images[index].matrix);
      const near = verticals.map((x) => x - box.x).filter((d) => d > 0.1 && d < 15);
      if (near.length) insets.push(Math.min(...near));
    }
  }
  return median(insets);
}
