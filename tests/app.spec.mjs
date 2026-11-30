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
    const context = await webkit.launchPersistentContext(testInfo.outputPath('profile'), { ...device, baseURL, locale: 'en-GB', headless: true });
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
    const dock = document.querySelector('.dock');
    const bodyPosition = document.body.style.position;
    const dockPosition = dock?.style.position;
    if (fullPage) { document.body.style.position = 'relative'; if (dock) dock.style.position = 'absolute'; }
    return () => { document.body.style.position = bodyPosition; if (dock) dock.style.position = dockPosition; };
  }, options.fullPage);
  try { await page.screenshot({ ...options, caret: 'initial' }); }
  finally { await restore.evaluate(fn => fn()); await restore.dispose(); delegate.shouldToggleStyleSheetToSyncAnimations = original; }
}
const problems = new WeakMap();
test.beforeEach(async ({ page, context }) => {
  const errors = [];
  problems.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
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
async function fixture(browser, label, colour = '#d58a39') {
  await mkdir('test-output', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 600, height: 420 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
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
  await page.screenshot({ path, type: 'jpeg', quality: 90 });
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
    ['light', 'rgb(242, 242, 247)', 'rgb(255, 255, 255)', 'rgb(0, 122, 255)', 'rgb(0, 0, 0)', 'rgb(199, 199, 204)'],
    ['dark', 'rgb(0, 0, 0)', 'rgb(28, 28, 30)', 'rgb(10, 132, 255)', 'rgb(255, 255, 255)', 'rgb(72, 72, 74)'],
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
    await expect(page.locator('.score-button.selected').first()).toHaveCSS('color', 'rgb(255, 149, 0)');
    await expect(page.locator('.primary')).toHaveCSS('background-color', accent);
    await expect(page.locator('.primary')).toHaveCSS('color', 'rgb(255, 255, 255)');
  }
});

test('main flow: photo meals, count, edit, delete, history and reload', async ({ page, browser }, testInfo) => {
  const photo = await fixture(browser, `flow-${testInfo.project.name}`);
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

test('shares JPEG pictures and grouped text; cancelled sharing is silent', async ({ page, browser }, testInfo) => {
  const photo = await fixture(browser, `share-${testInfo.project.name}`);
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

test('backup round trip restores photos and merges by updatedAt', async ({ page, browser }, testInfo) => {
  const photo = await fixture(browser, `backup-${testInfo.project.name}`);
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
  test(`owner screenshots in ${scheme} mode`, async ({ page, browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'iPhone 13', 'Owner screenshots use iPhone 13');
    await mkdir('test-output/screens', { recursive: true });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const photos = [];
    for (const [i, colour] of ['#b58b50', '#8f984e', '#ef9d86', '#bb7943', '#b84f36', '#77944f', '#734737', '#d8ad59'].entries()) photos.push(await fixture(browser, `screens-${scheme}-${i}`, colour));
    await start(page); const date = await today(page);
    const { firstDay, data } = await seed(page, photos, date);
    expect(data.meals.every(meal => meal.date >= addDays(date, -6) && meal.date <= date)).toBe(true);
    expect(new Set(data.meals.map(meal => meal.date)).size).toBe(7);
    const capture = async name => {
      await page.locator('#toast').evaluate(element => { element.hidden = true; });
      await appScreenshot(page, { path: `test-output/screens/${name}-${scheme}.png`, fullPage: true });
      await appScreenshot(page, { path: `test-output/screens/${name}-viewport-${scheme}.png`, fullPage: false });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow').toBe(true);
    };
    await page.goto('./#/'); await expect(page.locator('.cell-photo').first()).toBeVisible(); await capture('01-month');
    await appScreenshot(page, { path: `test-output/screens/01-month-viewport-${scheme}.png`, fullPage: false });
    await page.goto(`./#/day/${firstDay}`); await expect(page.locator('.meal-photo').first()).toBeVisible(); await capture('02-day');
    await page.goto(`./#/meal/new/${date}`);
    await page.locator('#take-photo').setInputFiles(photos[0]); await expect(page.getByAltText('Meal photo preview')).toBeVisible();
    await page.getByRole('button', { name: 'Dinner', exact: true }).click();
    await page.getByLabel('Dish name').fill("Shepherd's pie"); await page.getByRole('button', { name: '5 stars', exact: true }).click();
    await page.getByLabel('Comment').fill('Nice crispy top.');
    await capture('03-add-meal');
    await page.goto('./#/send');
    await page.getByRole('button', { name: 'Choose dates', exact: true }).click();
    await page.getByLabel('From', { exact: true }).fill(firstDay);
    await page.getByLabel('To', { exact: true }).fill(date);
    await expect(page.locator('.share-row')).toHaveCount(8);
    await page.getByLabel('Note for Paola').fill('Meals from the last seven days.');
    await expect(page.getByRole('button', { name: 'Share as picture', exact: true })).toBeEnabled(); await capture('04-send');
    await page.getByRole('button', { name: 'Share as picture', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(1);
    const summary = await page.evaluate(() => window.__shares[0].files[0]);
    expect(summary.width).toBe(1080);
    await writeFile(`test-output/screens/05-summary-${scheme}.jpg`, Buffer.from(summary.base64, 'base64'));
    if (scheme === 'light') await writeFile('test-output/summary-1.jpg', Buffer.from(summary.base64, 'base64'));
    await page.goto('./#/backup'); await expect(page.getByRole('button', { name: 'Export backup', exact: true })).toBeEnabled(); await capture('06-backup');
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

test('photo object URLs are released on view changes', async ({ page, browser }, testInfo) => {
  await page.addInitScript(() => {
    window.__liveURLs = new Set();
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); window.__liveURLs.add(url); return url; };
    URL.revokeObjectURL = url => { window.__liveURLs.delete(url); revoke(url); };
  });
  const photo = await fixture(browser, `urls-${testInfo.project.name}`);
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

test('local dates stay local on both sides of UTC', async ({ browser }) => {
  for (const [timezoneId, expected] of [['Pacific/Kiritimati', '2026-12-01'], ['America/Los_Angeles', '2026-11-30']]) {
    const context = await browser.newContext({ timezoneId });
    try {
      const page = await context.newPage();
      await page.goto(baseURL);
      const value = await page.evaluate(async () => {
        const { localDate } = await import('./dates.js');
        return localDate(new Date('2026-11-30T18:00:00.000Z'));
      });
      expect(value).toBe(expected);
    } finally { await context.close(); }
  }
});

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
