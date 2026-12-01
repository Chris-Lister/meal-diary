import { test as base, expect, webkit, devices } from '@playwright/test';
import { mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import { localDate, weekRange, addDays, monthLabel, shortDate, rangeLabel } from '../dates.js';

const liveURL = process.env.MEALS_BASE_URL;
const origin = liveURL ? new URL(liveURL).origin : `http://127.0.0.1:${process.env.MEALS_TEST_PORT || 8765}`;
const baseURL = liveURL || `${origin}/`;
// WebKit 2388 cannot persist even a trivial Blob in an ephemeral context on this
// Mac. Fresh on-disk profiles exercise real IndexedDB Blobs, as installed Safari does.
const test = base.extend({
  context: async ({}, use, testInfo) => {
    const { defaultBrowserType, ...device } = devices[testInfo.project.name];
    const context = await webkit.launchPersistentContext(testInfo.outputPath('profile'), { ...device, ...(testInfo.project.name === 'iPhone 13' && testInfo.title.startsWith('owner screenshots') ? { viewport: { width: 390, height: 844 } } : {}), baseURL, locale: 'en-GB', timezoneId: testInfo.title.includes('east of UTC') ? 'Pacific/Kiritimati' : testInfo.title.includes('west of UTC') ? 'America/Los_Angeles' : 'Europe/London', headless: true });
    try { await use(context); }
    finally {
      await context.close();
    }
  },
});
async function appScreenshot(page, options) {
  // Playwright 1.65's WebKit screenshotter injects "body {}" in its isolated
  // world to sync animations. Disable only that tool hook for this screenshot.
  // CSP stays fully enforced; no console messages or violations are filtered.
  const delegate = page._connection.toImpl(page).delegate;
  const original = delegate.shouldToggleStyleSheetToSyncAnimations;
  delegate.shouldToggleStyleSheetToSyncAnimations = () => false;
  // A full-page review capture puts the fixed action bar at the end of the
  // document, so it does not obscure a row halfway down the composite image.
  const restore = await page.evaluateHandle(fullPage => {
    document.activeElement?.blur();
    // Invalidate WebKit's paint cache using the existing external stylesheet.
    // This replaces the screenshotter's CSP-blocked inline "body {}" toggle.
    const sheet = document.querySelector('link[rel="stylesheet"]');
    sheet.disabled = true; void document.body.offsetHeight;
    sheet.disabled = false; void document.body.offsetHeight;
    const dock = document.querySelector('.dock');
    const bodyPosition = document.body.style.position;
    const dockPosition = dock?.style.position;
    if (fullPage) { document.body.style.position = 'relative'; if (dock) dock.style.position = 'absolute'; }
    return () => { document.body.style.position = bodyPosition; if (dock) dock.style.position = dockPosition; };
  }, options.fullPage);
  // Give WebKit's fixed-position compositor time to catch up after resizing or
  // temporarily moving the bar for a full-page capture.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.waitForTimeout(150);
  try { await page.screenshot({ ...options, scale: 'css', caret: 'initial' }); }
  finally { await restore.evaluate(fn => fn()); await restore.dispose(); delegate.shouldToggleStyleSheetToSyncAnimations = original; }
}
const problems = new WeakMap();
test.beforeEach(async ({ page, context }) => {
  const errors = [];
  problems.set(page, errors);
  page.on('pageerror', error => errors.push(error.stack || error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push({ message: message.text(), location: message.location() }); });
  context.on('request', request => {
    const url = new URL(request.url());
    if (url.origin !== origin) errors.push(`External request: ${request.url()}`);
  });
  await page.addInitScript(() => {
    window.__violations = [];
    window.__shares = [];
    document.addEventListener('securitypolicyviolation', event => window.__violations.push(`${event.violatedDirective}: ${event.blockedURI}`));
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async data => {
      (window.__shareAttempts ||= []).push(data);
      if (window.__denyShare) throw new DOMException('Activation expired', 'NotAllowedError');
      if (window.__cancelShare) throw new DOMException('Cancelled', 'AbortError');
      const files = [];
      for (const file of data.files || []) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
        const entry = { name: file.name, type: file.type, size: file.size, base64: btoa(binary) };
        if (file.type.startsWith('image/')) {
          const url = URL.createObjectURL(file);
          const img = new Image();
          await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
          entry.width = img.naturalWidth; entry.height = img.naturalHeight;
          URL.revokeObjectURL(url);
        }
        files.push(entry);
      }
      window.__shares.push({ title: data.title, text: data.text, files });
    } });
  });
});
test.afterEach(async ({ page }) => {
  expect(problems.get(page), 'No console errors or requests to another origin').toEqual([]);
  if (!page.isClosed()) expect(await page.evaluate(() => window.__violations || []), 'No CSP violations').toEqual([]);
});
async function start(page) { await page.goto('./'); await expect(page.locator('.calendar-grid .day-cell')).toHaveCount(42); }
async function today(page) { return page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }); }
async function fixture(context, label, colour = '#d58a39') {
  await mkdir('test-output', { recursive: true });
  const page = await context.newPage();
  await page.setViewportSize({ width: 600, height: 420 });
  await page.setContent('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0"><canvas width="600" height="420"></canvas></body></html>');
  await page.evaluate(colour => {
    const c = document.querySelector('canvas').getContext('2d');
    c.fillStyle = '#D1D1D6'; c.fillRect(0, 0, 600, 420);
    c.shadowColor = '#00000020'; c.shadowBlur = 20; c.shadowOffsetY = 12;
    c.fillStyle = '#FFFFFF'; c.beginPath(); c.ellipse(300, 215, 230, 183, 0, 0, Math.PI * 2); c.fill();
    c.shadowBlur = 0; c.shadowOffsetY = 0; c.strokeStyle = '#D1D1D6'; c.lineWidth = 2; c.beginPath(); c.ellipse(300, 215, 194, 153, 0, 0, Math.PI * 2); c.stroke();
    c.fillStyle = colour; c.beginPath(); c.ellipse(265, 221, 132, 109, -.2, 0, Math.PI * 2); c.fill();
    for (let i = 0; i < 45; i++) {
      const x = 183 + (i * 73 % 170), y = 150 + (i * 31 % 130);
      c.fillStyle = i % 3 ? '#e0a253' : '#b6642f'; c.beginPath(); c.ellipse(x, y, 13 + i % 9, 12, i, 0, Math.PI * 2); c.fill();
    }
    for (let i = 0; i < 180; i++) {
      const x = 356 + (i * 29 % 82), y = 139 + (i * 53 % 145);
      c.fillStyle = i % 4 ? '#f8eed1' : '#e4d5b0'; c.beginPath(); c.ellipse(x, y, 2, 5, i, 0, Math.PI * 2); c.fill();
    }
    for (let i = 0; i < 25; i++) { c.fillStyle = i % 2 ? '#5c773e' : '#3c6336'; c.beginPath(); c.ellipse(199 + (i * 43 % 134), 167 + (i * 23 % 109), 8, 3, i, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = '#b4bc72'; c.beginPath(); c.arc(194, 119, 28, 0, Math.PI * 2); c.fill(); c.fillStyle = '#d9df9f'; c.beginPath(); c.arc(194, 119, 23, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffffff70'; c.fillRect(42, 70, 4, 280); c.fillRect(548, 70, 6, 280);
  }, colour);
  const path = `test-output/fixture-${label}.jpg`;
  await page.screenshot({ path, type: 'jpeg', quality: 90, scale: 'css' });
  await page.close(); return path;
}
async function addMeal(page, { date, name, score, comment = '', slot = 'Dinner', photo }) {
  await page.goto(`./#/meal/new/${date}`);
  await expect(page.getByRole('heading', { name: 'Add a meal' })).toBeVisible();
  if (photo) { await page.locator('#take-photo').setInputFiles(photo); await expect(page.getByAltText('Meal photo preview')).toBeVisible(); await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled(); }
  await page.getByRole('button', { name: slot, exact: true }).click();
  await page.getByLabel('Dish name', { exact: true }).fill(name);
  if (score) await page.getByRole('button', { name: `${score} ${score === 1 ? 'star' : 'stars'}`, exact: true }).click();
  await page.getByLabel('Comment', { exact: true }).fill(comment);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: `Edit ${name}` })).toBeVisible();
}
async function exported(page) {
  await page.goto('./#/backup');
  await page.evaluate(() => { window.__shares = []; });
  await page.getByRole('button', { name: 'Export backup', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__shares.length)).toBeGreaterThan(0);
  const result = await page.evaluate(() => window.__shares.at(-1).files[0]);
  return Buffer.from(result.base64, 'base64');
}
async function seed(page, photos, date) {
  const firstDay = addDays(date, -6);
  const names = ["Shepherd's pie", 'Leek and potato soup', 'Salmon with new potatoes', 'Roast chicken', 'Lasagne', 'Thai green curry', 'Sausage casserole', 'Jacket potato with beans'];
  const comments = ['Nice crispy top.', 'A bit thin.', 'Fish cooked just right.', 'Good gravy.', '', 'A bit too spicy.', 'Plenty of veg.', 'Could do with more beans.'];
  const scores = [5, 2, 4, 5, 0, 3, 4, 3];
  const mealSlots = ['dinner', 'lunch', 'dinner', 'dinner', 'dinner', 'dinner', 'dinner', 'lunch'];
  const offsets = [0, 0, 1, 2, 3, 4, 5, 6];
  const data = { app: 'meal-diary', version: 1, exportedAt: new Date().toISOString(), meals: [] };
  for (let i = 0; i < names.length; i++) {
    const photo = `data:image/jpeg;base64,${(await readFile(photos[i % photos.length])).toString('base64')}`;
    data.meals.push({ id: crypto.randomUUID(), date: addDays(firstDay, offsets[i]), slot: mealSlots[i], name: names[i], stars: scores[i], comment: comments[i], photo, thumb: photo, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  }
  await page.goto('./#/backup');
  await page.getByLabel('Import backup', { exact: true }).setInputFiles({ name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('.import-summary')).toHaveText('Added 8 meals, updated 0, skipped 0');
  return { firstDay, data };
}

test('month loads locally, Monday first, with local today marked', async ({ page }) => {
  await start(page);
  const date = await today(page);
  await expect(page.getByRole('heading', { name: monthLabel(date) })).toBeVisible();
  await expect(page.locator('.weekdays span').first()).toHaveText('Mon');
  await expect(page.locator('[aria-current="date"]')).toHaveAttribute('data-date', date);
  await expect(page.locator('.calendar-grid .day-cell').first()).toHaveAttribute('data-date', weekRange(`${date.slice(0, 7)}-01`)[0]);
  await page.getByRole('button', { name: 'Previous month', exact: true }).click();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('heading', { name: monthLabel(date) })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('native palette replaces the old page colours in light and dark mode', async ({ page }) => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  expect(css).not.toMatch(/#faf7f2|#f3ece3|#efe7dc|#c2552e|#a64324|#b84f36|terracotta|cream|beige/i);
  await start(page);
  for (const [scheme, background, surface, accent, text, emptyStar] of [
    ['light', 'rgb(242, 242, 247)', 'rgb(255, 255, 255)', 'rgb(0, 95, 204)', 'rgb(0, 0, 0)', 'rgb(118, 118, 123)'],
    ['dark', 'rgb(0, 0, 0)', 'rgb(28, 28, 30)', 'rgb(0, 104, 217)', 'rgb(255, 255, 255)', 'rgb(152, 152, 159)'],
  ]) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.goto('./#/');
    await expect(page.locator('body')).toHaveCSS('background-color', background);
    expect(['rgb(250, 247, 242)', 'rgb(243, 236, 227)', 'rgb(239, 231, 220)']).not.toContain(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor));
    await expect(page.locator('body')).toHaveCSS('color', text);
    await expect(page.locator('.calendar-card')).toHaveCSS('background-color', surface);
    await expect(page.locator('.is-today .day-number')).toHaveCSS('background-color', accent);
    await expect(page.locator('h1')).toHaveCSS('font-size', '34px');
    await expect(page.locator('.eyebrow, .plate-mark')).toHaveCount(0);
    await page.getByRole('button', { name: "Add today's meal", exact: true }).click();
    await expect(page.locator('.score-button').first()).toHaveCSS('color', emptyStar);
    await page.getByRole('button', { name: '3 stars', exact: true }).click();
    await expect(page.locator('.score-button.selected').first()).toHaveCSS('color', scheme === 'light' ? 'rgb(156, 87, 0)' : 'rgb(255, 179, 64)');
    await expect(page.locator('.primary')).toHaveCSS('background-color', accent);
    await expect(page.locator('.primary')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await page.getByRole('button', { name: '‹ Back', exact: true }).click();
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(page.locator('.calendar-grid')).toBeVisible();
  }
});

test('main flow: photo meals, count, edit, delete, history and reload', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `flow-${testInfo.project.name}`);
  await start(page); const date = await today(page);
  await page.locator(`[data-date="${date}"]`).click();
  await page.getByRole('button', { name: /Add a meal/ }).click();
  await page.getByLabel('Date', { exact: true }).fill(addDays(date, 1));
  await expect(page.locator('.date-display')).toHaveText(shortDate(addDays(date, 1)));
  await page.getByLabel('Date', { exact: true }).fill(date);
  await page.locator('#take-photo').setInputFiles(photo);
  await expect(page.getByAltText('Meal photo preview')).toBeVisible();
  await page.getByLabel('Dish name').fill('Chicken curry');
  await page.getByRole('button', { name: '5 stars', exact: true }).click();
  await page.getByLabel('Comment').fill('Lovely sauce, more please');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Chicken curry' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Chicken curry', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '‹ Back', exact: true }).click();
  await expect(page.locator(`[data-date="${date}"] img`)).toBeVisible();
  await addMeal(page, { date, name: 'Fish pie', score: 2, slot: 'Lunch', photo });
  await page.goto('./#/');
  await expect(page.locator(`[data-date="${date}"] .meal-count`)).toHaveText('2');
  await page.locator(`[data-date="${date}"]`).click();
  await page.getByRole('button', { name: 'Edit Chicken curry' }).click();
  await page.getByRole('button', { name: '4 stars', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Chicken curry' }).getByLabel('4 out of 5 stars')).toBeVisible();
  await page.getByRole('button', { name: 'Edit Fish pie' }).click();
  await page.getByRole('button', { name: 'Delete meal', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete meal', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/day/${date}$`));
  await expect(page.getByRole('button', { name: 'Edit Chicken curry' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Fish pie' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit Chicken curry' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Chicken curry', exact: true })).toBeVisible();
});

test('shares JPEG pictures and grouped text; cancelled sharing is silent', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `share-${testInfo.project.name}`);
  await start(page); const date = await today(page);
  await addMeal(page, { date, name: 'Chicken curry', score: 5, photo, comment: 'Loved it, more please' });
  await addMeal(page, { date, name: 'Fish pie', score: 2, slot: 'Lunch', comment: 'A bit dry' });
  await page.goto('./#/send');
  await page.getByLabel('Note for Paola').fill('Thank you Paola!');
  await page.getByRole('button', { name: 'Share as picture', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(1);
  let share = await page.evaluate(() => window.__shares[0]);
  expect(share.files[0].type).toBe('image/jpeg'); expect(share.files[0].width).toBe(1080);
  await page.getByRole('button', { name: 'Share as text', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(2);
  share = await page.evaluate(() => window.__shares[1]);
  for (const value of ['Chicken curry', '★', 'Good', 'Not so good', 'Thank you Paola!']) expect(share.text).toContain(value);
  await page.getByLabel('Include Fish pie').uncheck();
  await page.getByRole('button', { name: 'Share as text', exact: true }).click();
  expect(await page.evaluate(() => window.__shares.at(-1).text)).not.toContain('Fish pie');
  await page.evaluate(() => { window.__cancelShare = true; });
  await page.getByRole('button', { name: 'Share as text', exact: true }).click();
  expect(await page.evaluate(() => window.__shares.length)).toBe(3);
  await page.getByRole('button', { name: 'Last week', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No meals in these dates yet' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share as picture', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Share as text', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Choose dates', exact: true }).click();
  await page.getByLabel('From', { exact: true }).fill(date);
  await page.getByLabel('To', { exact: true }).fill(date);
  await expect(page.locator('.date-range .date-display')).toHaveText([shortDate(date), shortDate(date)]);
  await expect(page.getByRole('button', { name: 'Share as text', exact: true })).toBeEnabled();
  await page.getByLabel('From', { exact: true }).fill(addDays(date, 1));
  await expect(page.getByRole('button', { name: 'Share as text', exact: true })).toBeDisabled();
  await expect(page.getByText('Choose a start date on or before the end date.')).toBeVisible();
});

test('backup round trip restores photos and merges by updatedAt', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `backup-${testInfo.project.name}`);
  await start(page); const date = await today(page);
  await addMeal(page, { date, name: 'Chicken curry', score: 5, photo });
  const backup = await exported(page);
  const data = JSON.parse(backup.toString());
  expect(data.app).toBe('meal-diary'); expect(data.meals[0].photo).toMatch(/^data:image\/jpeg;base64,/);
  await expect(page.locator('.backup-stats')).not.toContainText('Never');
  await page.getByRole('button', { name: 'Delete all meals', exact: true }).click();
  await page.getByRole('button', { name: 'Delete everything', exact: true }).click();
  await expect(page.locator('.backup-stats')).toContainText('Never');
  await page.getByLabel('Import backup', { exact: true }).setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: backup });
  await expect(page.locator('.import-summary')).toHaveText('Added 1 meals, updated 0, skipped 0');
  const restored = JSON.parse((await exported(page)).toString());
  expect(restored.meals[0].photo).toBe(data.meals[0].photo);
  expect(restored.meals[0].thumb).toBe(data.meals[0].thumb);
  await page.getByLabel('Import backup', { exact: true }).setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: backup });
  await expect(page.locator('.import-summary')).toHaveText('Added 0 meals, updated 0, skipped 1');
  data.meals[0].updatedAt = new Date(Date.parse(data.meals[0].updatedAt) + 1000).toISOString();
  data.meals[0].comment = 'Updated from backup';
  await page.getByLabel('Import backup', { exact: true }).setInputFiles({ name: 'newer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('.import-summary')).toHaveText('Added 0 meals, updated 1, skipped 0');
  await page.goto(`./#/day/${date}`);
  await expect(page.getByRole('img', { name: 'Chicken curry', exact: true })).toBeVisible();
  await expect(page.getByText('Updated from backup')).toBeVisible();
});

test('untrusted backups are rejected atomically and user text stays text', async ({ page }) => {
  await start(page); const date = await today(page);
  await addMeal(page, { date, name: '<img src=x onerror=alert(1)>', score: 3, comment: '<script>bad()</script>' });
  const data = JSON.parse((await exported(page)).toString());
  const corruptions = [
    row => { row.photo = 'data:image/svg+xml;base64,PHN2Zz4='; },
    row => { row.stars = 6; },
    row => { row.date = '2026-02-30'; },
    row => { row.name = 'x'.repeat(81); },
    row => { row.comment = 123; },
    row => { row.extra = true; },
    row => { row.photo = 'data:image/jpeg;base64,SGVsbG8='; },
    row => { row.updatedAt = 'yesterday'; },
  ];
  for (const mutate of corruptions) {
    const bad = structuredClone(data); mutate(bad.meals[0]);
    await page.getByLabel('Import backup', { exact: true }).setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
    await expect(page.locator('.import-summary')).toHaveText('This is not a valid meals backup. No meals were changed.');
  }
  await page.goto(`./#/day/${date}`);
  await expect(page.locator('.dish-name')).toHaveText('<img src=x onerror=alert(1)>');
  await expect(page.locator('.comment')).toHaveText('<script>bad()</script>');
  await expect(page.locator('.meal-card img')).toHaveCount(0);
});

test('offline reload works after the app shell is installed', async ({ page, context }) => {
  await start(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.calendar-grid .day-cell')).toHaveCount(42);
  await page.getByRole('button', { name: /Add today's meal/ }).click();
  await page.getByLabel('Dish name').fill('Offline supper');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Offline supper' })).toBeVisible();
  await context.setOffline(false);
});

test('Monday weeks and month edges use local dates, including DST and Sunday', async ({ page }) => {
  await start(page);
  const result = await page.evaluate(async () => {
    const d = await import('./dates.js');
    return { sunday: d.weekRange('2026-11-29'), monday: d.weekRange('2026-11-30'), leap: d.addDays('2028-02-28', 1), year: d.addDays('2026-12-31', 1), dst: d.addDays('2026-03-29', 1), range: d.rangeLabel('2026-11-23', '2026-11-29'), valid: d.validDate('2026-02-29'), local: d.localDate(new Date(2026, 10, 30, 0, 5)) };
  });
  expect(result).toEqual({ sunday: ['2026-11-23', '2026-11-29'], monday: ['2026-11-30', '2026-12-06'], leap: '2028-02-29', year: '2027-01-01', dst: '2026-03-30', range: 'Mon 23 – Sun 29 Nov', valid: false, local: '2026-11-30' });
});

for (const scheme of ['light', 'dark']) {
  test(`owner screenshots in ${scheme} mode`, async ({ page, context }, testInfo) => {
    const screenDir = `test-output/screens/${testInfo.project.name.replaceAll(' ', '-')}`;
    await mkdir(screenDir, { recursive: true });
    await mkdir('test-output/screens', { recursive: true });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const photos = [];
    for (const [i, colour] of ['#b58b50', '#8f984e', '#ef9d86', '#bb7943', '#b84f36', '#77944f', '#734737', '#d8ad59'].entries()) photos.push(await fixture(context, `screens-${scheme}-${i}`, colour));
    await start(page); const date = await today(page);
    const { firstDay, data } = await seed(page, photos, date);
    expect(data.meals.every(meal => meal.date >= addDays(date, -6) && meal.date <= date)).toBe(true);
    expect(new Set(data.meals.map(meal => meal.date)).size).toBe(7);
    // Reload between views to reset WebKit's full-page screenshot compositor.
    const fillForCapture = (selector, value) => page.locator(selector).evaluate((el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
    const capture = async name => {
      await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
      await page.locator('#toast').evaluate(element => { element.hidden = true; });
      await appScreenshot(page, { path: `${screenDir}/${name}-viewport-${scheme}.png`, fullPage: false });
      await appScreenshot(page, { path: `${screenDir}/${name}-${scheme}.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow').toBe(true);
    };
    await page.goto('./#/'); await page.reload(); await expect(page.locator('.cell-photo').first()).toBeVisible(); await capture('01-month');
    await page.goto(`./#/day/${firstDay}`); await page.reload(); await expect(page.locator('.meal-photo').first()).toBeVisible(); await capture('02-day');
    await page.goto(`./#/meal/new/${date}`); await page.reload();
    await page.locator('#take-photo').setInputFiles(photos[0]); await expect(page.getByAltText('Meal photo preview')).toBeVisible();
    await page.getByRole('button', { name: 'Dinner', exact: true }).evaluate(el => el.click());
    await fillForCapture('#meal-name', "Shepherd's pie"); await page.getByRole('button', { name: '5 stars', exact: true }).evaluate(el => el.click());
    await fillForCapture('#meal-comment', 'Nice crispy top.');
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture('03-add-meal');
    await page.getByRole('button', { name: '‹ Back', exact: true }).click();
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(page.locator('#meal-form')).toHaveCount(0);
    await page.goto('./#/send'); await page.reload();
    await page.getByRole('button', { name: 'Choose dates', exact: true }).evaluate(el => el.click());
    await fillForCapture('#from-date', firstDay);
    await fillForCapture('#to-date', date);
    await expect(page.locator('.share-row')).toHaveCount(8);
    await fillForCapture('#paola-note', 'Meals from the last seven days.');
    await expect(page.getByRole('button', { name: 'Share as picture', exact: true })).toBeEnabled(); await capture('04-send');
    await page.getByRole('button', { name: 'Share as picture', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(1);
    const summary = await page.evaluate(() => window.__shares[0].files[0]);
    expect(summary.width).toBe(1080);
    await writeFile(`${screenDir}/05-summary-${scheme}.jpg`, Buffer.from(summary.base64, 'base64'));
    if (scheme === 'light') await writeFile('test-output/summary-1.jpg', Buffer.from(summary.base64, 'base64'));
    await page.goto('./#/backup');
    // Hash navigation returns before backup preparation finishes. Reloading
    // during its FileReader work makes WebKit report a blob access-control error
    // from the departing document. Wait for preparation before resetting paint.
    await expect(page.getByRole('button', { name: 'Export backup', exact: true })).toBeEnabled();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Export backup', exact: true })).toBeEnabled(); await capture('06-backup');
  });
}


test('relative URLs work under a hosting sub-path, including offline', async ({ page, context }, testInfo) => {
  const subpath = `test-output/subpath-${testInfo.project.name.replaceAll(' ', '-')}/`;
  await mkdir(subpath, { recursive: true });
  for (const file of ['index.html', 'app.js', 'styles.css', 'db.js', 'dates.js', 'images.js', 'share.js', 'backup.js', 'sw.js', 'manifest.webmanifest', 'icons']) await cp(file, subpath + file, { recursive: true });
  const paths = [];
  page.on('request', request => { if (request.url().startsWith(origin)) paths.push(new URL(request.url()).pathname); });
  await page.goto(`./${subpath}`);
  await expect(page.locator('.day-cell')).toHaveCount(42);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
  });
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(scope).toBe(`${origin}/${subpath}`);
  expect(paths.every(path => path.startsWith(`/${subpath}`))).toBe(true);
  await context.setOffline(true); await page.reload();
  await expect(page.locator('.day-cell')).toHaveCount(42);
  await context.setOffline(false);
});

test('photo object URLs are released on view changes', async ({ page, context }, testInfo) => {
  await page.addInitScript(() => {
    window.__liveURLs = new Set();
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); window.__liveURLs.add(url); return url; };
    URL.revokeObjectURL = url => { window.__liveURLs.delete(url); revoke(url); };
  });
  const photo = await fixture(context, `urls-${testInfo.project.name}`);
  await start(page); const date = await today(page);
  await page.getByRole('button', { name: /Add today's meal/ }).click();
  await page.locator('#take-photo').setInputFiles(photo);
  await expect(page.getByAltText('Meal photo preview')).toBeVisible();
  await page.getByLabel('Dish name').fill('Photo memory');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Photo memory' })).toBeVisible();
  expect(await page.evaluate(() => window.__liveURLs.size)).toBe(1);
  await page.getByRole('button', { name: '‹ Back', exact: true }).click();
  await expect(page.locator('.calendar-grid')).toBeVisible();
  expect(await page.evaluate(() => window.__liveURLs.size)).toBe(1);
  await page.getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export backup', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.__liveURLs.size)).toBe(0);
});

test('large summaries split at ten meals and backup cancellation preserves Never', async ({ page }) => {
  await start(page); const date = await today(page);
  const result = await page.evaluate(async date => {
    const { summaryImages } = await import('./share.js');
    const meals = Array.from({ length: 11 }, (_, i) => ({ date, name: `Meal ${i}`, slot: 'dinner', stars: i % 6, comment: 'A long comment '.repeat(65), createdAt: new Date().toISOString(), photo: null, thumb: null }));
    const files = await summaryImages(meals, date, date, 'Thank you');
    return files.map(file => ({ type: file.type, size: file.size }));
  }, date);
  expect(result).toHaveLength(2); expect(result.every(file => file.type === 'image/jpeg' && file.size > 0)).toBe(true);
  await page.goto('./#/backup');
  await page.evaluate(() => { window.__cancelShare = true; });
  await page.getByRole('button', { name: 'Export backup', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export backup', exact: true })).toBeEnabled();
  await expect(page.locator('.backup-stats')).toContainText('Never');
});

for (const [side, expected] of [['east', '2026-12-01'], ['west', '2026-11-30']]) {
  test(`local dates stay local ${side} of UTC`, async ({ page }) => {
    await start(page);
    const value = await page.evaluate(async () => {
      const { localDate } = await import('./dates.js');
      return localDate(new Date('2026-11-30T18:00:00.000Z'));
    });
    expect(value).toBe(expected);
  });
}

test('file downloads and clipboard work when sharing is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copied = text; } } });
  });
  await start(page); const date = await today(page);
  await addMeal(page, { date, name: 'Simple supper', score: 4 });
  await page.goto('./#/send');
  await page.getByRole('button', { name: 'Share as text', exact: true }).click();
  expect(await page.evaluate(() => window.__copied)).toContain('Simple supper');
  await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible();
  const imageDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Share as picture', exact: true }).click();
  expect((await imageDownload).suggestedFilename()).toMatch(/\.jpg$/);
  await page.goto('./#/backup');
  const backupDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup', exact: true }).click();
  expect((await backupDownload).suggestedFilename()).toBe(`meals-backup-${date}.json`);
  await expect(page.locator('.backup-stats')).not.toContainText('Never');
});

async function seedRows(page, count, date) {
  return page.evaluate(async ({ count, date }) => {
    const { mergeMeals } = await import('./db.js');
    const timestamp = new Date().toISOString();
    const rows = Array.from({ length: count }, (_, i) => ({ id: crypto.randomUUID(), date, slot: 'dinner', name: `Supper ${i + 1}`, stars: i % 6, comment: '', photo: null, thumb: null, createdAt: timestamp, updatedAt: timestamp }));
    await mergeMeals(rows);
    return rows;
  }, { count, date });
}

test('send starts on last week only when this week is empty', async ({ page }) => {
  await start(page); const date = await today(page);
  await page.goto('./#/send');
  await expect(page.getByRole('button', { name: 'This week', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await seedRows(page, 1, weekRange(date, -1)[0]);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Last week', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.range-title')).toHaveText(rangeLabel(...weekRange(date, -1)));
  await expect(page.locator('.share-row')).toHaveCount(1);
  await seedRows(page, 1, date); await page.reload();
  await expect(page.getByRole('button', { name: 'This week', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.range-title')).toHaveText(rangeLabel(...weekRange(date)));
});

test('today advances at midnight and returning to the calendar preserves an open editor', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 30, 23, 59));
  await start(page);
  await expect(page.locator('[aria-current="date"]')).toHaveAttribute('data-date', '2026-11-30');
  await page.clock.setFixedTime(new Date(2026, 11, 1, 0, 1));
  await page.getByRole('button', { name: /Add today's meal/ }).click();
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-01');
  await page.getByLabel('Dish name').fill('Unfinished supper');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByLabel('Dish name')).toHaveValue('Unfinished supper');
  await page.getByRole('button', { name: '‹ Back', exact: true }).click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.locator('.calendar-grid')).toBeVisible();
  await page.clock.setFixedTime(new Date(2027, 0, 1, 0, 1));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  // Browsing a previous month stays there, but today's date is refreshed.
  await expect(page.getByRole('heading', { name: 'November 2026' })).toBeVisible();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.clock.setFixedTime(new Date(2027, 1, 1, 0, 1));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('heading', { name: 'February 2027' })).toBeVisible();
  await expect(page.locator('[aria-current="date"]')).toHaveAttribute('data-date', '2027-02-01');
});

test('backup reminder needs five meals, respects fourteen days and snoozes for seven', async ({ page }) => {
  const now = new Date(2026, 10, 30, 12);
  await page.clock.setFixedTime(now); await start(page);
  await seedRows(page, 4, await today(page)); await page.reload();
  await expect(page.locator('.backup-banner')).toHaveCount(0);
  await seedRows(page, 1, await today(page)); await page.reload();
  await expect(page.locator('.backup-banner')).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await page.reload(); await expect(page.locator('.backup-banner')).toHaveCount(0);
  await page.clock.setFixedTime(new Date(now.getTime() + 7 * 86400000 - 1)); await page.reload();
  await expect(page.locator('.backup-banner')).toHaveCount(0);
  await page.clock.setFixedTime(new Date(now.getTime() + 7 * 86400000)); await page.reload();
  await expect(page.locator('.backup-banner')).toBeVisible();
  await page.evaluate(async () => (await import('./db.js')).setMeta('lastBackupAt', new Date().toISOString()));
  await page.reload(); await expect(page.locator('.backup-banner')).toHaveCount(0);
  await page.clock.setFixedTime(new Date(now.getTime() + 21 * 86400000 - 1)); await page.reload();
  await expect(page.locator('.backup-banner')).toHaveCount(0);
  await page.clock.setFixedTime(new Date(now.getTime() + 21 * 86400000)); await page.reload();
  await expect(page.locator('.backup-banner')).toBeVisible();
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('Unavailable'); }; });
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(page.locator('.backup-banner')).toHaveCount(0);
});

test('expired share activation retries the same picture, text and backup from a tap', async ({ page }) => {
  await start(page); await seedRows(page, 1, await today(page));
  await page.goto('./#/send');
  for (const kind of ['picture', 'text']) {
    await page.evaluate(() => { window.__denyShare = true; window.__shareAttempts = []; });
    await page.getByRole('button', { name: `Share as ${kind}`, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Tap to share', exact: true })).toBeVisible();
    await expect(page.locator('#share-retry button')).toHaveCount(1);
    await page.getByLabel('Note for Paola').fill(`Changed after ${kind} was prepared`);
    await page.evaluate(() => { window.__denyShare = false; });
    await page.getByRole('button', { name: 'Tap to share', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(kind === 'picture' ? 1 : 2);
    expect(await page.evaluate(() => {
      const [first, retry] = window.__shareAttempts;
      return first.text === retry.text && first.title === retry.title && first.files === retry.files;
    })).toBe(true);
    await expect(page.locator('#share-retry')).toBeHidden();
  }
  await page.goto('./#/backup');
  await page.evaluate(() => { window.__denyShare = true; window.__shareAttempts = []; });
  await page.getByRole('button', { name: 'Export backup', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tap to share', exact: true })).toBeVisible();
  await expect(page.locator('.backup-stats')).toContainText('Never');
  // A second activation failure must offer another retry, without marking a backup.
  await page.getByRole('button', { name: 'Tap to share', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tap to share', exact: true })).toBeVisible();
  await expect(page.locator('.backup-stats')).toContainText('Never');
  await page.evaluate(() => { window.__denyShare = false; });
  await page.getByRole('button', { name: 'Tap to share', exact: true }).click();
  await expect(page.locator('.backup-stats')).not.toContainText('Never');
  expect(await page.evaluate(() => window.__shareAttempts.every(data => data.files === window.__shareAttempts[0].files))).toBe(true);
});

test('backup parts share together, restore independently and import together', async ({ page }) => {
  await start(page); const date = await today(page);
  await seedRows(page, 241, date);
  await page.goto('./#/backup');
  await page.getByRole('button', { name: 'Export backup', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(1);
  const files = await page.evaluate(() => window.__shares[0].files);
  expect(files).toHaveLength(3);
  const inputs = files.map((file, i) => {
    expect(file.name).toBe(`meals-backup-${date}-part-${i + 1}-of-3.json`);
    const buffer = Buffer.from(file.base64, 'base64');
    const data = JSON.parse(buffer.toString());
    expect(data.version).toBe(1); expect(data.meals).toHaveLength(i === 2 ? 1 : 120);
    return { name: file.name, mimeType: file.type, buffer };
  });
  await page.evaluate(async () => (await import('./db.js')).deleteAll()); await page.reload();
  // Restore a later part by itself, then all parts (including the overlap).
  await page.getByLabel('Import backup', { exact: true }).setInputFiles(inputs[1]);
  await expect(page.locator('.import-summary')).toHaveText('Added 120 meals, updated 0, skipped 0');
  await page.getByLabel('Import backup', { exact: true }).setInputFiles(inputs);
  await expect(page.locator('.import-summary')).toHaveText('Added 121 meals, updated 0, skipped 120');
  await expect(page.locator('.backup-stats')).toContainText('241');
});

test('multiple imports validate before writing and merge overlapping versions in order', async ({ page }) => {
  await start(page); const rows = await seedRows(page, 1, await today(page));
  const doc = { app: 'meal-diary', version: 1, exportedAt: new Date().toISOString(), meals: rows };
  const newer = structuredClone(doc); newer.meals[0].updatedAt = new Date(Date.parse(rows[0].updatedAt) + 1000).toISOString(); newer.meals[0].comment = 'New version';
  const input = data => ({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await page.evaluate(async () => (await import('./db.js')).deleteAll());
  await page.goto('./#/backup');
  await page.getByLabel('Import backup', { exact: true }).setInputFiles([input(doc), input({ ...doc, version: 99 })]);
  await expect(page.locator('.import-summary')).toContainText('No meals were changed.');
  expect(await page.evaluate(async () => (await (await import('./db.js')).allMeals()).length)).toBe(0);
  await page.getByLabel('Import backup', { exact: true }).setInputFiles([input(doc), input(newer), input(doc)]);
  await expect(page.locator('.import-summary')).toHaveText('Added 1 meals, updated 1, skipped 1');
  expect(await page.evaluate(async () => (await (await import('./db.js')).allMeals())[0].comment)).toBe('New version');
});

test('photos are bounded to 1440 pixels and legacy exports stay importable', async ({ page }) => {
  await start(page);
  const result = await page.evaluate(async () => {
    const { processPhoto, canvasBlob, imageFromBlob } = await import('./images.js');
    const { makeBackup, readBackup } = await import('./backup.js');
    const canvas = document.createElement('canvas'); canvas.width = 2400; canvas.height = 1800;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#af5c32'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const original = await canvasBlob(canvas, 0.95);
    const quality = []; const nativeToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, value) { quality.push(value); return nativeToBlob.call(this, callback, type, value); };
    let processed;
    try { processed = await processPhoto(original); }
    finally { HTMLCanvasElement.prototype.toBlob = nativeToBlob; }
    const full = await imageFromBlob(processed.photo), thumb = await imageFromBlob(processed.thumb);
    const timestamp = new Date().toISOString();
    const meal = { id: crypto.randomUUID(), date: '2026-11-30', slot: 'dinner', name: 'Legacy photo', stars: 3, comment: '', photo: original, thumb: processed.thumb, createdAt: timestamp, updatedAt: timestamp };
    const [file] = await makeBackup([meal]); const [restored] = await readBackup(file); const legacy = await imageFromBlob(restored.photo);
    return { full: [full.naturalWidth, full.naturalHeight], thumb: [thumb.naturalWidth, thumb.naturalHeight], quality, legacy: [legacy.naturalWidth, legacy.naturalHeight], type: restored.photo.type };
  });
  expect(result).toEqual({ full: [1440, 1080], thumb: [360, 360], quality: [0.8, 0.72], legacy: [1440, 1080], type: 'image/jpeg' });
});

test('backup byte limit splits before sixty MiB even below 120 meals', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'iPhone 13', 'Large-file boundary needs one WebKit run');
  test.setTimeout(120000);
  await start(page);
  const result = await page.evaluate(async () => {
    const { makeBackup, readBackup } = await import('./backup.js');
    const { canvasBlob } = await import('./images.js');
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 360;
    const jpeg = await canvasBlob(canvas, 0.8);
    // Valid JPEG with trailing padding exercises the real byte cap without a
    // huge canvas or a test-only limit in the implementation.
    const photo = new Blob([jpeg, new Uint8Array(1024 * 1024 - jpeg.size)], { type: 'image/jpeg' });
    const timestamp = new Date().toISOString();
    const meals = Array.from({ length: 46 }, (_, i) => ({ id: crypto.randomUUID(), date: '2026-11-30', slot: 'dinner', name: `Meal ${i}`, stars: 4, comment: '好'.repeat(1000), photo, thumb: jpeg, createdAt: timestamp, updatedAt: timestamp }));
    const files = await makeBackup(meals);
    const parts = [];
    for (const file of files) parts.push({ size: file.size, count: (await readBackup(file)).length });
    return parts;
  });
  expect(result).toHaveLength(2);
  expect(result.every(part => part.size <= 60 * 1024 * 1024 && part.count <= 120)).toBe(true);
  expect(result.reduce((sum, part) => sum + part.count, 0)).toBe(46);
});

test('draft Back, browser Back and hash links keep edits until Discard', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `draft-${testInfo.project.name}`);
  await start(page); const date = await today(page);
  const back = page.getByRole('button', { name: '‹ Back', exact: true });
  await page.getByRole('button', { name: "Add today's meal", exact: true }).click();
  await back.click(); await expect(page.locator('.calendar-grid')).toBeVisible();
  await page.getByRole('button', { name: "Add today's meal", exact: true }).click();
  await page.getByLabel('Dish name').fill('Keep this draft');
  await page.locator('#choose-photo').setInputFiles(photo);
  await expect(page.getByAltText('Meal photo preview')).toBeVisible();
  const editorURL = page.url();
  for (const navigate of [() => back.click(), () => page.goBack(), () => page.evaluate(() => { location.hash = '#/backup'; })]) {
    await navigate();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Discard this meal?' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(page).toHaveURL(editorURL);
    await expect(page.getByLabel('Dish name')).toHaveValue('Keep this draft');
    await expect(page.getByAltText('Meal photo preview')).toBeVisible();
  }
  await page.goBack();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.locator('.calendar-grid')).toBeVisible();
  expect(await page.evaluate(async () => (await (await import('./db.js')).allMeals()).length)).toBe(0);
  await addMeal(page, { date, name: 'Saved supper', score: 3 });
  await page.getByRole('button', { name: 'Edit Saved supper' }).click();
  await back.click(); await expect(page.locator('.meal-list')).toBeVisible();
  await page.getByRole('button', { name: 'Edit Saved supper' }).click();
  await page.getByLabel('Comment').fill('Unsaved edit');
  await page.evaluate(() => { location.hash = '#/backup'; });
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Backup', exact: true })).toBeVisible();
  expect(await page.evaluate(async () => (await (await import('./db.js')).allMeals())[0].comment)).toBe('');
});

for (const { label, backs, keep, inApp = false } of [
  { label: 'one browser Back + Keep editing', backs: 1, keep: true },
  { label: 'two browser Backs + Keep editing', backs: 2, keep: true },
  { label: 'two browser Backs + Discard', backs: 2, keep: false },
  { label: 'in-app Back + Keep editing', backs: 0, keep: true, inApp: true },
  { label: 'in-app Back + Discard', backs: 0, keep: false, inApp: true },
  { label: 'in-app Back then browser Back + Discard', backs: 1, keep: false, inApp: true },
]) {
  test(`discard sheet: ${label}`, async ({ page }) => {
    await start(page);
    const calendarURL = page.url();
    await page.getByRole('button', { name: "Add today's meal", exact: true }).click();
    await page.getByLabel('Dish name').fill('Unsaved supper');
    const editorURL = page.url();
    if (inApp) await page.getByRole('button', { name: '‹ Back', exact: true }).click();
    for (let i = 0; i < backs; i++) {
      await page.goBack();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page).toHaveURL(editorURL);
    }
    await expect(page.getByRole('heading', { name: 'Discard this meal?' })).toBeVisible();
    await page.getByRole('button', { name: keep ? 'Keep editing' : 'Discard', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page).toHaveURL(keep ? editorURL : calendarURL);
    if (keep) {
      await expect(page.getByLabel('Dish name')).toHaveValue('Unsaved supper');
      // A subsequent Back still targets the calendar after keeping the draft.
      await page.goBack();
      await page.getByRole('button', { name: 'Discard', exact: true }).click();
      await expect(page).toHaveURL(calendarURL);
    }
    await expect(page.locator('.calendar-grid')).toBeVisible();
    expect(await page.evaluate(async () => (await (await import('./db.js')).allMeals()).length)).toBe(0);
  });
}

test('repeated Back discards to the day that opened the editor', async ({ page }) => {
  await start(page);
  const calendarURL = page.url();
  await page.locator(`[data-date="${await today(page)}"]`).click();
  const dayURL = page.url();
  await page.getByRole('button', { name: '+  Add a meal', exact: true }).click();
  await page.getByLabel('Dish name').fill('Unsaved supper');
  const editorURL = page.url();
  for (let i = 0; i < 2; i++) {
    await page.goBack();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page).toHaveURL(editorURL);
  }
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page).toHaveURL(dayURL);
  await expect(page.getByRole('heading', { name: 'No meals yet' })).toBeVisible();
  await page.getByRole('button', { name: '‹ Back', exact: true }).click();
  await expect(page).toHaveURL(calendarURL);
  await expect(page.locator('.calendar-grid')).toBeVisible();
});

test('discard uses the first destination even if a later traversal heads elsewhere', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: "Add today's meal", exact: true }).click();
  await page.getByLabel('Dish name').fill('Unsaved supper');
  const editorURL = page.url();
  await page.evaluate(() => { location.hash = '#/backup'; });
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).toHaveURL(editorURL);
  await page.goBack();
  await expect(page).toHaveURL(editorURL);
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page).toHaveURL(/#\/backup$/);
  await expect(page.getByRole('heading', { name: 'Backup', exact: true })).toBeVisible();
});

test('rapid Save touch taps store once and stay on the day', async ({ page }) => {
  await start(page); const date = await today(page);
  for (const delay of [35, 80, 150, 250]) {
    await page.goto(`./#/day/${date}`);
    await page.getByRole('button', { name: '+  Add a meal', exact: true }).click();
    await page.getByLabel('Dish name').fill(`Rapid ${delay}`);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    const box = await save.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(delay);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(new RegExp(`#/day/${date}$`));
    await expect(page.getByRole('button', { name: `Edit Rapid ${delay}`, exact: true })).toHaveCount(1);
    expect(await page.evaluate(async name => (await (await import('./db.js')).allMeals()).filter(m => m.name === name).length, `Rapid ${delay}`)).toBe(1);
  }
});

test('all share and export actions share one pending guard, including retry and clipboard', async ({ page }) => {
  await start(page); await seedRows(page, 1, await today(page));
  await page.goto('./#/send');
  await page.evaluate(() => {
    window.__calls = 0;
    Object.defineProperty(navigator, 'share', { configurable: true, value: () => { window.__calls++; return new Promise(resolve => { window.__releaseShare = resolve; }); } });
  });
  for (const kind of ['text', 'picture']) {
    const control = page.getByRole('button', { name: `Share as ${kind}`, exact: true });
    await expect(control).toBeEnabled();
    await control.evaluate(el => { el.click(); el.click(); });
    await expect(page.getByRole('button', { name: 'Share as text', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Share as picture', exact: true })).toBeDisabled();
    expect(await page.evaluate(() => window.__calls)).toBe(kind === 'text' ? 1 : 2);
    await page.evaluate(() => window.__releaseShare());
    await expect(control).toBeEnabled();
  }
  await page.goto('./#/backup');
  const exportButton = page.getByRole('button', { name: 'Export backup', exact: true });
  await expect(exportButton).toBeEnabled();
  await exportButton.evaluate(el => { el.click(); el.click(); });
  expect(await page.evaluate(() => window.__calls)).toBe(3);
  await expect(exportButton).toBeDisabled();
  await page.evaluate(() => window.__releaseShare());
  await expect(exportButton).toBeEnabled();
  await page.goto('./#/send');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new DOMException('Retry', 'NotAllowedError'); } });
  });
  await page.getByRole('button', { name: 'Share as text', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tap to share', exact: true })).toBeVisible();
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { configurable: true, value: () => { window.__calls++; return new Promise(resolve => { window.__releaseShare = resolve; }); } }); });
  await page.getByRole('button', { name: 'Tap to share', exact: true }).evaluate(el => { el.click(); el.click(); });
  await expect(page.getByRole('button', { name: 'Share as text', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.__calls)).toBe(4);
  await page.evaluate(() => window.__releaseShare());
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => { window.__calls++; return new Promise(resolve => { window.__releaseShare = resolve; }); } } });
  });
  const text = page.getByRole('button', { name: 'Share as text', exact: true });
  await expect(text).toBeEnabled(); await text.evaluate(el => { el.click(); el.click(); });
  expect(await page.evaluate(() => window.__calls)).toBe(5);
  await page.evaluate(() => window.__releaseShare());
  await expect(text).toBeEnabled();
});

test('empty meals are blocked, each content type enables Save, and subtitle follows date', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `validation-${testInfo.project.name}`);
  await start(page);
  await page.getByRole('button', { name: "Add today's meal", exact: true }).click();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled(); await expect(page.getByText('Add a photo, a name or a score')).toBeVisible();
  await page.getByLabel('Dish name').fill('   '); await expect(save).toBeDisabled();
  await page.locator('#meal-form').evaluate(form => form.requestSubmit());
  expect(await page.evaluate(async () => (await (await import('./db.js')).allMeals()).length)).toBe(0);
  for (const field of ['Dish name', 'Comment']) {
    await page.getByLabel(field, { exact: true }).fill('Something'); await expect(save).toBeEnabled();
    await page.getByLabel(field, { exact: true }).fill(''); await expect(save).toBeDisabled();
  }
  await page.getByRole('button', { name: '1 star', exact: true }).click(); await expect(save).toBeEnabled();
  await page.getByRole('button', { name: '1 star', exact: true }).click(); await expect(save).toBeDisabled();
  await page.locator('#choose-photo').setInputFiles(photo); await expect(save).toBeEnabled();
  await page.getByRole('button', { name: 'Remove', exact: true }).click(); await expect(save).toBeDisabled();
  await page.getByLabel('Comment').fill('Comment alone is enough');
  await page.getByLabel('Date', { exact: true }).fill('2026-12-10');
  await expect(page.locator('.page-header p')).toHaveText('Thu 10 Dec');
  await page.getByLabel('Date', { exact: true }).fill(''); await expect(save).toBeDisabled();
  await expect(page.locator('.page-header p')).toHaveText('Choose date');
  await page.getByLabel('Date', { exact: true }).fill('2026-12-10'); await save.click();
  await expect(page).toHaveURL(/#\/day\/2026-12-10$/);
});

test('calendar uses a later photo below the number and keeps all six rows above actions', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `calendar-${testInfo.project.name}`);
  await page.clock.setFixedTime(new Date(2026, 10, 30, 12));
  await start(page);
  await addMeal(page, { date: '2026-11-28', name: 'Breakfast without photo', slot: 'Breakfast', score: 2 });
  await addMeal(page, { date: '2026-11-28', name: 'Dinner with photo', photo, score: 4 });
  await page.goto('./#/');
  const cell = page.locator('[data-date="2026-11-28"]');
  await expect(cell.locator('img')).toBeVisible();
  await expect(cell.locator('.meal-count')).toHaveText('2');
  const number = await cell.locator('.day-number').boundingBox(), thumb = await cell.locator('img').boundingBox();
  expect(thumb.y).toBeGreaterThanOrEqual(number.y + number.height);
  expect(thumb.width).toBe(34);
  await expect(cell.locator('.day-number')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.month-top').getByRole('button', { name: 'Backup', exact: true })).toBeVisible();
  await expect(page.locator('.dock').getByRole('button', { name: "Add today's meal", exact: true })).toBeVisible();
  await expect(page.locator('.dock').getByRole('button', { name: 'Send to Paola', exact: true })).toBeVisible();
  const dimensions = [testInfo.project.name === 'iPhone SE' ? { width: 320, height: 568 } : { width: 390, height: 664 }];
  if (testInfo.project.name === 'iPhone 13') dimensions.push({ width: 390, height: 844 });
  for (const size of dimensions) {
    await page.setViewportSize(size);
    const layout = await page.evaluate(() => {
      const dock = document.querySelector('.dock').getBoundingClientRect();
      return { dockTop: dock.top, rows: [...document.querySelectorAll('.day-cell')].map(el => { const r = el.getBoundingClientRect(); return { bottom: r.bottom, hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }; }), hintBottom: document.querySelector('.calendar-hint').getBoundingClientRect().bottom };
    });
    for (const row of layout.rows) { expect(row.bottom).toBeLessThanOrEqual(layout.dockTop); expect(row.hit).toBe(true); }
    expect(layout.hintBottom).toBeLessThanOrEqual(layout.dockTop);
  }
  // A fully photographed six-week month fits the tall iPhone 13 viewport.
  // On shorter screens, its own scroll area keeps every date clear of the bar.
  await page.evaluate(async () => {
    const { allMeals, mergeMeals } = await import('./db.js');
    const sample = (await allMeals()).find(meal => meal.photo);
    await mergeMeals([...document.querySelectorAll('.day-cell')].map(cell => ({ ...sample, id: crypto.randomUUID(), date: cell.dataset.date })));
  });
  await page.reload();
  const last = page.locator('.day-cell').last();
  await last.scrollIntoViewIfNeeded();
  const lastBox = await last.boundingBox(), bar = await page.locator('.dock').boundingBox();
  expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(bar.y);
  await expect(last).toBeInViewport();
  if (testInfo.project.name === 'iPhone 13') {
    expect(await page.locator('.calendar-grid').evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
    await expect(page.locator('.day-cell').first()).toBeInViewport();
  }
});

test('picture retains every name and comment line without ellipsis', async ({ page }) => {
  await start(page);
  const result = await page.evaluate(async () => {
    const { summaryImages, summaryText } = await import('./share.js');
    const captures = [], original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) { captures.push({ text, x, y }); return original.call(this, text, x, y); };
    const meal = { date: '2026-11-30', name: 'Name one\nName two\nName three', comment: Array.from({ length: 10 }, (_, i) => `Comment ${i + 1}`).join('\n'), slot: 'dinner', stars: 0 };
    try {
      await summaryImages([meal], meal.date, meal.date, '');
      const exact = captures.splice(0);
      meal.name += '\nName four'; meal.comment += '\nComment eleven';
      await summaryImages([meal], meal.date, meal.date, '');
      return { exact, overflow: captures, text: summaryText([meal], meal.date, meal.date, '') };
    } finally { CanvasRenderingContext2D.prototype.fillText = original; }
  });
  expect(result.exact.filter(v => v.text.startsWith('Name')).map(v => v.text)).toEqual(['Name one', 'Name two', 'Name three']);
  expect(result.exact.filter(v => v.text.startsWith('Comment'))).toHaveLength(10);
  expect(result.exact.some(v => v.text.endsWith('…'))).toBe(false);
  expect(result.overflow.filter(v => v.text.startsWith('Name')).at(-1).text).toBe('Name four');
  expect(result.overflow.filter(v => v.text.startsWith('Comment')).at(-1).text).toBe('Comment eleven');
  expect(result.text).toContain('Name four'); expect(result.text).toContain('Comment eleven');
});

test('enabled text meets AA contrast and fixed bars are opaque in both themes', async ({ page }) => {
  await start(page); const date = await today(page);
  await seedRows(page, 2, date);
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    for (const route of ['/', `/day/${date}`, `/meal/new/${date}`, '/send', '/backup']) {
      await page.goto(`./#${route}`);
      await expect(page.locator('h1')).toBeVisible();
      if (route === '/send') await expect(page.getByRole('button', { name: 'Share as picture', exact: true })).toBeEnabled();
      if (route === '/backup') await expect(page.getByRole('button', { name: 'Export backup', exact: true })).toBeEnabled();
      if (route.includes('/meal/new/')) {
        await page.getByRole('button', { name: '3 stars', exact: true }).click();
        await page.getByLabel('Dish name').fill('Contrast check');
      }
      const failures = await page.evaluate(() => {
        const rgba = value => (value.match(/[\d.]+/g) || []).map(Number);
        const luminance = color => color.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
        const blend = (top, bottom) => top.slice(0, 3).map((v, i) => v * (top[3] ?? 1) + bottom[i] * (1 - (top[3] ?? 1)));
        const background = el => { const bg = rgba(getComputedStyle(el).backgroundColor); return blend(bg, el.parentElement ? background(el.parentElement) : [255, 255, 255]); };
        const failures = [];
        for (const el of document.querySelectorAll('#app *')) {
          if (!el.getClientRects().length || el.closest(':disabled') || el.closest('[aria-hidden="true"]') || ![...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) continue;
          const style = getComputedStyle(el), bg = background(el), fg = blend(rgba(style.color), bg);
          const l = [luminance(bg), luminance(fg)].sort((a, b) => b - a), ratio = (l[0] + .05) / (l[1] + .05);
          const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
          if (ratio < (large ? 3 : 4.5)) failures.push({ text: el.textContent.slice(0, 60), ratio, fg: style.color, bg });
        }
        return failures;
      });
      expect(failures, `${scheme} ${route}`).toEqual([]);
      if (await page.locator('.dock').count()) {
        expect(await page.locator('.dock').evaluate(el => getComputedStyle(el).backgroundColor)).toMatch(/^rgb\(/);
        const gap = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#app')).paddingBottom) - document.querySelector('.dock').getBoundingClientRect().height);
        expect(gap).toBeGreaterThanOrEqual(19);
      }
      if (route.includes('/meal/new/')) {
        await page.getByRole('button', { name: '‹ Back', exact: true }).click();
        await page.getByRole('button', { name: 'Discard', exact: true }).click();
        await expect(page.locator('#meal-form')).toHaveCount(0);
      }
    }
  }
});

async function photosDecode(page) {
  await expect(page.locator('img').first()).toBeVisible();
  await expect.poll(() => page.locator('img').evaluateAll(images => images.length > 0 && images.every(img => img.complete && img.naturalWidth > 0))).toBe(true);
}
async function draftValue(page) {
  return page.evaluate(async () => (await import('./db.js')).getMeta('draft'));
}

test('photo regression: add, move, reopen, reload and edit 15 times', async ({ page, context }, testInfo) => {
  test.setTimeout(240000);
  const photo = await fixture(context, `repeat-${testInfo.project.name}`);
  await start(page);
  for (let i = 0; i < 15; i++) {
    await addMeal(page, { date: '2026-11-30', name: `Photo regression ${i}`, photo });
    await photosDecode(page);
    await page.getByRole('button', { name: `Edit Photo regression ${i}`, exact: true }).click();
    await photosDecode(page);
    await page.getByLabel('Date', { exact: true }).fill('2026-12-01');
    await page.getByLabel('Dish name', { exact: true }).fill(`Moved photo regression ${i}`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.meal-card').last()).toBeVisible(); await photosDecode(page);
    await page.getByRole('button', { name: `Edit Moved photo regression ${i}`, exact: true }).click();
    await photosDecode(page);
    await page.reload(); await photosDecode(page);
    await page.getByLabel('Comment', { exact: true }).fill(`Comment ${i}`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.meal-card').last()).toBeVisible(); await photosDecode(page);
  }
  expect(await page.evaluate(async () => (await (await import('./db.js')).allMeals()).every(meal => [meal.photo, meal.thumb].every(image => image.bytes instanceof ArrayBuffer && image.type === 'image/jpeg')))).toBe(true);
});

test('v2 IndexedDB Blob records display, export unchanged and edit into inline bytes', async ({ page }) => {
  await start(page);
  const original = await page.evaluate(async () => {
    const { openDB } = await import('./db.js');
    const { canvasBlob, processPhoto, toBlob, blobToDataURL } = await import('./images.js');
    const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 420;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#875432'; ctx.fillRect(0, 0, 600, 420);
    const images = await processPhoto(await canvasBlob(canvas, .8));
    const timestamp = new Date().toISOString(), id = crypto.randomUUID();
    const photo = toBlob(images.photo), thumb = toBlob(images.thumb);
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meals', 'readwrite');
      tx.objectStore('meals').put({ id, date: '2026-11-30', slot: 'dinner', name: 'Legacy meal', stars: 4, comment: 'Original', photo, thumb, createdAt: timestamp, updatedAt: timestamp });
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    return { id, photo: await blobToDataURL(photo), thumb: await blobToDataURL(thumb), timestamp };
  });
  await page.goto('./#/day/2026-11-30'); await photosDecode(page);
  const before = JSON.parse((await exported(page)).toString());
  expect(before.version).toBe(1); expect(before.meals[0].photo).toBe(original.photo); expect(before.meals[0].thumb).toBe(original.thumb);
  expect(await page.evaluate(async () => {
    const { getMeal, openDB } = await import('./db.js');
    const meal = (await (await import('./db.js')).allMeals())[0];
    const db = await openDB();
    return { version: db.version, stores: [...db.objectStoreNames], blob: (await getMeal(meal.id)).photo instanceof Blob };
  })).toEqual({ version: 1, stores: ['meals', 'meta'], blob: true });
  await page.goto(`./#/meal/${original.id}`); await photosDecode(page);
  await page.getByLabel('Comment', { exact: true }).fill('Edited legacy feedback');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.meal-card')).toBeVisible(); await photosDecode(page);
  await page.reload(); await photosDecode(page);
  const after = JSON.parse((await exported(page)).toString());
  expect(after.meals[0]).toMatchObject({ id: original.id, photo: original.photo, thumb: original.thumb, comment: 'Edited legacy feedback', createdAt: original.timestamp });
  expect(await page.evaluate(async id => {
    const row = await (await import('./db.js')).getMeal(id);
    return [row.photo, row.thumb].every(value => value.bytes instanceof ArrayBuffer && !(value instanceof Blob));
  }, original.id)).toBe(true);
  await page.getByLabel('Import backup', { exact: true }).setInputFiles({ name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...before, meals: [{ ...before.meals[0], id: crypto.randomUUID() }] })) });
  await expect(page.locator('.import-summary')).toHaveText('Added 1 meals, updated 0, skipped 0');
  expect(await page.evaluate(async () => (await (await import('./db.js')).allMeals()).every(row => row.photo.bytes instanceof ArrayBuffer && row.thumb.bytes instanceof ArrayBuffer))).toBe(true);
});

test('photo error re-reads once and then replaces a failed image with a neutral placeholder', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `retry-${testInfo.project.name}`);
  await start(page); await addMeal(page, { date: '2026-11-30', name: 'Retry photo', photo });
  await photosDecode(page);
  const img = page.locator('.meal-photo'); const oldURL = await img.getAttribute('src');
  await page.evaluate(async () => {
    const { allMeals, saveMeal } = await import('./db.js');
    const { canvasBlob, processPhoto } = await import('./images.js');
    const canvas = document.createElement('canvas'); canvas.width = 200; canvas.height = 100;
    await saveMeal({ ...(await allMeals())[0], ...await processPhoto(await canvasBlob(canvas, .8)) });
  });
  await img.dispatchEvent('error');
  await expect.poll(() => img.getAttribute('src')).not.toBe(oldURL);
  await photosDecode(page);
  expect(await img.evaluate(image => image.naturalWidth)).toBe(200);
  await img.dispatchEvent('error');
  await expect(page.getByRole('img', { name: 'Photo unavailable' })).toBeVisible();
  await expect(page.locator('img')).toHaveCount(0);
});

test('new meal draft reload restores photo, date, slot, name, stars and comment; Save clears it', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `recover-${testInfo.project.name}`);
  await start(page); await page.goto('./#/meal/new/2026-11-30');
  await page.locator('#choose-photo').setInputFiles(photo); await photosDecode(page);
  await page.getByLabel('Dish name', { exact: true }).fill('Unsaved dinner');
  await page.getByLabel('Date', { exact: true }).fill('2026-12-01');
  await page.getByRole('button', { name: 'Lunch', exact: true }).click();
  await page.getByRole('button', { name: '4 stars', exact: true }).click();
  await page.getByLabel('Comment', { exact: true }).fill('Remember this sauce');
  await expect.poll(async () => (await draftValue(page))?.comment).toBe('Remember this sauce');
  expect(await page.evaluate(async () => {
    const draft = await (await import('./db.js')).getMeta('draft');
    return draft.target === 'new:2026-11-30' && draft.photoChanged && [draft.photo, draft.thumb].every(value => value.bytes instanceof ArrayBuffer);
  })).toBe(true);
  await page.reload();
  await expect(page.getByLabel('Dish name', { exact: true })).toHaveValue('Unsaved dinner');
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-01');
  await expect(page.getByRole('button', { name: 'Lunch', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '4 stars', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('Remember this sauce');
  await expect(page.locator('#toast')).toHaveText('Restored your unsaved changes'); await photosDecode(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Unsaved dinner' })).toBeVisible();
  expect(await draftValue(page)).toBeUndefined();
  await page.reload(); expect(await draftValue(page)).toBeUndefined(); await photosDecode(page);
});

test('edit draft survives immediate reload and reload of its discard sheet', async ({ page, context }, testInfo) => {
  const photo = await fixture(context, `edit-recover-${testInfo.project.name}`);
  await start(page); await addMeal(page, { date: '2026-11-30', name: 'Saved dinner', photo, comment: 'Saved feedback' });
  await page.getByRole('button', { name: 'Edit Saved dinner' }).click();
  await page.getByLabel('Dish name', { exact: true }).fill('Unsaved name');
  await page.getByLabel('Comment', { exact: true }).fill('Unsaved edit');
  // Exercise reload before the 400 ms debounce, without waiting for meta.
  await page.reload();
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('Unsaved edit'); await photosDecode(page);
  await page.getByRole('button', { name: '‹ Back', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('Unsaved edit');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: '‹ Back', exact: true }).click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Saved dinner' })).toBeVisible();
  expect(await draftValue(page)).toBeUndefined();
  await page.getByRole('button', { name: 'Edit Saved dinner' }).click();
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('Saved feedback'); await photosDecode(page);
});

test('background flush and month banner Continue / Discard recover or remove the draft', async ({ page }) => {
  await start(page); await page.goto('./#/meal/new/2026-11-30');
  await page.getByLabel('Dish name', { exact: true }).fill('Background draft');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(async () => (await draftValue(page))?.name).toBe('Background draft');
  await page.goto('./?launch=1#/'); await expect(page.locator('.draft-banner')).toContainText('You have an unsaved meal');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByLabel('Dish name', { exact: true })).toHaveValue('Background draft');
  await expect(page.locator('#toast')).toHaveText('Restored your unsaved changes');
  await page.goto('./?launch=2#/');
  await page.locator('.draft-banner').getByRole('button', { name: 'Discard', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await draftValue(page)).name).toBe('Background draft');
  await page.locator('.draft-banner').getByRole('button', { name: 'Discard', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.locator('.draft-banner')).toHaveCount(0); expect(await draftValue(page)).toBeUndefined();
  await page.reload(); await expect(page.locator('.draft-banner')).toHaveCount(0);
});

test('draft restoration and cleanup stay with their editor target', async ({ page }) => {
  await start(page); await addMeal(page, { date: '2026-11-30', name: 'Existing meal', comment: 'Saved comment' });
  const id = await page.evaluate(async () => (await (await import('./db.js')).allMeals())[0].id);
  await page.goto('./#/meal/new/2026-12-01');
  await page.getByLabel('Dish name', { exact: true }).fill('Different unsaved meal');
  await expect.poll(async () => (await draftValue(page))?.name).toBe('Different unsaved meal');
  await page.goto(`./?launch=other#/meal/${id}`);
  await expect(page.getByLabel('Dish name', { exact: true })).toHaveValue('Existing meal');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Existing meal' })).toBeVisible();
  expect((await draftValue(page)).target).toBe('new:2026-12-01');
  await page.goto('./#/');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByLabel('Dish name', { exact: true })).toHaveValue('Different unsaved meal');
});

test('full long comments are drawn and all summary pictures fit 1080 by 8000', async ({ page }) => {
  await start(page);
  const result = await page.evaluate(async () => {
    const { summaryImages } = await import('./share.js');
    const { imageFromBlob } = await import('./images.js');
    const captures = [], original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) { captures.push({ text, x, y, height: this.canvas.height }); return original.call(this, text, x, y); };
    const date = '2026-11-30';
    const meal = { date, createdAt: new Date().toISOString(), name: 'Long name '.repeat(8), slot: 'dinner', stars: 4, comment: 'Long feedback line. '.repeat(45) + ' END_OF_COMMENT' };
    try {
      const ordinary = await summaryImages(Array.from({ length: 11 }, (_, i) => ({ ...meal, name: `Meal ${i}` })), date, date, '');
      const tall = await summaryImages(Array.from({ length: 3 }, (_, i) => ({ ...meal, comment: 'Line\n'.repeat(190) + `END_${i}` })), date, date, '');
      const giant = await summaryImages([{ ...meal, comment: '\n'.repeat(900) + 'LAST_LINE' }], date, date, '');
      const sizes = [];
      for (const file of [...ordinary, ...tall, ...giant]) { const image = await imageFromBlob(file); sizes.push([image.naturalWidth, image.naturalHeight]); }
      return { captures, sizes, ordinary: ordinary.length, tall: tall.length, giant: giant.length };
    } finally { CanvasRenderingContext2D.prototype.fillText = original; }
  });
  expect(result.captures.filter(v => v.text.includes('END_OF_COMMENT'))).toHaveLength(11);
  for (const ending of ['END_0', 'END_1', 'END_2', 'LAST_LINE']) expect(result.captures.some(v => v.text.includes(ending))).toBe(true);
  expect(result.captures.every(v => v.y + 31 <= v.height && !v.text.includes('…'))).toBe(true);
  expect(result.sizes.every(([width, height]) => width === 1080 && height <= 8000)).toBe(true);
  expect(result.ordinary).toBe(2); expect(result.tall).toBe(3); expect(result.giant).toBeGreaterThan(1);
});

const discardedDraftText = 'Your unsaved changes were older than the saved meal, so they were discarded';

test('a newer import clears an edit draft and reopening keeps imported fields and photos', async ({ page }) => {
  await start(page);
  const saved = await page.evaluate(async () => {
    const { saveMeal } = await import('./db.js');
    const { canvasBlob, processPhoto } = await import('./images.js');
    const { makeBackup } = await import('./backup.js');
    const canvas = document.createElement('canvas'); canvas.width = 48; canvas.height = 32;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#aa3311'; ctx.fillRect(0, 0, 48, 32);
    const original = { id: crypto.randomUUID(), date: '2026-11-30', slot: 'dinner', name: 'Original', stars: 2, comment: 'Old comment', ...await processPhoto(await canvasBlob(canvas, .8)), createdAt: '2026-11-01T12:00:00.000Z', updatedAt: '2026-11-01T12:00:00.000Z' };
    await saveMeal(original);
    ctx.fillStyle = '#2266cc'; ctx.fillRect(0, 0, 48, 32);
    const newer = { ...original, date: '2026-12-01', slot: 'lunch', name: 'Imported lunch', stars: 5, comment: 'New imported comment', ...await processPhoto(await canvasBlob(canvas, .8)), updatedAt: '2026-11-02T12:00:00.000Z' };
    const [file] = await makeBackup([newer]);
    return { id: original.id, base: original.updatedAt, backup: await file.text() };
  });
  await page.goto(`./#/meal/${saved.id}`);
  await page.getByLabel('Dish name', { exact: true }).fill('Stale draft');
  await page.getByLabel('Comment', { exact: true }).fill('Stale comment');
  await page.getByLabel('Date', { exact: true }).fill('2026-11-29');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect.poll(async () => (await draftValue(page))?.photoChanged).toBe(true);
  expect((await draftValue(page)).baseUpdatedAt).toBe(saved.base);
  await page.goto('./?relaunch=import#/');
  await expect(page.locator('.draft-banner')).toBeVisible();
  await page.getByRole('button', { name: 'Backup', exact: true }).click();
  await page.getByLabel('Import backup', { exact: true }).setInputFiles({ name: 'newer.json', mimeType: 'application/json', buffer: Buffer.from(saved.backup) });
  await expect(page.locator('.import-summary')).toHaveText('Added 0 meals, updated 1, skipped 0');
  await expect(page.locator('#toast')).toHaveText(discardedDraftText);
  expect(await draftValue(page)).toBeUndefined();
  await page.goto(`./#/meal/${saved.id}`);
  await expect(page.getByLabel('Dish name', { exact: true })).toHaveValue('Imported lunch');
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-01');
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('New imported comment');
  await expect(page.getByRole('button', { name: 'Lunch', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '5 stars', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await photosDecode(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Imported lunch' })).toBeVisible();
  const result = JSON.parse((await exported(page)).toString()).meals[0];
  const imported = JSON.parse(saved.backup).meals[0];
  expect(result).toEqual({ ...imported, updatedAt: result.updatedAt });
});

test('stale or deleted edit drafts are discarded before restoring, including pre-versioned drafts', async ({ page }) => {
  await start(page);
  const [meal] = await seedRows(page, 1, '2026-11-30');
  for (const change of ['updated', 'unversioned', 'deleted']) {
    await page.evaluate(async ({ meal, change }) => {
      const { setMeta, saveMeal, openDB } = await import('./db.js');
      await saveMeal(meal);
      await setMeta('draft', { ...meal, target: `edit:${meal.id}`, baseUpdatedAt: change === 'unversioned' ? undefined : meal.updatedAt, name: 'Stale unsaved name' });
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('meals', 'readwrite'), store = tx.objectStore('meals');
        if (change === 'deleted') store.delete(meal.id);
        else if (change === 'updated') store.put({ ...meal, name: 'Changed elsewhere', updatedAt: new Date(Date.parse(meal.updatedAt) + 1000).toISOString() });
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
      });
    }, { meal, change });
    await page.goto(`./?change=${change}#/meal/${meal.id}`);
    await expect(page.locator('#toast')).toHaveText(discardedDraftText);
    expect(await draftValue(page)).toBeUndefined();
    if (change === 'deleted') await expect(page.getByRole('heading', { name: 'This page is no longer here' })).toBeVisible();
    else await expect(page.getByLabel('Dish name', { exact: true })).toHaveValue(change === 'updated' ? 'Changed elsewhere' : meal.name);
  }
});

test('saving an open edit refuses a changed or deleted base record', async ({ page }) => {
  await start(page);
  const [meal] = await seedRows(page, 1, '2026-11-30');
  for (const change of ['updated', 'deleted']) {
    await page.evaluate(async meal => (await import('./db.js')).saveMeal(meal), meal);
    await page.goto(`./?save=${change}#/meal/${meal.id}`);
    await page.getByLabel('Dish name', { exact: true }).fill('Unsaved overwrite');
    await expect.poll(async () => (await draftValue(page))?.name).toBe('Unsaved overwrite');
    await page.evaluate(async ({ meal, change }) => {
      const { saveMeal, deleteMeal } = await import('./db.js');
      if (change === 'deleted') await deleteMeal(meal.id);
      else await saveMeal({ ...meal, name: 'New saved version', updatedAt: new Date(Date.parse(meal.updatedAt) + 1000).toISOString() });
    }, { meal, change });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('#toast')).toHaveText(discardedDraftText);
    expect(await draftValue(page)).toBeUndefined();
    const stored = await page.evaluate(async id => (await import('./db.js')).getMeal(id), meal.id);
    if (change === 'deleted') expect(stored).toBeUndefined();
    else {
      expect(stored.name).toBe('New saved version');
      await expect(page.getByLabel('Dish name', { exact: true })).toHaveValue('New saved version');
    }
  }
});

test('import and deletion clear only affected edit drafts and preserve new meal drafts', async ({ page }) => {
  await start(page);
  const result = await page.evaluate(async () => {
    const { setMeta, getMeta, saveMeal, mergeMeals, deleteMeal, deleteAll } = await import('./db.js');
    const timestamp = '2026-11-01T12:00:00.000Z';
    const row = { id: crypto.randomUUID(), date: '2026-11-30', slot: 'dinner', name: 'Saved', stars: 3, comment: '', photo: null, thumb: null, createdAt: timestamp, updatedAt: timestamp };
    const draft = { ...row, target: `edit:${row.id}`, baseUpdatedAt: timestamp };
    await saveMeal(row); await setMeta('draft', draft);
    await mergeMeals([row]); const skipped = await getMeta('draft');
    await deleteMeal(crypto.randomUUID()); const unrelated = await getMeta('draft');
    await deleteMeal(row.id); const deleted = await getMeta('draft');
    await saveMeal(row); await setMeta('draft', draft); await deleteAll(); const cleared = await getMeta('draft');
    const fresh = { target: 'new:2026-11-30', name: 'New unsaved meal' };
    await setMeta('draft', fresh); await mergeMeals([row]); const importedNew = await getMeta('draft');
    await deleteMeal(row.id); const deletedNew = await getMeta('draft');
    await deleteAll(); const clearedNew = await getMeta('draft');
    return { skipped, unrelated, deleted, cleared, importedNew, deletedNew, clearedNew, draft, fresh };
  });
  expect(result.skipped).toEqual(result.draft); expect(result.unrelated).toEqual(result.draft);
  expect(result.deleted).toBeUndefined(); expect(result.cleared).toBeUndefined();
  for (const draft of [result.importedNew, result.deletedNew, result.clearedNew]) expect(draft).toEqual(result.fresh);
});

test('400 legacy meals use scoped image reads and export in valid cursor batches', async ({ page }) => {
  test.setTimeout(120000);
  await start(page);
  const seeded = await page.evaluate(async () => {
    const { openDB } = await import('./db.js');
    const { canvasBlob } = await import('./images.js');
    const { localDate, addDays } = await import('./dates.js');
    const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 80;
    const photo = await canvasBlob(canvas, .8);
    canvas.width = canvas.height = 360; const thumb = await canvasBlob(canvas, .72);
    const today = localDate(), timestamp = new Date().toISOString();
    const rows = Array.from({ length: 400 }, (_, i) => ({ id: crypto.randomUUID(), date: addDays(today, -Math.floor(i * 548 / 400)), slot: 'dinner', name: `Recent dish ${i}`, stars: 4, comment: '', photo, thumb, createdAt: timestamp, updatedAt: timestamp }));
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meals', 'readwrite');
      for (const row of rows) tx.objectStore('meals').put(row);
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    return { dates: rows.map(row => row.date), photoSize: photo.size, thumbSize: thumb.size, today };
  });
  expect(seeded.photoSize).not.toBe(seeded.thumbSize);
  await page.addInitScript(() => {
    window.__reads = { cursors: [], getAll: 0, blobs: [], active: 0, maxActive: 0, counts: 0 };
    for (const prototype of [IDBObjectStore.prototype, IDBIndex.prototype]) {
      const openCursor = prototype.openCursor, getAll = prototype.getAll, count = prototype.count;
      prototype.openCursor = function (...args) {
        const request = openCursor.apply(this, args);
        if ((this.objectStore?.name || this.name) === 'meals') {
          const entry = { index: this.objectStore ? this.name : null, first: args[0]?.lower, last: args[0]?.upper, dates: [] };
          window.__reads.cursors.push(entry);
          request.addEventListener('success', () => { if (request.result) entry.dates.push(request.result.value.date); });
        }
        return request;
      };
      prototype.getAll = function (...args) { if ((this.objectStore?.name || this.name) === 'meals') window.__reads.getAll++; return getAll.apply(this, args); };
      prototype.count = function (...args) { window.__reads.counts++; return count.apply(this, args); };
    }
    const arrayBuffer = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      const stats = window.__reads; stats.blobs.push(this.size); stats.active++; stats.maxActive = Math.max(stats.maxActive, stats.active);
      try { return await arrayBuffer.call(this); } finally { stats.active--; }
    };
  });
  async function checkMonth() {
    await expect(page.locator('.day-cell')).toHaveCount(42);
    await photosDecode(page);
    const dates = await page.locator('.day-cell').evaluateAll(cells => cells.map(cell => cell.dataset.date));
    const reads = await page.evaluate(() => window.__reads);
    const expected = seeded.dates.filter(date => date >= dates[0] && date <= dates[41]).sort();
    const cursor = reads.cursors.at(-1);
    expect(cursor).toEqual({ index: 'date', first: dates[0], last: dates[41], dates: expected });
    expect(expected.length).toBeLessThan(40);
    expect(reads.getAll).toBe(0); expect(reads.counts).toBeGreaterThan(0);
    expect(reads.blobs.length).toBeGreaterThan(0);
    expect(reads.blobs.every(size => size === seeded.thumbSize)).toBe(true);
    expect(reads.maxActive).toBe(1);
  }
  await page.reload(); await checkMonth();
  const oldHeading = await page.locator('h1').textContent();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.locator('h1')).not.toHaveText(oldHeading); await checkMonth();
  await page.goto(`./?scope=day#/day/${seeded.today}`);
  await expect(page.locator('.meal-card')).toHaveCount(1); await photosDecode(page);
  let reads = await page.evaluate(() => window.__reads);
  expect(reads.cursors).toEqual([{ index: 'date', first: seeded.today, last: seeded.today, dates: [seeded.today] }]);
  expect(reads.blobs).toEqual([seeded.photoSize, seeded.thumbSize]);
  await page.goto('./?scope=send#/send');
  await expect(page.getByRole('button', { name: 'Share as picture', exact: true })).toBeEnabled();
  reads = await page.evaluate(() => window.__reads);
  expect(reads.cursors).toHaveLength(1); expect(reads.cursors[0].index).toBe('date');
  expect(reads.cursors[0].dates.every(date => date >= weekRange(seeded.today)[0] && date <= weekRange(seeded.today)[1])).toBe(true);
  expect(reads.blobs.every(size => size === seeded.thumbSize)).toBe(true);
  await page.getByRole('button', { name: 'Last week', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Last week', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Share as picture', exact: true })).toBeEnabled();
  reads = await page.evaluate(() => window.__reads);
  expect(reads.cursors).toHaveLength(2);
  expect(reads.cursors[1].dates.every(date => date >= weekRange(seeded.today, -1)[0] && date <= weekRange(seeded.today, -1)[1])).toBe(true);
  expect(reads.blobs.every(size => size === seeded.thumbSize)).toBe(true);
  await page.goto(`./?scope=names#/meal/new/${seeded.today}`);
  await expect(page.locator('#dish-names option')).toHaveCount(200);
  reads = await page.evaluate(() => window.__reads);
  expect(reads.blobs).toEqual([]); expect(reads.getAll).toBe(0);
  expect(reads.cursors[0].dates).toHaveLength(200);
  await page.goto('./?scope=backup#/backup');
  await expect(page.getByRole('button', { name: 'Export backup', exact: true })).toBeEnabled();
  reads = await page.evaluate(() => window.__reads);
  expect(reads.getAll).toBe(0); expect(reads.counts).toBe(1);
  expect(reads.cursors.map(cursor => cursor.dates.length)).toEqual([120, 120, 120, 40]);
  expect(reads.cursors.every(cursor => cursor.index === null)).toBe(true);
  await page.getByRole('button', { name: 'Export backup', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(1);
  const files = await page.evaluate(() => window.__shares[0].files);
  expect(files).toHaveLength(4);
  const ids = new Set();
  for (const [i, file] of files.entries()) {
    expect(file.name).toBe(`meals-backup-${seeded.today}-part-${i + 1}-of-4.json`);
    const data = JSON.parse(Buffer.from(file.base64, 'base64').toString());
    expect(data.version).toBe(1); expect(data.meals).toHaveLength(i === 3 ? 40 : 120);
    for (const row of data.meals) { ids.add(row.id); expect(row.photo).toMatch(/^data:image\/jpeg;base64,/); expect(row.thumb).toMatch(/^data:image\/jpeg;base64,/); }
    const count = await page.evaluate(async file => {
      const { readBackup } = await import('./backup.js');
      return (await readBackup(new File([Uint8Array.from(atob(file.base64), char => char.charCodeAt(0))], file.name, { type: file.type }))).length;
    }, file);
    expect(count).toBe(data.meals.length);
  }
  expect(ids.size).toBe(400);
});
