// Renders PWA PNG icons from apps/web/public/icon.svg using the system Chrome. Run: node scripts/make-icons.mjs
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const svg = readFileSync('apps/web/public/icon.svg', 'utf8');
const inner = svg.replace(/<svg[^>]*>/, '').replace('</svg>', '').replace(/<rect[^>]*\/>/, '');
const targets = [
  ['icon-192.png', 192, false], ['icon-512.png', 512, false],
  ['apple-touch-icon.png', 180, true], ['icon-maskable-512.png', 512, true],
];
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const [name, size, fullBleed] of targets) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  // Full-bleed icons (iOS, maskable) get a square background and the glyph scaled into the safe zone.
  const body = fullBleed
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#17493d"/><g transform="translate(76.8 76.8) scale(.7)">${inner}</g></svg>`
    : svg;
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{width:${size}px;height:${size}px;display:block}</style>${body}`);
  await page.screenshot({ path: `apps/web/public/${name}`, omitBackground: true });
  await page.close();
}
await browser.close();
