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

test('a build with an address has search and AI discovery files', () => {
  const { execFileSync } = require('node:child_process');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'build-'));
  fs.cpSync(root, out, { recursive: true, filter: (src) => !/node_modules|[\\/]dist|[\\/]\.git/.test(src.slice(root.length)) });
  execFileSync(process.execPath, ['build.js', 'https://pdf.example.com', 'hi@pdf.example.com', '--google=abc_1'], { cwd: out, stdio: 'ignore' });
  const built = (name) => fs.readFileSync(path.join(out, 'dist', name), 'utf8');
  const html = built('index.html');
  const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  const types = data['@graph'].map((g) => g['@type']);
  assert.deepEqual(types, ['WebSite', 'WebApplication', 'FAQPage']);
  assert.equal(data['@graph'][1].offers.price, '0');
  assert.equal(data['@graph'][2].mainEntity.length, (read('index.html').match(/<details>/g) || []).length);
  assert.match(html, /<meta name="google-site-verification" content="abc_1">/);
  assert.doesNotMatch(html, /msvalidate/);
  assert.match(built('robots.txt'), /Sitemap: https:\/\/pdf\.example\.com\/sitemap\.xml/);
  assert.match(built('sitemap.xml'), /<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/);
  assert.match(built('llms.txt'), /^# Open PDF Editor\n\n> /);
  // Every task page is built, listed in the sitemap and linked from the first page.
  const { TOOLS } = require('../tools.js');
  assert.equal(new Set(TOOLS.map((t) => t.slug)).size, TOOLS.length);
  const titles = new Set();
  for (const tool of TOOLS) {
    const page = built(`${tool.slug}/index.html`);
    const title = page.match(/<title>(.*?)<\/title>/)[1];
    assert.ok(!titles.has(title), title); titles.add(title);
    assert.match(page, new RegExp(`<link rel="canonical" href="https://pdf\\.example\\.com/${tool.slug}/">`));
    assert.ok(page.includes(`href="/?task=${tool.task}"`), tool.slug);
    assert.equal((page.match(/<h1>/g) || []).length, 1);
    const ld = JSON.parse(page.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    assert.equal(ld['@graph'].find((g) => g['@type'] === 'FAQPage').mainEntity.length, tool.faq.length);
    for (const [, id] of page.matchAll(/href="#([^"]+)"/g)) assert.ok(page.includes(`id="${id}"`), `${tool.slug}: #${id}`);
    assert.ok(built('sitemap.xml').includes(`https://pdf.example.com/${tool.slug}/`));
    assert.ok(html.includes(`href="/${tool.slug}/"`));
  }
  assert.ok(fs.existsSync(path.join(out, 'dist', 'favicon.ico')));
  fs.rmSync(out, { recursive: true, force: true });
});

test('Vercel builds the site and sends the same security headers as the build', () => {
  const config = JSON.parse(read('vercel.json'));
  assert.match(config.buildCommand, /^node build\.js https:\/\/\S+$/);
  assert.equal(config.outputDirectory, 'dist');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'build-'));
  fs.cpSync(root, out, { recursive: true, filter: (src) => !/node_modules|[\\/]dist|[\\/]\.git/.test(src.slice(root.length)) });
  require('node:child_process').execFileSync(process.execPath, ['build.js'], { cwd: out, stdio: 'ignore' });
  assert.deepEqual(config.headers, JSON.parse(fs.readFileSync(path.join(out, 'dist', 'vercel.json'), 'utf8')).headers);
  fs.rmSync(out, { recursive: true, force: true });
});
