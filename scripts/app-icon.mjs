// The app icon ("into the sun"): the ship flying into a setting sun, in the store
// art's dusk. Drawn once on Android's 108-unit adaptive grid (the launcher shows
// the middle 72, and masks it further to a circle or a squircle), then written at
// every size:
//
//   docs/store-assets/listing/icon-512.png      Play's app icon
//   android/.../mipmap-*/ic_launcher_*.png      the adaptive layers (background,
//                                               foreground, monochrome) and the
//                                               legacy square and round icons
//   public/icons/*.png                          the web build's icons
//
//   node scripts/app-icon.mjs
//
// Needs Playwright's Chromium (npx playwright install chromium); set
// CHROMIUM_PATH to use another Chromium.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const DEFS = `<defs>
  <radialGradient id="glow"><stop offset="0" stop-color="#ffcf8a" stop-opacity="0.95"/><stop offset="1" stop-color="#ff8a3a" stop-opacity="0"/></radialGradient>
  <radialGradient id="halo"><stop offset="0" stop-color="#ffd9a0" stop-opacity="0.55"/><stop offset="1" stop-color="#ffb070" stop-opacity="0"/></radialGradient>
  <linearGradient id="sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd59a"/><stop offset="1" stop-color="#ef7d4a"/></linearGradient>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2340"/><stop offset="1" stop-color="#15121f"/></linearGradient>
</defs>`;

const star = (x, y, r) =>
  `<path d="M${x} ${y - r}L${x + r * 0.25} ${y - r * 0.25}L${x + r} ${y}L${x + r * 0.25} ${y + r * 0.25}L${x} ${y + r}L${x - r * 0.25} ${y + r * 0.25}L${x - r} ${y}L${x - r * 0.25} ${y - r * 0.25}Z" fill="#f6ecdc"/>`;

const BACKGROUND = `<rect width="108" height="108" fill="url(#sky)"/>
  ${star(29, 29, 2.2)}${star(80, 31, 1.6)}<circle cx="78" cy="22" r="0.8" fill="#f6ecdc"/>
  <circle cx="54" cy="56" r="34" fill="url(#halo)"/>
  <circle cx="54" cy="56" r="24" fill="url(#sun)"/>
  <rect x="28" y="62" width="52" height="2.2" fill="#2a2340" opacity="0.9"/>
  <rect x="28" y="68" width="52" height="3" fill="#2a2340" opacity="0.9"/>
  <rect x="28" y="75" width="52" height="3.8" fill="#2a2340" opacity="0.9"/>
  <rect y="80" width="108" height="28" fill="#15121f"/>
  <rect y="79.4" width="108" height="1.2" fill="#ffb878" opacity="0.6"/>`;

// The game's ship from behind: a light face, a shaded face, the engine's flame.
const W = 38;
const H = W * 0.92;
const [TOP, BACK, NOTCH] = [-H * 0.55, H * 0.45, H * 0.3];
const SHIP = `<g transform="translate(54 68)">
  <ellipse cx="0" cy="${BACK + W * 0.16}" rx="${W * 0.42}" ry="${W * 0.06}" fill="#0c0a12" opacity="0.45"/>
  <ellipse cx="0" cy="${NOTCH + W * 0.06}" rx="${W * 0.2}" ry="${W * 0.2}" fill="url(#glow)"/>
  <path d="M${-W * 0.07} ${NOTCH - 1} L0 ${NOTCH + W * 0.2} L${W * 0.07} ${NOTCH - 1} Z" fill="#f0a052"/>
  <path d="M${-W * 0.035} ${NOTCH - 1} L0 ${NOTCH + W * 0.12} L${W * 0.035} ${NOTCH - 1} Z" fill="#ffe2b0"/>
  <path d="M0 ${TOP} L${-W / 2} ${BACK} L0 ${NOTCH} L${W / 2} ${BACK} Z" fill="none" stroke="#17131f" stroke-width="${W * 0.05}" stroke-linejoin="round"/>
  <path d="M0 ${TOP} L${-W / 2} ${BACK} L0 ${NOTCH} Z" fill="#f3ead9"/>
  <path d="M0 ${TOP} L${W / 2} ${BACK} L0 ${NOTCH} Z" fill="#bdb2a1"/>
</g>`;
// Android's themed icon: one colour, the ship's outline only (the system tints it).
const MONO = `<path transform="translate(54 66)" d="M0 ${TOP} L${-W / 2} ${BACK} L0 ${NOTCH} L${W / 2} ${BACK} Z" fill="#fff"/>`;

/** The full 108 grid, or the middle 72 that a launcher shows (for icons with no mask of their own). */
const svg = (body, view = '0 0 108 108') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">${DEFS}${body}</svg>`;
const SHOWN = '18 18 72 72';

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage();

/** Render an SVG to a PNG of `size` px; `mask`: 'square' (rounded corners) or 'circle', cut out of a transparent page. */
async function png(path, markup, size, { mask = null, transparent = false } = {}) {
  const radius = mask === 'circle' ? '50%' : mask === 'square' ? '18%' : '0';
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent"><div id="i" style="width:${size}px;height:${size}px;border-radius:${radius};overflow:hidden">${markup}</div>
     <style>svg{width:100%;height:100%;display:block}</style></body></html>`,
  );
  const file = join(ROOT, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, await page.locator('#i').screenshot({ omitBackground: transparent || mask !== null }));
  console.log(path);
}

const full = svg(BACKGROUND + SHIP, SHOWN);
await png('docs/store-assets/listing/icon-512.png', full, 512);

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENSITIES)) {
  const res = `android/app/src/main/res/mipmap-${d}`;
  await png(`${res}/ic_launcher_background.png`, svg(BACKGROUND), 108 * k);
  await png(`${res}/ic_launcher_foreground.png`, svg(SHIP), 108 * k, { transparent: true });
  await png(`${res}/ic_launcher_monochrome.png`, svg(MONO), 108 * k, { transparent: true });
  await png(`${res}/ic_launcher.png`, full, 48 * k, { mask: 'square' });
  await png(`${res}/ic_launcher_round.png`, full, 48 * k, { mask: 'circle' });
}

await png('public/icons/icon-192.png', full, 192);
await png('public/icons/icon-512.png', full, 512);
await png('public/icons/apple-touch-icon.png', full, 180);
// Maskable: the whole grid, so a browser's mask (up to the middle 80%) never cuts the ship.
await png('public/icons/maskable-512.png', svg(BACKGROUND + SHIP), 512);

await browser.close();
