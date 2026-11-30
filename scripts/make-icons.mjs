import { webkit } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
const svg = await readFile(new URL('../icons/icon.svg', import.meta.url), 'utf8');
const browser = await webkit.launch();
try {
  for (const [name, size, maskable] of [['icon-180', 180, false], ['icon-192', 192, false], ['icon-512', 512, false], ['icon-maskable-512', 512, true]]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const artwork = maskable ? svg.replace('<g id="artwork">', '<g id="artwork" transform="translate(51.2 51.2) scale(0.8)">') : svg;
    await page.setContent(`<html><head><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}svg{display:block;width:100%;height:100%}</style></head><body>${artwork}</body></html>`);
    await writeFile(new URL(`../icons/${name}.png`, import.meta.url), await page.screenshot({ type: 'png' }));
    await page.close();
  }
} finally { await browser.close(); }
