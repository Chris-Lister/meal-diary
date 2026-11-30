import { mealBytes } from './images.js';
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
export const allMeals = () => transaction('meals', 'readonly', store => store.getAll());
export const getMeal = id => transaction('meals', 'readonly', store => store.get(id));
export const saveMeal = async meal => {
  const row = await mealBytes(meal);
  return transaction('meals', 'readwrite', store => store.put(row));
};
export const deleteMeal = id => transaction('meals', 'readwrite', store => store.delete(id));
export const getMeta = async key => (await transaction('meta', 'readonly', store => store.get(key)))?.value;
export const setMeta = (key, value) => transaction('meta', 'readwrite', store => store.put({ key, value }));
export const deleteMeta = key => transaction('meta', 'readwrite', store => store.delete(key));
export async function deleteAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['meals', 'meta'], 'readwrite');
    tx.objectStore('meals').clear();
    tx.objectStore('meta').delete('lastBackupAt');
    tx.objectStore('meta').delete('draft');
    tx.oncomplete = resolve;
    tx.onerror = event => reject(event.target.error || tx.error || new Error('Could not save changes.'));
    tx.onabort = () => reject(tx.error);
  });
}
export async function mergeMeals(meals) {
  meals = await Promise.all(meals.map(mealBytes));
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meals', 'readwrite');
    const store = tx.objectStore('meals');
    const counts = { added: 0, updated: 0, skipped: 0 };
    let index = 0;
    function next() {
      if (index >= meals.length) return;
      const meal = meals[index++];
      const request = store.get(meal.id);
      request.onsuccess = () => {
        try {
          const old = request.result;
          if (!old) { store.put(meal); counts.added++; }
          else if (Date.parse(meal.updatedAt) > Date.parse(old.updatedAt)) { store.put(meal); counts.updated++; }
          else counts.skipped++;
          // Queue the next read after this write so overlapping backup parts
          // see the latest version inside the same atomic transaction.
          next();
        } catch (error) { tx.abort(); reject(error); }
      };
    }
    next();
    tx.oncomplete = () => resolve(counts);
    tx.onerror = event => reject(event.target.error || tx.error || new Error('Could not save changes.'));
    tx.onabort = () => reject(tx.error);
  });
}
