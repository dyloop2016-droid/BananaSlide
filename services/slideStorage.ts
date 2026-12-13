import { SlideData } from '../types';

const DB_NAME = 'bananaslide';
const DB_VERSION = 2;
const STORE_NAME = 'slides';
const ASSETS_STORE = 'assets';
const SLIDES_KEY = 'slides';
const LEGACY_STORAGE_KEY = 'bananaslide-slides';

const openDb = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // 与 assetStorage 保持同一版本，避免低版本打开触发 VersionError 导致旧数据读不到
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(ASSETS_STORE)) {
        db.createObjectStore(ASSETS_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

export const loadSlides = async (): Promise<SlideData[] | null> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).get(SLIDES_KEY);
    request.onsuccess = () => {
      const value = request.result;
      resolve(Array.isArray(value) && value.length > 0 ? (value as SlideData[]) : null);
    };
    request.onerror = () => reject(request.error);
  });
};

export const saveSlides = async (slides: SlideData[]): Promise<void> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(slides, SLIDES_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
};

// 旧版本把幻灯片存在 localStorage 中，迁移到 IndexedDB 后清理，释放配额
export const readLegacySlides = (): SlideData[] | null => {
  try {
    const saved = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!saved) return null;
    const slides = JSON.parse(saved);
    return Array.isArray(slides) && slides.length > 0 ? slides : null;
  } catch (e) {
    console.warn('读取旧版幻灯片数据失败', e);
    return null;
  }
};

export const clearLegacySlides = () => {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch (e) {
    console.warn('清理旧版幻灯片数据失败', e);
  }
};
