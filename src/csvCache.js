/**
 * csvCache.js — IndexedDB-based data bridge
 *
 * localStorage has a hard ~5MB limit which is easily exceeded by Mozart exports.
 * IndexedDB handles hundreds of MB and is available in all modern browsers.
 *
 * All functions are async (return Promises).
 *
 * Process 1 (main.jsx)       → saveToCache({ cwo, cases, ppm, master })
 * Process 2 (DashboardApp)   → loadFromCache()
 */

const DB_NAME    = 'parq_v2_db';
const DB_VERSION = 1;
const STORE      = 'cache';

const MASTER_KEYS = [
  'assets', 'locations', 'eventTypes', 'problemTypes',
  'priorities', 'serviceCategories', 'frequencyTypes',
];

// ─── Open / create the database ───────────────────────────────────────────────
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = e => reject(e.target.error);
  });
}

// ─── Low-level helpers ────────────────────────────────────────────────────────
function idbGet(db, key) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = e => resolve(e.target.result ?? null);
    req.onerror   = e => reject(e.target.error);
  });
}

function idbPut(db, key, value) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).put(value, key);
    req.onsuccess = () => resolve(true);
    req.onerror   = e => reject(e.target.error);
  });
}

function idbDelete(db, key) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).delete(key);
    req.onsuccess = () => resolve(true);
    req.onerror   = e => reject(e.target.error);
  });
}

function idbClear(db) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).clear();
    req.onsuccess = () => resolve(true);
    req.onerror   = e => reject(e.target.error);
  });
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Save transaction + master data to IndexedDB.
 *
 * @param {{
 *   cwo: object[], cases: object[], ppm: object[],
 *   master?: { assets?, locations?, eventTypes?, problemTypes?,
 *              priorities?, serviceCategories?, frequencyTypes? }
 * }} data
 * @returns {Promise<boolean>}
 */
export async function saveToCache({ cwo, cases, ppm, master = {}, source = 'upload' }) {
  try {
    const db = await openDB();

    // Transaction data — always overwrite
    await idbPut(db, 'cwo',   cwo);
    await idbPut(db, 'cases', cases);
    await idbPut(db, 'ppm',   ppm);

    // Master data — only overwrite keys that were provided
    const masterCounts = {};
    for (const k of MASTER_KEYS) {
      if (master[k] && master[k].length > 0) {
        await idbPut(db, `master_${k}`, master[k]);
        masterCounts[k] = master[k].length;
      } else {
        // Keep existing value; read count for meta
        const existing = await idbGet(db, `master_${k}`);
        masterCounts[k] = existing ? existing.length : 0;
      }
    }

    // Meta
    await idbPut(db, 'meta', {
      savedAt:      new Date().toISOString(),
      source,
      counts:       { cwo: cwo.length, cases: cases.length, ppm: ppm.length },
      masterCounts,
    });

    db.close();
    return true;
  } catch (e) {
    console.error('[PARQ Cache] saveToCache failed:', e);
    throw e;   // re-throw so Process 1 can show the error to the user
  }
}

/**
 * Load all cached data from IndexedDB.
 * @returns {Promise<{ cwo, cases, ppm, master, meta } | null>}
 */
export async function loadFromCache() {
  try {
    const db  = await openDB();
    const cwo   = await idbGet(db, 'cwo');
    const cases = await idbGet(db, 'cases');
    if (!cwo || !cases) { db.close(); return null; }

    const ppm  = await idbGet(db, 'ppm')  ?? [];
    const meta = await idbGet(db, 'meta') ?? null;

    const master = {};
    for (const k of MASTER_KEYS) {
      const val = await idbGet(db, `master_${k}`);
      if (val) master[k] = val;
    }

    db.close();
    return { cwo, cases, ppm, master, meta };
  } catch (e) {
    console.error('[PARQ Cache] loadFromCache failed:', e);
    return null;
  }
}

/**
 * Returns true if transaction data exists in cache.
 * @returns {Promise<boolean>}
 */
export async function hasCachedData() {
  try {
    const db  = await openDB();
    const cwo = await idbGet(db, 'cwo');
    db.close();
    return Array.isArray(cwo) && cwo.length > 0;
  } catch {
    return false;
  }
}

/**
 * Clear all cached PARQ data.
 * @returns {Promise<void>}
 */
export async function clearCache() {
  try {
    const db = await openDB();
    await idbClear(db);
    db.close();
  } catch (e) {
    console.error('[PARQ Cache] clearCache failed:', e);
  }
}
