const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument, PDFName, StandardFonts, rgb, setCharacterSpacing, setTextRenderingMode } = require('pdf-lib');
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
const { readDrawing, groupLines, looksOf } = require('../lines.js');
const { apply, withoutText } = require('../editing.js');

const WHITE = rgb(1, 1, 1);
const rows = [['Item', 'Qty', 'Price'], ['Laptop stand', '2', '51.25'], ['Keyboard', '1', '1089.00'], ['Full size monitor', '12', '310.00']];

// A table with a dark header, striped rows, centered and right-aligned columns.
async function makeTable({ borders = true, edges = [40, 150, 190, 260], pad = 5, data = rows } = {}) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([320, 200]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  data.forEach((row, r) => {
    const y = 150 - r * 22;
    const fill = r === 0 ? rgb(0.1, 0.3, 0.5) : r % 2 ? WHITE : rgb(0.85, 0.92, 0.97);
    row.forEach((text, c) => {
      const [x1, x2] = [edges[c], edges[c + 1]];
      page.drawRectangle({ x: x1, y, width: x2 - x1, height: 22, color: fill, ...(borders ? { borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.5 } : {}) });
      const w = font.widthOfTextAtSize(text, 10);
      const x = c === 0 ? x1 + pad : c === 1 ? (x1 + x2 - w) / 2 : x2 - pad - w;
      page.drawText(text, { x, y: y + 7, size: 10, font, color: r ? rgb(0, 0, 0) : WHITE });
    });
  });
  return doc;
}

async function linesOf(bytes) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const { items, styles } = await page.getTextContent();
  const { edges, glyphs } = readDrawing(await page.getOperatorList(), pdfjs.OPS);
  return { lines: groupLines(items, styles, edges, undefined, glyphs), glyphs };
}
const target = (l) => ({ ...l, count: l.text.replace(/\s/g, '').length });
const texts = (lines) => lines.map((l) => l.text.trim());

for (const borders of [true, false]) {
  test(`every table cell is its own line, ${borders ? 'with' : 'without'} borders`, async () => {
    const { lines } = await linesOf(await (await makeTable({ borders })).save());
    assert.deepEqual(texts(lines), rows.flat());
  });
}

test('narrow cells are split where a border passes between them', async () => {
  const data = [['100', '200', '300'], ['110', '210', '310']];
  const doc = await makeTable({ data, edges: [40, 59, 78, 97], pad: 1 });
  const { lines } = await linesOf(await doc.save());
  assert.deepEqual(texts(lines), data.flat());
});

test('columns lined up with typed spaces are separate cells', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([700, 200]);
  const font = await doc.embedFont('Helvetica');
  const put = (text, x, y) => page.drawText(text, { x, y, size: 10, font });
  put('24056015               ', 15, 150);
  put('AUTODESK IRELAND', 110, 150);
  put('OPERATIONS UC', 110, 139);
  put('IE25CITI99005124056015                  25/01/2018', 245, 150);
  put('USD', 535, 150);
  put('OPEN', 620, 150);
  put('99005124056016    26/01/2018', 245, 100);
  put('One sentence.  Another one.', 15, 60);
  const { lines } = await linesOf(await doc.save());
  assert.deepEqual(texts(lines), ['24056015', 'AUTODESK IRELAND', 'OPERATIONS UC', 'IE25CITI99005124056015', '25/01/2018', 'USD', 'OPEN',
    '99005124056016', '26/01/2018', 'One sentence. Another one.']);
});

test('ordinary sentences stay whole, including mixed fonts', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  const [plain, bold] = [await doc.embedFont('Helvetica'), await doc.embedFont('Helvetica-Bold')];
  page.drawText('Quiet keys, ', { x: 20, y: 100, size: 12, font: plain });
  const w = plain.widthOfTextAtSize('Quiet keys, ', 12);
  page.drawText('full size', { x: 20 + w, y: 100, size: 12, font: bold });
  const { lines } = await linesOf(await doc.save());
  assert.deepEqual(texts(lines), ['Quiet keys, full size']);
});

test('finds how each column is aligned', async () => {
  const { lines } = await linesOf(await (await makeTable()).save());
  const by = Object.fromEntries(lines.map((l) => [l.text.trim(), l.align]));
  assert.equal(by['Laptop stand'], 'left');
  assert.equal(by['12'], 'center');
  assert.equal(by['51.25'], 'right');
  assert.equal(by['1089.00'], 'right');
});

test('reads the color of each cell from the PDF', async () => {
  const { lines, glyphs } = await linesOf(await (await makeTable()).save());
  const color = (text) => String(looksOf(lines.find((l) => l.text === text), glyphs).looks[0].color);
  assert.equal(color('Price'), '255,255,255');
  assert.equal(color('51.25'), '0,0,0');
});

test('tells apart the styles inside one line', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  const [plain, bold] = [await doc.embedFont('Helvetica'), await doc.embedFont('Helvetica-Bold')];
  page.drawText('Due ', { x: 20, y: 100, size: 12, font: plain });
  page.drawText('today', { x: 20 + plain.widthOfTextAtSize('Due ', 12), y: 100, size: 12, font: bold, color: rgb(1, 0, 0) });
  const { lines, glyphs } = await linesOf(await doc.save());
  const { looks, marks } = looksOf(lines[0], glyphs);
  assert.equal(looks.length, 2);
  assert.deepEqual(marks, [0, 0, 0, 0, 1, 1, 1, 1, 1]);
  assert.equal(String(looks[1].color), '255,0,0');
});

test('editing one cell leaves the other cells and the row color alone', async () => {
  const bytes = await (await makeTable()).save();
  const { lines } = await linesOf(bytes);
  const cell = lines.find((l) => l.text === '1089.00');
  const { bytes: out, covered } = await apply({
    sources: [bytes],
    pages: [{ id: 'p', src: 0, index: 0, rotate: 0 }],
    objects: [
      { pageId: 'p', type: 'erase', x: cell.x, y: 0, w: cell.length, h: 12, rot: 0, fill: '#ffffff', target: target(cell) },
      { pageId: 'p', type: 'text', text: '9.5', x: cell.x, y: 200 - cell.y - 9, w: cell.length + 1, h: 12, rot: 0, font: 'Helvetica', size: 10, color: '#000000', opacity: 1, align: 'right' },
    ],
  });
  assert.equal(covered, 0); // nothing was painted over the row
  const after = (await linesOf(out)).lines;
  const others = (list, skip) => list.filter((l) => l.text !== skip).map((l) => [l.text, +l.x.toFixed(1), +l.y.toFixed(1)]).sort();
  assert.deepEqual(others(after, '9.5'), others(lines, '1089.00'));
  const edited = after.find((l) => l.text === '9.5');
  assert.ok(Math.abs(edited.x + edited.length - (cell.x + cell.length)) < 0.1, 'keeps its right edge');
});

test('removes text inside a shared group from one page only', async () => {
  const inner = await makeTable();
  const doc = await PDFDocument.create();
  const [group] = await doc.embedPdf(await inner.save());
  for (let i = 0; i < 2; i++) doc.addPage([320, 200]).drawPage(group);
  const bytes = await doc.save();
  const { lines } = await linesOf(bytes);
  const { bytes: out, done } = await withoutText(bytes, 0, [target(lines.find((l) => l.text === 'Keyboard'))]);
  assert.deepEqual(done, [true]);
  assert.deepEqual(texts((await linesOf(out)).lines), rows.flat().filter((t) => t !== 'Keyboard'));

  const { bytes: saved } = await apply({
    sources: [bytes],
    pages: [0, 1].map((index) => ({ id: 'p' + index, src: 0, index, rotate: 0 })),
    objects: [{ pageId: 'p0', type: 'erase', x: 0, y: 0, w: 1, h: 1, fill: '#ffffff', target: target(lines.find((l) => l.text === 'Keyboard')) }],
  });
  const pdf = await pdfjs.getDocument({ data: saved.slice(), verbosity: 0 }).promise;
  const has = async (n) => (await (await pdf.getPage(n)).getTextContent()).items.some((t) => t.str === 'Keyboard');
  assert.deepEqual([await has(1), await has(2)], [false, true]);
});

test('letter-spaced and monospaced text stays in one piece', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  page.pushOperators(setCharacterSpacing(5));
  page.drawText('SPACED CAPTION', { x: 20, y: 120, size: 12, font: await doc.embedFont('Helvetica') });
  page.pushOperators(setCharacterSpacing(0));
  page.drawText('total = price * 12', { x: 20, y: 60, size: 12, font: await doc.embedFont('Courier') });
  const { lines } = await linesOf(await doc.save());
  assert.deepEqual(texts(lines), ['SPACED CAPTION', 'total = price * 12']);
});

test('letters placed one by one read as words', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  const font = await doc.embedFont('Helvetica');
  let x = 20;
  for (const c of 'SPACED CAPTION') {
    if (c !== ' ') page.drawText(c, { x, y: 120, size: 12, font });
    x += font.widthOfTextAtSize(c, 12) + 4;
  }
  const { lines } = await linesOf(await doc.save());
  assert.deepEqual(texts(lines), ['SPACED CAPTION']);
});

test('a word drawn twice for a shadow is one line', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  for (const d of [1, 0]) page.drawText('Shadowed', { x: 20 + d, y: 100 - d, size: 20 });
  const { lines } = await linesOf(await doc.save());
  assert.deepEqual(lines.map((l) => [l.text, l.x]), [['Shadowed', 20]]);
});

test('an edit is saved in the original font, character by character', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont('Times-Bold');
  doc.addPage([300, 100]).drawText('Total 12', { x: 20, y: 50, size: 12, font });
  const bytes = await doc.save();
  const { lines } = await linesOf(bytes);
  const codes = [...'21'].map((c, i) => ({ code: c.charCodeAt(0), at: i * 6, w: 6 }));
  const { bytes: out } = await apply({
    sources: [bytes],
    pages: [{ id: 'p', src: 0, index: 0, rotate: 0 }],
    objects: [
      { id: 'e', pageId: 'p', type: 'erase', x: 0, y: 0, w: 1, h: 1, fill: '#ffffff', target: target(lines[0]) },
      { id: 't', pageId: 'p', type: 'text', text: '21', x: 20, y: 40, w: 13, h: 14, size: 12, opacity: 1, from: 'e',
        pieces: [{ x: 0, y: 10, sx: 1, along: 0, text: '21', codes, width: 12, color: '#ff0000', font: 'Helvetica' }] },
    ],
  });
  const after = await linesOf(out);
  assert.deepEqual(texts(after.lines), ['21']);
  const saved = await PDFDocument.load(out);
  const fonts = saved.getPage(0).node.Resources().lookup(PDFName.of('Font')).entries().map(([, ref]) => saved.context.lookup(ref).get(PDFName.of('BaseFont')).toString());
  assert.ok(fonts.every((name) => name === '/Times-Bold'), fonts.join());
});

test('covering words in a scanned picture is reported, even though its hidden text is removed', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 100]);
  page.pushOperators(setTextRenderingMode(3));
  page.drawText('Hidden', { x: 20, y: 50, size: 12 });
  const bytes = await doc.save();
  const { lines, glyphs } = await linesOf(bytes);
  assert.equal(looksOf(lines[0], glyphs).looks[0].hidden, true);
  const { bytes: out, covered } = await apply({
    sources: [bytes],
    pages: [{ id: 'p', src: 0, index: 0, rotate: 0 }],
    objects: [{ id: 'e', pageId: 'p', type: 'erase', patch: true, x: 20, y: 38, w: 40, h: 14, fill: '#ffffff', target: target(lines[0]) }],
  });
  assert.equal(covered, 1);
  assert.equal((await linesOf(out)).lines.length, 0);
});
