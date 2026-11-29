// Your own photos, stored in IndexedDB (too big for localStorage). They join the rotation under "My photos".

const DB = 'golden-hour';
const STORE = 'photos';
let cache = [];

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}

// Downscale big uploads so storage stays reasonable (max 3840px wide).
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 3840 / bmp.width);
  const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
}

function toPhoto(rec) {
  const url = URL.createObjectURL(rec.blob);
  return { id: rec.id, title: rec.title, category: 'mine', src: url, preview: url, author: 'You', license: '', page: '', mine: true };
}

export async function loadUserPhotos() {
  try {
    const all = await tx('readonly', (s) => s.getAll());
    cache.forEach((p) => URL.revokeObjectURL(p.src));
    cache = all.map(toPhoto);
  } catch { cache = []; }
  return cache;
}
export const userPhotos = () => cache;

export async function addUserPhotos(files) {
  for (const f of files) {
    const blob = await shrink(f);
    const rec = { id: `mine-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, title: f.name.replace(/\.[^.]+$/, ''), blob };
    await tx('readwrite', (s) => s.put(rec));
  }
  return loadUserPhotos();
}

export async function removeUserPhoto(id) {
  await tx('readwrite', (s) => s.delete(id));
  return loadUserPhotos();
}

export async function renameUserPhoto(id, title) {
  const rec = await tx('readonly', (s) => s.get(id));
  if (rec) await tx('readwrite', (s) => s.put({ ...rec, title }));
  return loadUserPhotos();
}
