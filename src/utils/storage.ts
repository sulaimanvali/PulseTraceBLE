import type {HRSession} from '../types/telemetry';

const DB_NAME = 'pulsetrace-ble-db';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';
const FALLBACK_KEY = 'pulsetrace_sessions_fallback_v1';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {keyPath: 'id'});
        store.createIndex('startedAtMs', 'startedAtMs', {unique: false});
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

function readFallback(): HRSession[] {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallback(sessions: HRSession[]): void {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(sessions.slice(0, 25)));
  } catch {
    // Ignore storage quota errors in fallback
  }
}

export async function saveSessionToStorage(session: HRSession): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(session);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const list = readFallback().filter((s) => s.id !== session.id);
    list.unshift(session);
    writeFallback(list);
  }
}

export async function getAllSessionsFromStorage(): Promise<HRSession[]> {
  try {
    const db = await openDatabase();
    const result = await new Promise<HRSession[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as HRSession[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result.sort((a, b) => b.startedAtMs - a.startedAtMs);
  } catch {
    return readFallback().sort((a, b) => b.startedAtMs - a.startedAtMs);
  }
}

export async function deleteSessionFromStorage(id: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const list = readFallback().filter((s) => s.id !== id);
    writeFallback(list);
  }
}
