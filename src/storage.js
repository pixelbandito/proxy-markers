// Keeps the user's work in the browser, so a refresh does not lose it.
// Files go into IndexedDB. Settings go into localStorage.
// Every function fails quietly: the app works without storage.

const DATABASE = 'proxies';
const STORE = 'files';
const SETTINGS_KEY = 'proxies.settings';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(mode, action) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** Saves one file under a key, such as 'pdf'. Returns false when the browser refuses. */
export async function saveFile(key, name, bytes) {
  try {
    await withStore('readwrite', (store) => store.put({ name, blob: new Blob([bytes]) }, key));
    return true;
  } catch (error) {
    console.warn('Could not save the file in the browser.', error);
    return false;
  }
}

/** Returns { name, bytes }, or null when there is no saved file. */
export async function loadFile(key) {
  try {
    const saved = await withStore('readonly', (store) => store.get(key));
    if (!saved) return null;
    return { name: saved.name, bytes: new Uint8Array(await saved.blob.arrayBuffer()) };
  } catch (error) {
    console.warn('Could not read the saved file.', error);
    return null;
  }
}

export async function deleteFile(key) {
  try {
    await withStore('readwrite', (store) => store.delete(key));
  } catch (error) {
    console.warn('Could not remove the saved file.', error);
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    console.warn('Could not save the settings.', error);
  }
}

export function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY)) ?? null;
  } catch {
    return null;
  }
}
