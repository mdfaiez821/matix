// Local-first storage (IndexedDB). Every record is namespaced by profile id so a shared device
// never mixes two students. Checkpoint B adds Firestore sync on top of the same records.
const DB_NAME = 'matix';
const DB_VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts');
      if (!db.objectStoreNames.contains('attempts')) db.createObjectStore('attempts');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((r) => { out = r; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const req2p = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const key = (profile, parentId) => `${profile}|${parentId}`;

export async function getDraft(profile, pid) { return tx('drafts', 'readonly', (s) => req2p(s.get(key(profile, pid)))); }
export async function putDraft(profile, pid, draft) { return tx('drafts', 'readwrite', (s) => req2p(s.put({ ...draft, updated: Date.now() }, key(profile, pid)))); }

export async function getAttempt(profile, pid) { return tx('attempts', 'readonly', (s) => req2p(s.get(key(profile, pid)))); }

// One committed attempt per parent: refuses to overwrite an existing local attempt.
export async function commitAttempt(profile, pid, attempt) {
  return tx('attempts', 'readwrite', async (s) => {
    const k = key(profile, pid);
    const existing = await req2p(s.get(k));
    if (existing) return { ok: false, existing };
    await req2p(s.add({ ...attempt, synced: false }, k));
    return { ok: true };
  });
}

export async function allAttempts(profile) {
  return tx('attempts', 'readonly', (s) => new Promise((resolve, reject) => {
    const out = {}; const r = s.openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) return resolve(out); if (String(c.key).startsWith(profile + '|')) out[String(c.key).slice(profile.length + 1)] = c.value; c.continue(); };
    r.onerror = () => reject(r.error);
  }));
}

export async function getMeta(k) { return tx('meta', 'readonly', (s) => req2p(s.get(k))); }
export async function setMeta(k, v) { return tx('meta', 'readwrite', (s) => req2p(s.put(v, k))); }

// Local test reset (Checkpoint A only; the real admin reset with audit log arrives in Checkpoint B).
export async function clearProfile(profile) {
  for (const store of ['drafts', 'attempts']) {
    await tx(store, 'readwrite', (s) => new Promise((resolve) => {
      const r = s.openCursor();
      r.onsuccess = () => { const c = r.result; if (!c) return resolve(); if (String(c.key).startsWith(profile + '|')) c.delete(); c.continue(); };
    }));
  }
}

// ---- Checkpoint B: sync bookkeeping ----
export async function putAttempt(profile, pid, attempt) { return tx('attempts', 'readwrite', (s) => req2p(s.put(attempt, key(profile, pid)))); }
export async function deleteAttempt(profile, pid) { return tx('attempts', 'readwrite', (s) => req2p(s.delete(key(profile, pid)))); }
export async function deleteDraft(profile, pid) { return tx('drafts', 'readwrite', (s) => req2p(s.delete(key(profile, pid)))); }
