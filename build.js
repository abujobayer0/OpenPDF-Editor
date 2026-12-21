/* Collects what a web host needs in dist/.
   node build.js https://your-site.example you@your-site.example [--google=CODE] [--bing=CODE]
   --google and --bing add the verification codes from Google Search Console and Bing Webmaster Tools. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const option = (name) => (args.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3);
const [address, contact] = args.filter((a) => !a.startsWith('--'));
const verify = { 'google-site-verification': option('google'), 'msvalidate.01': option('bing') };
for (const code of Object.values(verify)) if (code && !/^[\w-]+$/.test(code)) {
  console.error('A verification code can only contain letters, numbers, - and _.');
  process.exit(1);
}
let site = null;
if (address) {
  try { site = new URL(address); } catch { /* reported below */ }
  if (!site || site.protocol !== 'https:' || site.pathname !== '/') {
    console.error('Give the full address of the site, such as https://pdf.example.com');
    process.exit(1);
  }
}
if (contact && !/^[^\s@<>"&]+@[^\s@<>"&]+$/.test(contact)) {
  console.error('The second value must be an email address.');
  process.exit(1);
}

const root = __dirname;
const { TOOLS, render } = require('./tools.js');
const REPO = 'https://github.com/abujobayer0/OpenPDF-Editor';
const AUTHOR = { '@type': 'Person', name: 'Abu Jobayer', url: 'https://github.com/abujobayer0' };
const FEATURES = [
  'Change or delete text already in the PDF, including table cells, in the same font',
  'Sign, fill in forms, highlight, draw and add shapes, pictures and text',
  'Redact areas permanently',
  'Reorder, rotate, delete, add and insert pages; export pages as PDF or PNG',
  'Add page numbers and watermarks',
  'Edit or clear metadata, and remove comments and attached files',
  'Change the metadata of many PDFs at once',
  'Optional AI assistant that edits from plain-language instructions, with every change shown for approval first',
];
const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
// The questions on the page, so search engines and assistants get the same answers visitors see.
const questions = () => [...read('index.html').matchAll(/<details><summary>(.*?)<\/summary><p>(.*?)<\/p><\/details>/g)].map(([, q, a]) => [plain(q), plain(a)]);

// Structured data: what the page is, who made it and that it costs nothing.
function structured(url) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': url + '#site', name: 'Open PDF Editor', url, inLanguage: 'en' },
      {
        '@type': 'WebApplication', '@id': url + '#app', name: 'Open PDF Editor', alternateName: 'Free PDF Editor', url,
        description: 'A free PDF editor that runs in the browser without uploading files: edit text, sign, redact, fill in forms and rearrange pages.',
        applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any, in a web browser', browserRequirements: 'Requires JavaScript',
        isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        image: url + 'icons/share.png', screenshot: url + 'icons/share.png',
        featureList: FEATURES, author: AUTHOR, license: 'https://opensource.org/license/mit', sameAs: [REPO],
      },
      { '@type': 'FAQPage', '@id': url + '#questions', mainEntity: questions().map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    ],
  };
}

// llms.txt: a plain summary that AI assistants can read instead of the full page.
function summary(url) {
  return `# Open PDF Editor

> A free, open-source online PDF editor that runs entirely in the browser. Edit text, sign, redact, fill in forms and reorder pages. Files are never uploaded. No account and no watermark.

Open PDF Editor opens, edits and saves PDFs on the visitor's own device. The only part that goes online is the optional AI assistant, which sends the instruction and the text of the chosen pages to Anthropic using the visitor's own API key, and only when the visitor gives an instruction.

## What it can do

${FEATURES.map((f) => '- ' + f).join('\n')}

## Limits

- Redacted pages are saved as pictures, so their text can no longer be selected.
- Paragraphs don't reflow when edited; each line and table cell is edited separately.
- Password-protected PDFs can't be opened.
- The Sign tool adds a drawn signature, not a certificate-based digital signature.

## Questions

${questions().map(([q, a]) => `### ${q}\n\n${a}`).join('\n\n')}

## Task pages

${TOOLS.map((t) => `- [${t.name}](${url}${t.slug}/): ${t.description}`).join('\n')}

## Links

- [Open the editor](${url})
- [Privacy](${url}privacy.html): what stays on the device and what the AI assistant sends
- [Source code](${REPO}): MIT licence, by Abu Jobayer
`;
}

const out = path.join(root, 'dist');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const write = (name, text) => fs.writeFileSync(path.join(out, name), text);
function swap(text, from, to) {
  if (text.split(from).length !== 2) throw new Error('Expected exactly once: ' + from);
  return text.replace(from, () => to);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);

// Only files the page names are published.
let html = read('index.html');
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
for (const name of [...scripts, 'styles.css', 'manifest.webmanifest', '404.html']) {
  fs.mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
  fs.copyFileSync(path.join(root, name), path.join(out, name));
}
fs.copyFileSync(path.join(root, 'vendor/pdf.worker.min.js'), path.join(out, 'vendor/pdf.worker.min.js'));
for (const name of fs.readdirSync(path.join(root, 'vendor'))) if (name.includes('LICENSE')) fs.copyFileSync(path.join(root, 'vendor', name), path.join(out, 'vendor', name));
fs.cpSync(path.join(root, 'icons'), path.join(out, 'icons'), { recursive: true });
fs.copyFileSync(path.join(root, 'favicon.ico'), path.join(out, 'favicon.ico'));

// Online, only the site's own files may run. The loose version in index.html is there
// because browsers treat files opened with a double-click differently.
const policy = [
  "default-src 'none'", "script-src 'self'", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "font-src 'self' blob: data:", "manifest-src 'self'",
  "connect-src 'self' https://api.anthropic.com", "base-uri 'none'", "form-action 'none'",
].join('; ');
html = html.replace(/(http-equiv="Content-Security-Policy" content=")[^"]+/, (_, start) => start + policy);

const marker = '  <!-- site-url: build.js adds the web address and the sharing picture here -->\n';
const picture = (url) => `  <link rel="canonical" href="${url}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${url}icons/share.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Open PDF Editor: edit a PDF without uploading it">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="alternate" type="text/markdown" href="${url}llms.txt" title="Summary for AI assistants">
  <script type="application/ld+json">${JSON.stringify(structured(url))}</script>
`;
const meta = Object.entries(verify).filter(([, code]) => code).map(([name, code]) => `  <meta name="${name}" content="${code}">\n`).join('');
// One page per task, such as /sign-pdf/, sharing the first page's icons and footer.
const sprite = html.match(/  <svg hidden>[\s\S]*?\n  <\/svg>/)[0];
const footer = html.match(/    <footer class="site-footer">.*<\/footer>/)[0]
  .replace('src="icons/', 'src="/icons/').replace('href="privacy.html"', 'href="/privacy.html"').replace(/href="#(\w+)"/g, 'href="/#$1"');
for (const tool of TOOLS) {
  fs.mkdirSync(path.join(out, tool.slug));
  write(path.join(tool.slug, 'index.html'), render(tool, { sprite, footer, url: site ? site.href : '' }));
}
// The first page links to every task page, so people and search engines can find them.
const toolLinks = `<nav class="tool-links" aria-label="PDF tools">${TOOLS.map((t) => `<a href="/${t.slug}/">${t.name}</a>`).join('')}</nav>`;
html = swap(html, '</nav></footer>', '</nav>' + toolLinks + '</footer>');
write('index.html', swap(html, marker, '  <link rel="manifest" href="manifest.webmanifest">\n' + meta + (site ? picture(site.href) : '')));
write('privacy.html', swap(read('privacy.html'), '      <!-- contact: build.js adds how to reach you here -->', contact ? `\n      <h2>Contact</h2>\n      <p>Questions about privacy: <a href="mailto:${contact}">${contact}</a></p>` : ''));
// Search engines and AI assistants that search the web are all welcome. They are named so
// that the choice is visible; the * group already allows them.
const crawlers = ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Applebot', 'DuckDuckBot'];
write('robots.txt', ['User-agent: *', 'Allow: /', '', ...crawlers.map((bot) => `User-agent: ${bot}`), 'Allow: /', ''].join('\n') + (site ? `\nSitemap: ${site.href}sitemap.xml\n` : ''));
if (site) {
  const today = new Date().toISOString().slice(0, 10);
  const page = (loc) => `  <url><loc>${loc}</loc><lastmod>${today}</lastmod></url>\n`;
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${page(site.href)}${TOOLS.map((t) => page(site.href + t.slug + '/')).join('')}${page(site.href + 'privacy.html')}</urlset>\n`);
  write('llms.txt', summary(site.href));
}

// The same headers for Netlify and Cloudflare Pages (_headers) and for Vercel.
const headers = {
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000',
};
write('_headers', '/*\n' + Object.entries(headers).map(([k, v]) => `  ${k}: ${v}\n`).join(''));
write('vercel.json', JSON.stringify({ headers: [{ source: '/(.*)', headers: Object.entries(headers).map(([key, value]) => ({ key, value })) }] }, null, 2) + '\n');

const size = fs.readdirSync(out, { recursive: true }).map((f) => fs.statSync(path.join(out, f))).filter((s) => s.isFile()).reduce((n, s) => n + s.size, 0);
console.log(`dist/ is ready to upload (${(size / 1048576).toFixed(1)} MB).`);
if (!site) console.log('No address given, so links shared in chats won’t show a picture. Run: node build.js https://your-site.example you@your-site.example');
else if (!contact) console.log('No email given, so the privacy page has no contact.');
