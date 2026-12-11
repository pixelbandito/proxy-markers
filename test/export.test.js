import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { PDFDocument, PDFName, PDFDict, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { loadDocument, describeDocument, findCutInset } from '../src/pdf-read.js';
import { applyEdits, pdfBlendMode } from '../src/export.js';
import { cardsOnSheet } from '../src/layout.js';

/** Makes a small one-color PNG. */
function png(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0).map((_, i) => [r, g, b][i % 3])]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]));
}

/** A sheet with two cards, a small logo, and one cut line. */
async function makeSheet() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  page.drawLine({ start: { x: 25, y: 0 }, end: { x: 25, y: 300 }, thickness: 0.5 });
  const card = await doc.embedPng(png(60, 84, [10, 10, 10]));
  const logo = await doc.embedPng(png(8, 8, [0, 200, 0]));
  page.drawImage(card, { x: 20, y: 50, width: 150, height: 210 });
  page.drawImage(card, { x: 200, y: 50, width: 150, height: 210 });
  page.drawImage(logo, { x: 2, y: 2, width: 12, height: 12 });
  return doc.save();
}

function imageStreams(doc) {
  return doc.context.enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter((object) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
    .map((stream) => Buffer.from(stream.contents).toString('base64'));
}

function lastContent(doc) {
  const contents = doc.getPage(0).node.Contents().asArray();
  return Buffer.from(decodePDFRawStream(doc.context.lookup(contents.at(-1))).decode()).toString('latin1');
}

const allEdits = (rotation) => ({
  rotation,
  border: {
    color: [1, 0, 0],
    borderFor: () => ({ left: 8, top: 8, right: 8, bottom: 8, radius: 3 }),
    marks: { inset: 5, length: 10, width: 0.5, color: [0, 0, 0] },
  },
  watermark: { bytes: png(20, 10, [255, 255, 255]), x: 0.5, y: 0.5, width: 0.5, aspect: 0.5, angle: 30, opacity: 0.4, blend: 'soft-light' },
});

test('finds the cards, not the logo, and the cut line', async () => {
  const model = describeDocument(await loadDocument(await makeSheet()));
  const [page] = model.pages;
  assert.equal(page.images.length, 3);
  assert.deepEqual(page.cards, [0, 1]);
  assert.equal(findCutInset(model.pages), 5);
  const [first] = cardsOnSheet(page, 0);
  assert.deepEqual(first.box, { x: 20, y: 40, w: 150, h: 210 });
  assert.deepEqual([first.pxW, first.pxH], [60, 84]);
});

test('a turned sheet gives upright card sizes that swap', async () => {
  const model = describeDocument(await loadDocument(await makeSheet()));
  const [first] = cardsOnSheet(model.pages[0], 90);
  assert.deepEqual([first.box.w, first.box.h], [210, 150]);
  assert.deepEqual([first.pxW, first.pxH], [84, 60]);
});

for (const rotation of [0, 90, 180, 270]) {
  test(`edits keep the original images and layout (rotation ${rotation})`, async () => {
    const original = await makeSheet();
    const before = await loadDocument(original);
    const beforeModel = describeDocument(before);

    const doc = await loadDocument(original);
    await applyEdits(doc, describeDocument(doc), allEdits(rotation));
    const after = await loadDocument(await doc.save());
    const afterModel = describeDocument(after);

    // The original image data is still there, byte for byte.
    const afterStreams = new Set(imageStreams(after));
    for (const stream of imageStreams(before)) assert.ok(afterStreams.has(stream));

    // The original images are in the same places. The edits add 1 watermark for each card.
    const placed = (model) => model.pages[0].images.map((i) => i.matrix.map((n) => Math.round(n * 1000) / 1000));
    assert.deepEqual(placed(afterModel).slice(0, 3), placed(beforeModel));
    assert.equal(afterModel.pages[0].images.length, 5);
    assert.deepEqual(afterModel.pages[0].cards, beforeModel.pages[0].cards);

    const content = lastContent(after);
    assert.equal(content.match(/f\*/g).length, 2, 'one frame for each card');
    assert.match(content, /1 0 0 rg/);

    // The watermark uses the opacity and the blend mode that the user chose.
    const states = after.getPage(0).node.Resources().lookup(PDFName.of('ExtGState'), PDFDict);
    const [state] = states.values().map((value) => after.context.lookup(value, PDFDict));
    assert.equal(state.get(PDFName.of('BM')), PDFName.of('SoftLight'));
    assert.equal(state.get(PDFName.of('ca')).asNumber(), 0.4);
  });
}

test('blend mode names match the PDF names', () => {
  assert.equal(pdfBlendMode('normal'), 'Normal');
  assert.equal(pdfBlendMode('color-burn'), 'ColorBurn');
  assert.equal(pdfBlendMode(undefined), 'Normal');
});

test('no edits leave the page content alone', async () => {
  const doc = await loadDocument(await makeSheet());
  const count = doc.getPage(0).node.Contents().size();
  await applyEdits(doc, describeDocument(doc), { rotation: 0, border: null, watermark: null });
  assert.equal(doc.getPage(0).node.Contents().size(), count);
});
