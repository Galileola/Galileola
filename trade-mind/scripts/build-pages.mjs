// Turns the Expo web export (dist/) into the GitHub Pages site at docs/trade/
// (docs/index.html forwards there). The app's JavaScript is inlined into index.html,
// so the page works at https://<user>.github.io/<repo>/trade/. The daily price
// and headline files in docs/trade/data/ and docs/trade/news/ are left untouched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(app, 'dist');
const web = path.join(app, 'web');
const out = path.join(app, '..', 'docs', 'trade');

let html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');

const scripts = [];
html = html.replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g, (_, src) => {
  scripts.push(fs.readFileSync(path.join(dist, src.replace(/^\//, '')), 'utf8').replace(/<\/script/gi, '<\\/script'));
  return '';
});
if (!scripts.length) throw new Error('No bundled script found in dist/index.html. Run `npx expo export --platform web` first.');
html = html.replace('</body>', () => scripts.map((js) => `<script>${js}</script>`).join('\n') + '\n</body>');
html = html.replace(/<link rel="icon"[^>]*>/g, '');

const head = [
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
  '<meta name="description" content="An AI that learns to trade: stock signals with an honest track record." />',
  '<meta name="theme-color" content="#0E1726" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  '<meta name="apple-mobile-web-app-title" content="TRADE MIND" />',
  '<link rel="manifest" href="manifest.webmanifest" />',
  '<link rel="apple-touch-icon" href="apple-touch-icon.png" />',
  '<link rel="icon" type="image/png" href="favicon.png" />',
  '<style>html,body{background:#0E1726;overscroll-behavior:none}</style>',
].join('\n    ');
html = html.replace(/<meta name="viewport"[^>]*>/, '').replace('</head>', () => `    ${head}\n  </head>`);

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), html);
for (const f of fs.readdirSync(web)) fs.copyFileSync(path.join(web, f), path.join(out, f));
console.log(`GitHub Pages site written to ${path.relative(process.cwd(), out) || out} (${Math.round(html.length / 1024)} KB index.html)`);
