const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument, PDFName, PDFDict, PDFStream, PDFHexString, PDFString } = require('pdf-lib');
const { read, write, parseDate } = require('../metadata.js');

const XMP = `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" xmp:CreatorTool="SecretTool">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">SecretTitle</rdf:li></rdf:Alt></dc:title>
<dc:creator><rdf:Seq><rdf:li>SecretAuthor</rdf:li></rdf:Seq></dc:creator>
<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">KeepRights</rdf:li></rdf:Alt></dc:rights>
<pdfaid:part>1</pdfaid:part>
</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

async function makePdf({ info = true, xmp = null, orphan = false } = {}) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.addPage([300, 200]).drawText('Hello');
  if (info) {
    doc.setTitle('SecretTitle');
    doc.setAuthor('SecretAuthor');
    doc.setCreationDate(new Date('2024-01-31T06:00:00Z'));
    doc.context.lookup(doc.context.trailerInfo.Info).set(PDFName.of('Company'), PDFHexString.fromText('SecretCo'));
  }
  if (xmp) {
    const s = doc.context.stream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' });
    doc.catalog.set(PDFName.of('Metadata'), doc.context.register(s));
  }
  if (orphan) doc.context.register(doc.context.obj({ Author: PDFString.of('SecretOldAuthor') }));
  return doc.save();
}

// Every object in the file as text, including decoded strings.
async function dump(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const out = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFStream ? obj.dict : obj;
    if (dict instanceof PDFDict) {
      for (const [k, v] of dict.entries()) out.push(k.toString(), v.decodeText ? v.decodeText() : v.toString());
    }
    if (obj instanceof PDFStream) out.push(Buffer.from(obj.getContents()).toString('utf8'));
  }
  return out.join('\n');
}

test('reads fields, extras and page count', async () => {
  const m = await read(await makePdf());
  assert.equal(m.fields.Title, 'SecretTitle');
  assert.equal(m.fields.CreationDate.toISOString(), '2024-01-31T06:00:00.000Z');
  assert.equal(m.fields.ModDate, null);
  assert.deepEqual(m.extras, ['Company']);
  assert.equal(m.pageCount, 1);
});

test('falls back to XMP when Info is missing', async () => {
  const m = await read(await makePdf({ info: false, xmp: XMP }));
  assert.equal(m.fields.Title, 'SecretTitle');
  assert.equal(m.fields.Author, 'SecretAuthor');
  assert.equal(m.fields.Creator, 'SecretTool');
});

test('edits every field, with unicode, and adds nothing of its own', async () => {
  const changes = {
    Title: 'বাংলা 標題 😀 <&>', Author: 'A', Subject: 'line 1\nline 2', Keywords: 'one, two', Creator: 'C', Producer: 'P',
    CreationDate: new Date('2020-02-03T04:05:06Z'), ModDate: new Date('2021-02-03T04:05:06Z'),
  };
  for (const xmp of [null, XMP]) {
    const m = await read(await write(await makePdf({ xmp }), changes));
    assert.deepEqual(m.fields, changes);
  }
  const untouched = await read(await write(await makePdf(), { Title: 'New' }));
  assert.equal(untouched.fields.Producer, '');
  assert.equal(untouched.fields.Author, 'SecretAuthor');
  assert.equal(untouched.fields.ModDate, null);
});

test('edits XMP in step with Info and keeps unrelated XMP', async () => {
  const text = await dump(await write(await makePdf({ xmp: XMP }), { Title: 'New <Title>', Author: '', Creator: '' }));
  assert.doesNotMatch(text, /SecretTitle|SecretAuthor|SecretTool/);
  assert.match(text, /New &lt;Title/);
  assert.match(text, /KeepRights/);
  assert.match(text, /pdfaid:part>1</);
});

test('unparseable XMP is dropped on edit instead of keeping old values', async () => {
  const text = await dump(await write(await makePdf({ xmp: '<broken SecretTitle' }), { Title: 'New' }));
  assert.doesNotMatch(text, /SecretTitle/);
});

test('wipe leaves no trace anywhere in the file', async () => {
  const out = await write(await makePdf({ xmp: XMP, orphan: true }), {}, { wipe: true });
  assert.doesNotMatch(await dump(out), /Secret|KeepRights|pdf-lib/);
  const m = await read(out);
  assert.ok(Object.values(m.fields).every((v) => !v));
  assert.deepEqual([m.extras, m.hasXmp, m.pageCount], [[], false, 1]);
});

test('wipe followed by new values keeps only the new values', async () => {
  const m = await read(await write(await makePdf({ xmp: XMP }), { Title: 'Only' }, { wipe: true }));
  assert.equal(m.fields.Title, 'Only');
  assert.equal(m.fields.Author, '');
});

test('rejects empty, non-PDF, damaged and encrypted files', async () => {
  const code = (b) => read(b).then(() => 'ok', (e) => e.code);
  const enc = new TextEncoder();
  assert.equal(await code(new Uint8Array()), 'empty');
  assert.equal(await code(enc.encode('hello world')), 'not-pdf');
  assert.equal(await code(enc.encode('%PDF-1.7\ngarbage')), 'damaged');
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.context.trailerInfo.Encrypt = doc.context.obj({ Filter: 'Standard' });
  assert.equal(await code(await doc.save({ useObjectStreams: false })), 'encrypted');
});

test('parses PDF and XMP dates', () => {
  assert.equal(parseDate("D:20240131120000+06'00'").toISOString(), '2024-01-31T06:00:00.000Z');
  assert.equal(parseDate('2024-01-31T12:00:00.123-05:30').toISOString(), '2024-01-31T17:30:00.000Z');
  assert.equal(parseDate('D:2024').toISOString(), '2024-01-01T00:00:00.000Z');
  assert.equal(parseDate('last Tuesday'), null);
  assert.equal(parseDate('D:20241340'), null);
});

async function makeReviewedPdf() {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([300, 200]);
  const { context } = doc;
  const annot = (dict) => context.register(context.obj({ Type: 'Annot', Rect: [10, 10, 50, 50], ...dict }));
  const text = PDFHexString.fromText;
  const note = annot({ Subtype: 'Text', T: text('SecretReviewer'), Contents: text('SecretRemark'), M: PDFString.of('D:20240101') });
  const link = annot({ Subtype: 'Link', A: { S: 'URI', URI: PDFString.of('https://example.com/kept') } });
  const field = annot({ Subtype: 'Widget', FT: 'Tx', T: text('KeptFieldName') });
  await doc.attach(new TextEncoder().encode('SecretPayload'), 'SecretFile.txt', { mimeType: 'text/plain' });
  await doc.flush();
  const clip = context.register(context.obj({ Type: 'Filespec', UF: text('SecretClip.txt'), EF: { F: context.register(context.stream('SecretClipData')) } }));
  const paperclip = annot({ Subtype: 'FileAttachment', FS: clip, T: text('SecretReviewer') });
  page.node.set(PDFName.of('Annots'), context.obj([note, link, field, paperclip]));
  // Like an accessibility tree: a second route to the same objects.
  doc.catalog.set(PDFName.of('StructTreeRoot'), context.register(context.obj({ K: [{ Type: 'OBJR', Obj: note }, { Type: 'OBJR', Obj: paperclip }] })));
  return doc.save();
}

test('finds comments and attachments', async () => {
  const m = await read(await makeReviewedPdf());
  assert.deepEqual(m.comments, { count: 1, names: ['SecretReviewer'] });
  assert.deepEqual(m.attachments.sort(), ['SecretClip.txt', 'SecretFile.txt']);
});

test('keeps comments and attachments unless asked, even when wiping', async () => {
  const m = await read(await write(await makeReviewedPdf(), {}, { wipe: true }));
  assert.equal(m.comments.count, 1);
  assert.equal(m.attachments.length, 2);
});

test('removes only the names from comments', async () => {
  const out = await write(await makeReviewedPdf(), {}, { comments: 'names', attachments: 'remove' });
  const text = await dump(out);
  assert.doesNotMatch(text, /SecretReviewer|D:20240101/);
  assert.match(text, /SecretRemark/);
  assert.match(text, /KeptFieldName/);
  assert.deepEqual((await read(out)).comments, { count: 1, names: [] });
});

test('removes comments and attachments completely, keeping links and form fields', async () => {
  const out = await write(await makeReviewedPdf(), {}, { comments: 'remove', attachments: 'remove' });
  const text = await dump(out);
  assert.doesNotMatch(text, /Secret/);
  assert.match(text, /example\.com\/kept/);
  assert.match(text, /KeptFieldName/);
  const m = await read(out);
  assert.equal(m.comments.count, 0);
  assert.deepEqual(m.attachments, []);
});
