// Browser image helpers: decode images, cut regions, and make PNG bytes.

import { chain, invert, translate } from './geometry.js';
import { uprightPxToSheet } from './layout.js';
import { imageType } from './export.js';

/** Decodes an image of the PDF. Returns null for a format this app does not decode. */
export async function decodeSource(image) {
  const { source, pxW, pxH } = image;
  if (source.type === 'jpeg') return createImageBitmap(new Blob([source.bytes], { type: 'image/jpeg' }));
  if (source.type === 'rgba') return createImageBitmap(new ImageData(source.data, pxW, pxH));
  return null;
}

/**
 * Draws a region of an upright card at full resolution.
 * `rect` is in upright card pixels.
 */
export function drawRegion(card, bitmap, rect) {
  const canvas = document.createElement('canvas');
  canvas.width = rect.w;
  canvas.height = rect.h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  const storedToRegion = chain(card.pxToSheet, invert(uprightPxToSheet(card)), translate(-rect.x, -rect.y));
  ctx.setTransform(...storedToRegion);
  ctx.drawImage(bitmap, 0, 0);
  return canvas;
}

export async function canvasToPng(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Reads an image file the user chose. Returns { bytes, bitmap }.
 * PNG and JPEG bytes go into the PDF as they are. Other formats become PNG.
 */
export async function readImageFile(file) {
  const original = new Uint8Array(await file.arrayBuffer());
  const bitmap = await createImageBitmap(new Blob([original], { type: file.type }));
  if (imageType(original)) return { bytes: original, bitmap };
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return { bytes: await canvasToPng(canvas), bitmap };
}

// The text image is about this wide, so it stays sharp at 600 dpi.
const TEXT_TARGET_WIDTH = 2400;

/** Draws watermark text on a transparent canvas that fits the text closely. */
export function drawText({ text, font, bold, color }) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const fontAt = (size) => `${bold ? 'bold ' : ''}${size}px ${font}`;
  ctx.font = fontAt(100);
  const probe = ctx.measureText(text || ' ').width || 1;
  const size = Math.max(24, Math.min(600, (100 * TEXT_TARGET_WIDTH) / probe));
  ctx.font = fontAt(size);
  const m = ctx.measureText(text || ' ');
  const pad = Math.ceil(size * 0.06);
  const left = Math.ceil(m.actualBoundingBoxLeft) + pad;
  const ascent = Math.ceil(m.actualBoundingBoxAscent) + pad;
  canvas.width = Math.max(1, left + Math.ceil(m.actualBoundingBoxRight) + pad);
  canvas.height = Math.max(1, ascent + Math.ceil(m.actualBoundingBoxDescent) + pad);
  ctx.font = fontAt(size);
  ctx.fillStyle = color;
  ctx.fillText(text, left, ascent);
  return canvas;
}

export function downloadBytes(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
