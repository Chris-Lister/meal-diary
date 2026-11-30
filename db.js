let database;
export function openDB() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('meal-diary', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('meals', { keyPath: 'id' }).createIndex('date', 'date');
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = null; reject(request.error); };
    request.onblocked = () => reject(new Error('Please close other diary tabs, then try again.'));
  });
  return database;
}
async function transaction(store, mode, action) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = event => reject(event.target.error || tx.error || new Error('Could not save changes.'));
    tx.onabort = () => reject(tx.error || new Error('Could not save changes.'));
  });
}
export const allMeals = () => transaction('meals', 'readonly', store => store.getAll());
export const saveMeal = meal => transaction('meals', 'readwrite', store => store.put(meal));
export const deleteMeal = id => transaction('meals', 'readwrite', store => store.delete(id));
export const getMeta = async key => (await transaction('meta', 'readonly', store => store.get(key)))?.value;
export const setMeta = (key, value) => transaction('meta', 'readwrite', store => store.put({ key, value }));
export async function deleteAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['meals', 'meta'], 'readwrite');
    tx.objectStore('meals').clear();
    tx.objectStore('meta').delete('lastBackupAt');
    tx.oncomplete = resolve;
    tx.onerror = event => reject(event.target.error || tx.error || new Error('Could not save changes.'));
    tx.onabort = () => reject(tx.error);
  });
}
export async function mergeMeals(meals) {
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
