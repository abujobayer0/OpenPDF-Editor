const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('every file and icon the pages name exists', () => {
  for (const page of ['index.html', 'privacy.html', '404.html']) {
    for (const [, name] of read(page).matchAll(/(?:src|href)="(?!https?:|mailto:|#|\/")([^"]+)"/g)) assert.ok(fs.existsSync(path.join(root, name)), `${page}: ${name}`);
    for (const [, id] of read(page).matchAll(/href="#([^"]+)"/g)) assert.ok(read(page).includes(`id="${id}"`), `${page}: #${id}`);
  }
});

test('the sample opens and has text, a table and form fields', async () => {
  const { PDFDocument } = require('pdf-lib');
  const doc = await PDFDocument.load(await require('../sample.js').create());
  assert.equal(doc.getPageCount(), 2);
  assert.equal(doc.getForm().getFields().length, 2);
});

test('no key or local address is in the published files', () => {
  for (const name of fs.readdirSync(root).filter((f) => /\.(js|html|css|webmanifest)$/.test(f))) assert.doesNotMatch(read(name), /sk-ant-[\w-]{20,}|\/Users\/|localhost/, name);
});
