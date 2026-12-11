// Connects the page controls to the PDF reader, the preview, and the export.

import { loadDocument, describeDocument, findCutInset } from './pdf-read.js';
import { applyEdits } from './export.js';
import { cardsOnSheet } from './layout.js';
import { detectBorder, combineBorders } from './detect.js';
import { drawScene } from './view.js';
import {
  decodeSource, drawRegion, canvasToPng, readImageFile, drawText, downloadBytes,
} from './images.js';
import { sheetSize, MM_PER_POINT } from './geometry.js';
import { imageType } from './export.js';
import { saveFile, loadFile, deleteFile, saveSettings, loadSettings } from './storage.js';

const $ = (id) => document.getElementById(id);
const canvas = $('canvas');

// Used when the app finds no black border. Values are in points.
const DEFAULT_BORDER = { left: 10, top: 10, right: 10, bottom: 10, radius: 3.5 };
const CUT_MARK_LENGTH = 14;
const CUT_MARK_WIDTH = 0.6;

const state = {
  fileName: '',
  bytes: null,
  model: null,
  pageIndex: 0,
  rotation: 0,
  view: { scale: 1, x: 0, y: 0 },
  bitmaps: new Map(),
  cutInset: null,
  bordersFound: false,
  cardBorders: new Map(),
  watermarkText: null,
  watermarkUpload: null,
};

// ---------- Status ----------

function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}

/** Runs a task and shows its error to the user if it fails. */
async function run(task) {
  try {
    await task();
  } catch (error) {
    console.error(error);
    setStatus(error.message || String(error), true);
  }
}

// ---------- Open ----------

/** `restored` holds the saved { rotation, pageIndex } when the file comes back after a refresh. */
async function openPdf(bytes, name, restored = null) {
  setStatus('Reading the PDF…');
  const model = describeDocument(await loadDocument(bytes));
  const cardCount = model.pages.reduce((sum, page) => sum + page.cards.length, 0);
  if (cardCount === 0) throw new Error('The app found no card images in this PDF.');

  for (const bitmap of state.bitmaps.values()) bitmap.close();
  Object.assign(state, {
    fileName: name, bytes, model,
    pageIndex: Math.min(restored?.pageIndex ?? 0, model.pages.length - 1),
    rotation: restored?.rotation ?? ((model.pages[0].rotate % 360) + 360) % 360,
    bitmaps: new Map(), cutInset: findCutInset(model.pages),
    bordersFound: false, cardBorders: new Map(),
  });

  const firstPage = model.pages.find((page) => page.cards.length);
  const card = cardsOnSheet(firstPage, state.rotation)[0];
  const dpi = Math.round(card.pxW / (card.box.w / 72));
  $('info').textContent = `${name}: ${model.pages.length} pages, ${cardCount} cards. `
    + `Each card is ${card.pxW} × ${card.pxH} px (${dpi} dpi).`;
  for (const id of ['tools', 'watermarkSection', 'borderSection']) $(id).hidden = false;
  $('download').disabled = false;
  $('close').disabled = false;
  setStatus('');
  updatePanel();
  fitView();
  const kept = restored ? Promise.resolve(true) : saveFile('pdf', name, bytes);
  await showPage(state.pageIndex);
  if (!(await kept)) setStatus('The browser could not keep this file. A refresh will close it.');
  if ($('borderOn').checked && $('borderFit').checked) await findBorders();
}

async function showPage(index) {
  for (const bitmap of state.bitmaps.values()) bitmap.close();
  const bitmaps = new Map();
  state.bitmaps = bitmaps;
  state.pageIndex = index;
  rememberSettings();
  updatePanel();
  scheduleDraw();
  const page = state.model.pages[index];
  await Promise.all(page.images.map(async (image, imageIndex) => {
    const bitmap = await decodeSource(image);
    if (!bitmap) return;
    if (state.bitmaps !== bitmaps) { bitmap.close(); return; }
    bitmaps.set(imageIndex, bitmap);
    scheduleDraw();
  }));
}

const currentPage = () => state.model.pages[state.pageIndex];
const currentCards = () => cardsOnSheet(currentPage(), state.rotation);
const cardKey = (pageIndex, imageIndex) => `${pageIndex}:${imageIndex}`;

// ---------- View ----------

let drawQueued = false;
function scheduleDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    drawScene(canvas, state.model ? buildScene() : null);
  });
}

function buildScene() {
  const border = borderEdit();
  return {
    page: currentPage(),
    rotation: state.rotation,
    cards: currentCards(),
    view: state.view,
    bitmaps: state.bitmaps,
    border: border && { ...border, borderFor: (imageIndex) => border.borderFor(state.pageIndex, imageIndex) },
    watermark: watermarkEdit(),
  };
}

function fitView() {
  const page = currentPage();
  const size = sheetSize(state.rotation, page.width, page.height);
  const margin = 24;
  const scale = Math.min(
    (canvas.clientWidth - 2 * margin) / size.w,
    (canvas.clientHeight - 2 * margin) / size.h,
  );
  state.view = {
    scale,
    x: (canvas.clientWidth - size.w * scale) / 2,
    y: (canvas.clientHeight - size.h * scale) / 2,
  };
  scheduleDraw();
}

function zoomAt(x, y, factor) {
  const view = state.view;
  const scale = Math.min(60, Math.max(0.1, view.scale * factor));
  const applied = scale / view.scale;
  state.view = { scale, x: x - (x - view.x) * applied, y: y - (y - view.y) * applied };
  scheduleDraw();
}

function rotateBy(degrees) {
  state.rotation = (state.rotation + degrees + 360) % 360;
  state.bordersFound = false;
  state.cardBorders = new Map();
  rememberSettings();
  updatePanel();
  fitView();
  if ($('borderOn').checked && $('borderFit').checked) run(findBorders);
}

// ---------- Border ----------

const mmInput = (id) => (Number($(id).value) || 0) / MM_PER_POINT;
const setMm = (id, points) => { $(id).value = (points * MM_PER_POINT).toFixed(2); };

function hexToRgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

function borderEdit() {
  if (!$('borderOn').checked) return null;
  const color = hexToRgb($('borderColor').value);
  const common = {
    left: mmInput('bLeft'), top: mmInput('bTop'), right: mmInput('bRight'),
    bottom: mmInput('bBottom'), radius: mmInput('bRadius'),
  };
  const fitEach = $('borderFit').checked;
  const light = 0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2] > 0.5;
  return {
    color,
    borderFor: (pageIndex, imageIndex) =>
      (fitEach && state.cardBorders.get(cardKey(pageIndex, imageIndex))) || common,
    marks: $('borderMarks').checked && state.cutInset
      ? { inset: state.cutInset, length: CUT_MARK_LENGTH, width: CUT_MARK_WIDTH, color: light ? [0, 0, 0] : [1, 1, 1] }
      : null,
  };
}

/** Finds the black border of every card in the PDF. */
async function findBorders() {
  const found = [];
  const total = state.model.pages.reduce((sum, page) => sum + page.cards.length, 0);
  const rotation = state.rotation;
  for (const [pageIndex, page] of state.model.pages.entries()) {
    for (const card of cardsOnSheet(page, rotation)) {
      setStatus(`Finding card borders… ${found.length + 1} / ${total}`);
      const shown = pageIndex === state.pageIndex ? state.bitmaps.get(card.imageIndex) : null;
      const bitmap = shown ?? await decodeSource(page.images[card.imageIndex]);
      if (!bitmap) continue;
      const upright = drawRegion(card, bitmap, { x: 0, y: 0, w: card.pxW, h: card.pxH });
      if (!shown) bitmap.close();
      const pixels = upright.getContext('2d').getImageData(0, 0, card.pxW, card.pxH);
      const px = detectBorder(pixels);
      const toPoints = (value) => (value === null ? null : (value * card.box.w) / card.pxW);
      found.push({
        key: cardKey(pageIndex, card.imageIndex),
        left: toPoints(px.left), top: toPoints(px.top), right: toPoints(px.right),
        radius: toPoints(px.radius),
      });
    }
  }
  if (rotation !== state.rotation) return;

  // The black band under the text box hides the bottom edge. Use the top width there.
  const combined = combineBorders(found);
  const common = { ...DEFAULT_BORDER };
  for (const key of ['left', 'top', 'right', 'radius']) common[key] = combined[key] ?? common[key];
  common.bottom = common.top;
  state.cardBorders = new Map(found.map((border) => {
    const top = border.top ?? common.top;
    return [border.key, {
      left: border.left ?? common.left, top, right: border.right ?? common.right, bottom: top,
      radius: border.radius ?? common.radius,
    }];
  }));
  state.bordersFound = true;
  setMm('bLeft', common.left); setMm('bTop', common.top); setMm('bRight', common.right);
  setMm('bBottom', common.bottom); setMm('bRadius', common.radius);
  setStatus(`Found the borders of ${found.length} cards.`);
  rememberSettings();
  scheduleDraw();
}

// ---------- Watermark ----------

const wmKind = () => document.querySelector('input[name="wmKind"]:checked').value;

function refreshWatermarkText() {
  state.watermarkText = drawText({
    text: $('wmText').value, font: $('wmFont').value, bold: $('wmBold').checked, color: $('wmColor').value,
  });
}

function watermarkEdit() {
  if (!$('wmOn').checked) return null;
  const image = wmKind() === 'text' ? state.watermarkText : state.watermarkUpload?.bitmap;
  if (!image) return null;
  return {
    image,
    x: $('wmX').value / 100,
    y: $('wmY').value / 100,
    width: $('wmWidth').value / 100,
    aspect: image.height / image.width,
    angle: Number($('wmAngle').value),
    opacity: $('wmOpacity').value / 100,
    blend: $('wmBlend').value,
  };
}

async function watermarkBytes() {
  return wmKind() === 'text' ? canvasToPng(state.watermarkText) : state.watermarkUpload.bytes;
}

// ---------- Download ----------

async function downloadPdf() {
  setStatus('Building the PDF…');
  await new Promise((resolve) => setTimeout(resolve));
  const pdfDoc = await loadDocument(state.bytes);
  const model = describeDocument(pdfDoc);
  const watermark = watermarkEdit();
  await applyEdits(pdfDoc, model, {
    rotation: state.rotation,
    border: borderEdit(),
    watermark: watermark && { ...watermark, bytes: await watermarkBytes() },
  });
  const out = await pdfDoc.save();
  const name = state.fileName.replace(/\.pdf$/i, '') + '-edited.pdf';
  downloadBytes(out, name, 'application/pdf');
  setStatus(`Saved ${name} (${(out.length / 1e6).toFixed(1)} MB).`);
}

// ---------- Panel ----------

function updatePanel() {
  if (!state.model) return;
  $('pageLabel').textContent = `Page ${state.pageIndex + 1} / ${state.model.pages.length}`;
  $('prev').disabled = state.pageIndex === 0;
  $('next').disabled = state.pageIndex === state.model.pages.length - 1;
  $('watermarkSection').classList.toggle('off', !$('wmOn').checked);
  $('borderSection').classList.toggle('off', !$('borderOn').checked);
  $('wmTextRows').hidden = wmKind() !== 'text';
  $('wmImageRows').hidden = wmKind() !== 'image';
  $('wmImageName').textContent = state.watermarkUpload?.name ?? '';
  for (const input of $('borderNumbers').querySelectorAll('input')) input.disabled = $('borderFit').checked;
}

// ---------- Pointer ----------

function pointerOnCanvas(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

let drag = null;

canvas.addEventListener('pointerdown', (event) => {
  if (!state.model) return;
  canvas.setPointerCapture(event.pointerId);
  drag = { startX: event.clientX, startY: event.clientY, view: { ...state.view } };
  canvas.classList.add('panning');
});

canvas.addEventListener('pointermove', (event) => {
  if (!drag) return;
  state.view = {
    ...drag.view,
    x: drag.view.x + event.clientX - drag.startX,
    y: drag.view.y + event.clientY - drag.startY,
  };
  scheduleDraw();
});

const endDrag = () => {
  drag = null;
  canvas.classList.remove('panning');
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

canvas.addEventListener('wheel', (event) => {
  if (!state.model) return;
  event.preventDefault();
  if (event.ctrlKey || event.metaKey) {
    const point = pointerOnCanvas(event);
    zoomAt(point.x, point.y, Math.exp(-event.deltaY * 0.01));
  } else {
    state.view = { ...state.view, x: state.view.x - event.deltaX, y: state.view.y - event.deltaY };
    scheduleDraw();
  }
}, { passive: false });

// ---------- Controls ----------

const readFile = async (file) => new Uint8Array(await file.arrayBuffer());

$('open').onclick = () => $('file').click();
$('file').onchange = () => run(async () => {
  const file = $('file').files[0];
  if (file) await openPdf(await readFile(file), file.name);
  $('file').value = '';
});
$('download').onclick = () => run(downloadPdf);
$('close').onclick = () => run(async () => {
  await deleteFile('pdf');
  location.reload();
});

window.addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.add('dropping');
});
window.addEventListener('dragleave', () => document.body.classList.remove('dropping'));
window.addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dropping');
  const file = event.dataTransfer.files[0];
  if (file) run(async () => openPdf(await readFile(file), file.name));
});

$('prev').onclick = () => run(() => showPage(state.pageIndex - 1));
$('next').onclick = () => run(() => showPage(state.pageIndex + 1));
$('rotateLeft').onclick = () => rotateBy(-90);
$('rotateRight').onclick = () => rotateBy(90);
$('fit').onclick = fitView;

const redraw = () => { rememberSettings(); updatePanel(); scheduleDraw(); };
for (const input of document.querySelectorAll('input[name="wmKind"]')) input.onchange = redraw;
for (const id of ['wmOn', 'wmBlend', 'wmWidth', 'wmX', 'wmY', 'wmAngle', 'wmOpacity', 'borderColor',
  'borderMarks', 'bLeft', 'bTop', 'bRight', 'bBottom', 'bRadius']) {
  $(id).oninput = redraw;
}
for (const id of ['wmText', 'wmFont', 'wmColor', 'wmBold']) {
  $(id).oninput = () => { refreshWatermarkText(); redraw(); };
}
$('wmPick').onclick = () => $('wmFile').click();
$('wmFile').onchange = () => run(async () => {
  const file = $('wmFile').files[0];
  if (!file) return;
  state.watermarkUpload = { ...(await readImageFile(file)), name: file.name };
  saveFile('watermark', file.name, state.watermarkUpload.bytes);
  redraw();
});

$('borderOn').oninput = () => run(async () => {
  redraw();
  if ($('borderOn').checked && $('borderFit').checked && !state.bordersFound) await findBorders();
});
$('borderFit').oninput = () => run(async () => {
  redraw();
  if ($('borderFit').checked && !state.bordersFound) await findBorders();
});
$('detect').onclick = () => run(findBorders);

new ResizeObserver(scheduleDraw).observe(canvas);

// ---------- Remember the work across a refresh ----------

const SETTING_IDS = ['wmOn', 'wmText', 'wmFont', 'wmColor', 'wmBold', 'wmWidth', 'wmX', 'wmY', 'wmAngle',
  'wmOpacity', 'wmBlend', 'borderOn', 'borderColor', 'borderFit', 'borderMarks',
  'bLeft', 'bTop', 'bRight', 'bBottom', 'bRadius'];
let settingsReady = false;

function rememberSettings() {
  if (!settingsReady) return;
  const controls = {};
  for (const id of SETTING_IDS) controls[id] = $(id).type === 'checkbox' ? $(id).checked : $(id).value;
  saveSettings({ controls, wmKind: wmKind(), rotation: state.rotation, pageIndex: state.pageIndex });
}

function applySettings(settings) {
  for (const id of SETTING_IDS) {
    const value = settings.controls?.[id];
    if (value === undefined) continue;
    if ($(id).type === 'checkbox') $(id).checked = Boolean(value);
    else $(id).value = value;
  }
  const kind = document.querySelector(`input[name="wmKind"][value="${settings.wmKind}"]`);
  if (kind) kind.checked = true;
}

async function restoreWork() {
  const settings = loadSettings();
  if (settings) applySettings(settings);
  refreshWatermarkText();

  const watermark = await loadFile('watermark');
  if (watermark) {
    const type = imageType(watermark.bytes) === 'jpeg' ? 'image/jpeg' : 'image/png';
    const bitmap = await createImageBitmap(new Blob([watermark.bytes], { type }));
    state.watermarkUpload = { bytes: watermark.bytes, bitmap, name: watermark.name };
  }

  const pdf = await loadFile('pdf');
  if (pdf) await openPdf(pdf.bytes, pdf.name, { rotation: settings?.rotation, pageIndex: settings?.pageIndex });
}

run(restoreWork).finally(() => {
  settingsReady = true;
  rememberSettings();
});

// For debugging in the browser console.
window.proxies = { state, openPdf };
