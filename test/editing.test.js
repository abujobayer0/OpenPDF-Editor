const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { PDFDocument, PDFName, PDFString, StandardFonts, degrees } = require('pdf-lib');
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
const { apply, flatten, parsePages, ASCENT } = require('../editing.js');
const { write } = require('../metadata.js');

// Reads text back with pdf.js, the same engine the app displays pages with.
async function textOf(bytes) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    pages.push({
      w: viewport.width, h: viewport.height,
      items: items.filter((t) => t.str.trim()).map((t) => {
        const m = pdfjs.Util.transform(viewport.transform, t.transform);
        return { str: t.str, x: m[4], y: m[5], angle: Math.round(Math.atan2(m[1], m[0]) * 180 / Math.PI), width: t.width, raw: t };
      }),
    });
  }
  return pages;
}
const words = (page) => page.items.map((t) => t.str).join('|');

async function makeDoc(labels, size = [300, 200]) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const label of labels) doc.addPage(size).drawText(label, { x: 20, y: 100, size: 20, font });
  return doc.save();
}
const keep = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, src: 0, index: i, rotate: 0 }));
const text = (o) => ({ pageId: 'p0', type: 'text', x: 50, y: 60, w: 80, h: 24, rot: 0, font: 'Helvetica', size: 20, color: '#ff0000', ...o });

async function rawPage(content, resources = {}) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([400, 300]);
  const font = doc.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' });
  page.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: font }, ...resources }));
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(content)));
  return doc.save();
}
const target = (item) => ({
  x: item.raw.transform[4], y: item.raw.transform[5], ux: 1, uy: 0,
  length: item.width, size: Math.abs(item.raw.transform[3]), count: item.str.replace(/\s/g, '').length,
});
const erase = (t) => ({ pageId: 'p0', type: 'erase', x: 0, y: 0, w: 10, h: 10, rot: 0, fill: '#ffffff', target: t });

test('reorders, removes, duplicates and inserts pages', async () => {
  const a = await makeDoc(['A1', 'A2', 'A3']);
  const b = await makeDoc(['B1', 'B2']);
  const { bytes } = await apply({
    sources: [a, b],
    pages: [
      { id: 'x', src: 0, index: 2, rotate: 0 }, { id: 'y', src: 1, index: 1, rotate: 90 },
      { id: 'z', blank: true, w: 100, h: 120, rotate: 0 }, { id: 'q', src: 0, index: 0, rotate: 0 }, { id: 'r', src: 0, index: 0, rotate: 0 },
    ],
    objects: [text({ pageId: 'r', text: 'only on copy' })],
  });
  const pages = await textOf(bytes);
  assert.deepEqual(pages.map(words), ['A3', 'B2', '', 'A1', 'A1|only on copy']);
  assert.deepEqual([pages[1].w, pages[1].h, pages[2].w], [200, 300, 100]);
});

test('a deleted page is really gone, even when a bookmark points at it', async () => {
  const doc = await PDFDocument.load(await makeDoc(['Keep', 'Gone']));
  doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj([doc.getPage(1).ref, 'Fit']));
  const before = (await doc.save());
  const { bytes } = await apply({ sources: [before], pages: keep(1) });
  const after = await PDFDocument.load(await write(bytes, {}));
  let found = 0;
  for (const [, o] of after.context.enumerateIndirectObjects()) {
    if (!o.getContents) continue;
    let s = Buffer.from(o.getContents());
    try { s = zlib.inflateSync(s); } catch { /* not compressed */ }
    if (s.includes(Buffer.from('Gone').toString('hex').toUpperCase())) found++;
  }
  assert.equal(found, 0);
  assert.equal(after.getPageCount(), 1);
});

test('objects land where they were placed at every page rotation', async () => {
  for (const intrinsic of [0, 90, 180, 270]) {
    for (const rotate of [0, 90]) {
      const doc = await PDFDocument.create({ updateMetadata: false });
      const page = doc.addPage([300, 200]);
      page.setCropBox(10, 20, 250, 150);
      page.setRotation(degrees(intrinsic));
      const { bytes } = await apply({
        sources: [await doc.save()], pages: [{ id: 'p0', src: 0, index: 0, rotate }], objects: [text({ text: 'Here' })],
      });
      const [item] = (await textOf(bytes))[0].items;
      assert.ok(Math.abs(item.x - 50) < 0.01 && Math.abs(item.y - (60 + ASCENT * 20)) < 0.01, `${intrinsic}+${rotate}: ${item.x},${item.y}`);
      assert.equal(Math.abs(item.angle), 0);
    }
  }
});

test('draws every object type', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const box = { pageId: 'p0', x: 10, y: 10, w: 50, h: 40, rot: 90, stroke: '#112233', strokeWidth: 2 };
  const { bytes } = await apply({
    sources: [await makeDoc(['A'])], pages: keep(1), assets: { i1: { bytes: png, type: 'png' } },
    objects: [
      { ...box, type: 'rect', fill: '#ffffff' }, { ...box, type: 'ellipse', opacity: 0.5 }, { ...box, type: 'highlight', stroke: null, fill: '#ffee00' },
      { ...box, type: 'line', points: [[0, 0], [1, 1]] }, { ...box, type: 'arrow', points: [[0, 0], [1, 1]] },
      { ...box, type: 'draw', strokes: [[[0, 0], [0.5, 1], [1, 0]], [[0.2, 0.2]]] }, { ...box, type: 'image', image: 'i1' },
      text({ text: 'two\nlines “quoted” €', bold: true, font: 'Times' }),
    ],
  });
  assert.equal(words((await textOf(bytes))[0]), 'A|two|lines “quoted” €');
});

test('removes chosen text and leaves everything else exactly in place', async () => {
  const content = `BT /F1 12 Tf 1 Tc 3 Tw 14 TL 20 250 Td (Keep one ) Tj (Secret words) Tj ( after) Tj T* (Second \\(line\\)) Tj
    (Third) ' 2 1 (Fourth Secret) " ET q .5 0 0 .5 0 0 cm BT /F1 24 Tf 40 100 Td [(Sca) -20 (led)] TJ ET Q
    BI /W 1 /H 1 /BPC 8 /CS /G ID x EI BT /F1 12 Tf 20 30 Td <4c617374> Tj ET`;
  const bytes = await rawPage(content);
  const before = (await textOf(bytes))[0].items;
  // Character positions come from the same metrics pdf.js reports.
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const widthOf = (s) => font.widthOfTextAtSize(s, 12) + s.length + 3 * (s.split(' ').length - 1);
  const t = { x: 20 + widthOf('Keep one '), y: 250, ux: 1, uy: 0, length: widthOf('Secret words'), size: 12, count: 11 };
  const out = await apply({ sources: [bytes], pages: keep(1), objects: [erase(t), erase(target(before.find((i) => i.str === 'Scaled')))] });
  assert.equal(out.covered, 0);
  const after = (await textOf(out.bytes))[0].items;
  const all = after.map((i) => i.str).join(' ');
  assert.doesNotMatch(all, /Secret words|Scaled/);
  for (const s of ['Keep one', 'after', 'Second (line)', 'Third', 'Fourth Secret', 'Last']) assert.match(all.replace(/\s+/g, ' '), new RegExp(s.replace(/[()]/g, '\\$&')));
  for (const s of ['Second', '(line)', 'Third', 'Fourth', 'Last']) {
    const [a, b] = [before, after].map((l) => l.find((i) => i.str === s));
    assert.ok(Math.abs(a.x - b.x) < 0.02 && Math.abs(a.y - b.y) < 0.02, s);
  }
  // "after" must not slide left into the gap. pdf.js reports gaps up to one
  // character spacing (1pt here) off; rendered pixels are identical.
  const [tailBefore, tailAfter] = [before, after].map((l) => l.find((i) => i.str === 'after'));
  assert.ok(Math.abs(tailAfter.x - tailBefore.x) < 1.01);
});

test('reports text it cannot remove, and covers it', async () => {
  const bytes = await rawPage('BT /F1 12 Tf 20 250 Td (Hello) Tj ET');
  const out = await apply({ sources: [bytes], pages: keep(1), objects: [erase({ x: 200, y: 20, ux: 1, uy: 0, length: 50, size: 12, count: 5 })] });
  assert.equal(out.covered, 1);
});

test('flattening a page leaves no text behind', async () => {
  const jpg = new Uint8Array(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64'));
  const doc = await PDFDocument.load(await makeDoc(['Stay', 'Secret']));
  doc.catalog.set(PDFName.of('StructTreeRoot'), doc.context.register(doc.context.obj({ ActualText: PDFString.of('Secret') })));
  const pages = await textOf(await flatten(await doc.save(), { 1: { bytes: jpg, w: 300, h: 200 } }));
  assert.deepEqual(pages.map(words), ['Stay', '']);
});

async function makeForm() {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([400, 400]);
  const form = doc.getForm();
  form.createTextField('person.name').addToPage(page, { x: 20, y: 350, width: 200, height: 24 });
  form.createTextField('person.city').addToPage(page, { x: 20, y: 310, width: 200, height: 24 });
  form.createCheckBox('agree').addToPage(page, { x: 20, y: 270, width: 16, height: 16 });
  const size = form.createRadioGroup('size');
  size.addOptionToPage('S', page, { x: 20, y: 230, width: 16, height: 16 });
  size.addOptionToPage('L', page, { x: 50, y: 230, width: 16, height: 16 });
  const color = form.createDropdown('color');
  color.addOptions(['Red', 'Blue']);
  color.addToPage(page, { x: 20, y: 190, width: 100, height: 24 });
  return doc.save();
}

test('fills every kind of form field', async () => {
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const source = await makeForm();
  const pdf = await pdfjs.getDocument({ data: source.slice(), verbosity: 0 }).promise;
  const widgets = await (await pdf.getPage(1)).getAnnotations();
  const large = widgets.filter((w) => w.radioButton)[1].buttonValue; // the state name the app passes on
  const { bytes } = await apply({
    sources: [source], pages: keep(1),
    answers: { 'person.name': { value: 'Jane' }, 'person.city': { value: 'ঢাকা', picture: png }, agree: { value: true }, size: { value: large }, color: { value: 'Blue' }, missing: { value: 'x' } },
  });
  const form = (await PDFDocument.load(bytes)).getForm();
  assert.equal(form.getTextField('person.name').getText(), 'Jane');
  assert.equal(form.getTextField('person.city').getText(), 'ঢাকা');
  assert.equal(form.getCheckBox('agree').isChecked(), true);
  assert.equal(form.getRadioGroup('size').getSelected(), 'L');
  assert.deepEqual(form.getDropdown('color').getSelected(), ['Blue']);
});

test('reads page ranges', () => {
  assert.deepEqual(parsePages('1-3, 5', 6), [0, 1, 2, 4]);
  assert.deepEqual(parsePages(' 2 ,2,', 6), [1]);
  for (const bad of ['', '0', '7', '3-1', 'a', '1-', '-2']) assert.equal(parsePages(bad, 6), null, bad);
});
