/* Collects what a web host needs in dist/.
   node build.js https://your-site.example you@your-site.example */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const [address, contact] = process.argv.slice(2);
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
`;
write('index.html', swap(html, marker, '  <link rel="manifest" href="manifest.webmanifest">\n' + (site ? picture(site.href) : '')));
write('privacy.html', swap(read('privacy.html'), '      <!-- contact: build.js adds how to reach you here -->', contact ? `\n      <h2>Contact</h2>\n      <p>Questions about privacy: <a href="mailto:${contact}">${contact}</a></p>` : ''));
write('robots.txt', 'User-agent: *\nAllow: /\n' + (site ? `\nSitemap: ${site.href}sitemap.xml\n` : ''));
if (site) write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${site.href}</loc></url>\n  <url><loc>${site.href}privacy.html</loc></url>\n</urlset>\n`);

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
