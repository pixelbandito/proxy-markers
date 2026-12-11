// Draws the sheet and the edits on the screen.

import { chain, then, scale, apply, pageToSheet, sheetSize, pixelsToUnit } from './geometry.js';
import { framePath, cutMarkSegments, watermarkMatrix } from './layout.js';

/**
 * `scene` holds:
 *   page, rotation, cards      the page and its cards on the sheet
 *   view                       { scale, x, y } maps sheet points to CSS pixels
 *   bitmaps                    decoded image per image index (may miss entries)
 *   border                     null, or { color, borderFor(imageIndex), marks }
 *   watermark                  null, or { image, x, y, width, aspect, angle, opacity, blend }
 */
export function drawScene(canvas, scene) {
  const dpr = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * dpr);
  const height = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!scene) return;

  const { page, rotation, cards, view } = scene;
  const sheetToCanvas = [view.scale * dpr, 0, 0, view.scale * dpr, view.x * dpr, view.y * dpr];
  const useSheet = () => ctx.setTransform(...sheetToCanvas);
  const size = sheetSize(rotation, page.width, page.height);
  const toSheet = pageToSheet(rotation, page.width, page.height);
  ctx.imageSmoothingQuality = 'high';

  // Paper.
  useSheet();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size.w, size.h);
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, size.w, size.h);
  ctx.clip();

  // Cut lines.
  for (const line of page.lines) {
    const [x1, y1] = apply(toSheet, line.x1, line.y1);
    const [x2, y2] = apply(toSheet, line.x2, line.y2);
    ctx.strokeStyle = cssColor(line.color);
    ctx.lineWidth = line.width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Images of the PDF.
  page.images.forEach((image, index) => {
    const pxToSheet = chain(pixelsToUnit(image.pxW, image.pxH), image.matrix, toSheet);
    const bitmap = scene.bitmaps.get(index);
    ctx.setTransform(...then(pxToSheet, sheetToCanvas));
    ctx.globalAlpha = image.opacity;
    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0);
    } else {
      ctx.fillStyle = '#c8c8c8';
      ctx.fillRect(0, 0, image.pxW, image.pxH);
    }
    ctx.globalAlpha = 1;
  });

  // Border.
  if (scene.border) {
    useSheet();
    ctx.fillStyle = cssColor(scene.border.color);
    for (const card of cards) {
      ctx.fill(toPath2D(framePath(card.box, scene.border.borderFor(card.imageIndex))), 'evenodd');
    }
    const marks = scene.border.marks;
    if (marks) {
      ctx.strokeStyle = cssColor(marks.color);
      ctx.lineWidth = marks.width;
      ctx.beginPath();
      for (const card of cards) {
        for (const [x1, y1, x2, y2] of cutMarkSegments(card.box, marks.inset, marks.length)) {
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        }
      }
      ctx.stroke();
    }
  }

  // Watermark.
  if (scene.watermark?.image) {
    const { image } = scene.watermark;
    ctx.globalAlpha = scene.watermark.opacity;
    ctx.globalCompositeOperation = scene.watermark.blend === 'normal' ? 'source-over' : scene.watermark.blend;
    for (const card of cards) {
      const matrix = then(scale(1 / image.width, 1 / image.height), watermarkMatrix(card.box, scene.watermark));
      ctx.setTransform(...then(matrix, sheetToCanvas));
      ctx.drawImage(image, 0, 0);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}

function toPath2D(commands) {
  const path = new Path2D();
  for (const [command, ...n] of commands) {
    if (command === 'M') path.moveTo(n[0], n[1]);
    else if (command === 'L') path.lineTo(n[0], n[1]);
    else if (command === 'C') path.bezierCurveTo(n[0], n[1], n[2], n[3], n[4], n[5]);
    else path.closePath();
  }
  return path;
}

export function cssColor([r, g, b]) {
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
}
