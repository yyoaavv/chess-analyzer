// Tiny IndexedDB key-value store for finished analyses (never analyze the same game twice)
const DB = 'chess-analyzer', STORE = 'analyses'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function cacheGet<T>(key: string): Promise<T | undefined> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key)
      r.onsuccess = () => resolve(r.result as T)
      r.onerror = () => resolve(undefined)
    })
  } catch { return undefined }
}

export async function cacheSet(key: string, value: unknown) {
  try {
    const db = await open()
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key)
  } catch { /* storage unavailable */ }
}

export async function cacheKeys(): Promise<string[]> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).getAllKeys()
      r.onsuccess = () => resolve(r.result as string[])
      r.onerror = () => resolve([])
    })
  } catch { return [] }
}

export const local = {
  get<T>(k: string, fallback: T): T {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback } catch { return fallback }
  },
  set(k: string, v: unknown) {
    try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* ignore */ }
  },
}
