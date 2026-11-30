import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('service worker returns fresh responses when cache opening or writing fails', async () => {
  const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  for (const failure of ['open', 'put']) {
    const listeners = new Map();
    let work, response;
    vm.runInNewContext(source, {
      self: { location: { origin: 'https://diary.test' }, addEventListener: (type, handler) => listeners.set(type, handler) },
      caches: {
        open: async () => {
          if (failure === 'open') throw new Error('Cache unavailable');
          return { put: async () => { throw new Error('Storage full'); } };
        },
        match: async () => new Response('stale'),
      },
      fetch: async () => new Response('fresh'), URL, Response, setTimeout, clearTimeout,
    });
    listeners.get('fetch')({ request: new Request('https://diary.test/app.js'), waitUntil: value => { work = value; }, respondWith: value => { response = value; } });
    expect(await (await response).text()).toBe('fresh');
    await work;
  }
});
