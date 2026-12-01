import { imageBytes, mealBytes } from './images.js';
let database, connection;
export function openDB() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('meal-diary', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('meals', { keyPath: 'id' }).createIndex('date', 'date');
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    request.onsuccess = () => { connection = request.result; resolve(connection); };
    request.onerror = () => { database = null; reject(request.error); };
    request.onblocked = () => reject(new Error('Please close other diary tabs, then try again.'));
  });
  return database;
}
async function transaction(store, mode, action) {
  // Once open, start the transaction synchronously, including during pagehide.
  const db = connection || await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = event => reject(event.target.error || tx.error || new Error('Could not save changes.'));
    tx.onabort = () => reject(tx.error || new Error('Could not save changes.'));
  });
}
// Retained for callers that explicitly need raw records; views use scoped queries.
export const allMeals = () => transaction('meals', 'readonly', store => store.getAll());
export const getMeal = id => transaction('meals', 'readonly', store => store.get(id));
export const countMeals = (first, last = first) => transaction('meals', 'readonly', store =>
  first ? store.index('date').count(IDBKeyRange.bound(first, last)) : store.count());

// A cursor lets us drop full photos immediately on thumbnail-only screens.
// IndexedDB has no field projection: only the selected range is materialised.
export async function mealsInRange(first, last = first, fullPhotos = false) {
  const rows = [];
  await transaction('meals', 'readonly', store => {
    const request = store.index('date').openCursor(IDBKeyRange.bound(first, last));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const row = cursor.value;
      if (!fullPhotos) delete row.photo;
      rows.push(row); cursor.continue();
    };
  });
  // Read legacy Blob files one at a time, only for this screen's images.
  for (const row of rows) {
    if (fullPhotos) row.photo = await imageBytes(row.photo);
    row.thumb = await imageBytes(row.thumb);
  }
  return rows;
}
export async function recentDishNames() {
  const names = new Set();
  await transaction('meals', 'readonly', store => {
    const request = store.index('date').openCursor(null, 'prev');
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const name = cursor.value.name;
      if (name) names.add(name);
      if (names.size < 200) cursor.continue();
    };
  });
  return [...names].sort();
}
export async function* mealBatches() {
  let after;
  while (true) {
    let batch = [];
    await transaction('meals', 'readonly', store => {
      const request = store.openCursor(after === undefined ? null : IDBKeyRange.lowerBound(after, true));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        batch.push(cursor.value); after = cursor.primaryKey;
        if (batch.length < 120) cursor.continue();
      };
    });
    if (!batch.length) return;
    const last = batch.length < 120;
    yield batch;
    batch = null;
    if (last) return;
  }
}
export const saveMeal = async (meal, expected) => {
  const row = await mealBytes(meal);
  let stale = false;
  await transaction('meals', 'readwrite', store => {
    if (!expected) return store.put(row);
    const request = store.get(row.id);
    request.onsuccess = () => {
      if (!request.result || request.result.updatedAt !== expected.baseUpdatedAt) stale = true;
      else store.put(row);
    };
  });
  if (stale) throw Object.assign(new Error('The saved meal changed.'), { name: 'StaleDraftError' });
};
export const getMeta = async key => (await transaction('meta', 'readonly', store => store.get(key)))?.value;
export const setMeta = (key, value) => transaction('meta', 'readwrite', store => store.put({ key, value }));
export const deleteMeta = key => transaction('meta', 'readwrite', store => store.delete(key));

// Meal mutations and draft invalidation share a transaction, so an import or
// deletion cannot leave an old edit draft pointing at the affected record.
async function withDraft(action) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['meals', 'meta'], 'readwrite');
    const meta = tx.objectStore('meta'), store = tx.objectStore('meals');
    const request = meta.get('draft');
    let result;
    request.onsuccess = () => {
      try { result = action(store, meta, request.result?.value); }
      catch (error) { tx.abort(); reject(error); }
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = event => reject(event.target.error || tx.error || new Error('Could not save changes.'));
    tx.onabort = () => reject(tx.error || new Error('Could not save changes.'));
  });
}
export const deleteMeal = id => withDraft((store, meta, draft) => {
  store.delete(id);
  if (draft?.target === `edit:${id}`) meta.delete('draft');
});
export const deleteAll = () => withDraft((store, meta, draft) => {
  store.clear(); meta.delete('lastBackupAt');
  if (draft?.target.startsWith('edit:')) meta.delete('draft');
});
export const currentDraft = () => withDraft((store, meta, draft) => {
  const result = { draft, discarded: false };
  if (draft?.target.startsWith('edit:')) {
    const request = store.get(draft.target.slice(5));
    request.onsuccess = () => {
      // Pre-versioned edit drafts cannot establish a safe base either.
      if (!request.result || !draft.baseUpdatedAt || draft.baseUpdatedAt !== request.result.updatedAt) {
        meta.delete('draft'); result.draft = undefined; result.discarded = true;
      }
    };
  }
  return result;
});
export async function mergeMeals(meals) {
  const rows = [];
  for (const meal of meals) rows.push(await mealBytes(meal));
  return withDraft((store, meta, draft) => {
    const counts = { added: 0, updated: 0, skipped: 0 };
    let index = 0;
    function next() {
      if (index >= rows.length) return;
      const meal = rows[index++];
      const request = store.get(meal.id);
      request.onsuccess = () => {
        const old = request.result;
        if (!old || Date.parse(meal.updatedAt) > Date.parse(old.updatedAt)) {
          store.put(meal); counts[old ? 'updated' : 'added']++;
          if (draft?.target === `edit:${meal.id}`) { meta.delete('draft'); counts.draftDiscarded = true; }
        } else counts.skipped++;
        // Overlapping parts see previous writes in this transaction.
        next();
      };
    }
    next(); return counts;
  });
}
