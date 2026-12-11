/**
 * m-tv-db: what the phone's TV tab keeps (v3.69.0), in the page's own
 * database (IndexedDB), which stays with the app and holds far more than
 * its other storage: the playlists as they came (each with its name, where
 * it is from, when and its guide address) and each one's guide as read.
 * Used by the page (m-tv-store.js) and by the guide's worker (m-tv-worker.js).
 */
const NAME = 'bm-tv', VERSION = 1;
let opening = null;

export function db () {
  if (opening) return opening;
  opening = new Promise((ok, no) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('playlists')) d.createObjectStore('playlists', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('guides')) d.createObjectStore('guides');
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { opening = null; no(r.error || new Error('the TV storage could not be opened')); };
  });
  return opening;
}

const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export async function get (store, key) { const d = await db(); return done(d.transaction(store).objectStore(store).get(key)); }
export async function put (store, value, key) { const d = await db(); return done(d.transaction(store, 'readwrite').objectStore(store).put(value, key)); }
export async function del (store, key) { const d = await db(); return done(d.transaction(store, 'readwrite').objectStore(store).delete(key)); }
export async function all (store) { const d = await db(); return done(d.transaction(store).objectStore(store).getAll()); }
export async function clear (store) { const d = await db(); return done(d.transaction(store, 'readwrite').objectStore(store).clear()); }
