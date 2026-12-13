import { GenerationSettings } from '../types';

const DB_NAME = 'bananaslide';
const DB_VERSION = 2;
const ASSETS_STORE = 'assets';
const SLIDES_STORE = 'slides';

export type AssetSource = 'workspace' | 'single';
export type AssetVersionKind = 'generate' | 'variant' | 'edit';

export interface AssetVersion {
  image: string;            // base64，不含 data: 前缀
  kind: AssetVersionKind;   // generate=新生成 / variant=工作台变体 / edit=局部修改
  prompt?: string;          // edit 版本的修改提示词
  createdAt: number;
}

export interface DesignAsset {
  id: string;
  source: AssetSource;          // 来源：设计工作台 / 单页设计
  sourceId?: string;            // 工作台：对应 slide.id
  title: string;                // 展示标题
  description?: string;         // 单页：完整设计描述
  referenceImages?: string[];   // 单页：参考图 base64 列表
  settings: GenerationSettings; // 生成时的配置快照
  versions: AssetVersion[];     // 版本历史，index 0 = 最新
  createdAt: number;
  updatedAt: number;
}

// 全局参考图可能是很大的 base64，快照时丢弃，避免资产记录膨胀
export const snapshotSettings = (settings: GenerationSettings): GenerationSettings => ({
  ...settings,
  referenceImage: null
});

const openDb = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // 兼容：slides store 可能由旧版 slideStorage 在 v1 创建，这里兜底
      if (!db.objectStoreNames.contains(SLIDES_STORE)) {
        db.createObjectStore(SLIDES_STORE);
      }
      if (!db.objectStoreNames.contains(ASSETS_STORE)) {
        db.createObjectStore(ASSETS_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

export const loadAssets = async (): Promise<DesignAsset[]> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ASSETS_STORE, 'readonly');
    const request = tx.objectStore(ASSETS_STORE).getAll();
    request.onsuccess = () => {
      const list = (request.result || []) as DesignAsset[];
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(list);
    };
    request.onerror = () => reject(request.error);
  });
};

export const saveAsset = async (asset: DesignAsset): Promise<void> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ASSETS_STORE, 'readwrite');
    tx.objectStore(ASSETS_STORE).put(asset);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
};

export const deleteAsset = async (id: string): Promise<void> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ASSETS_STORE, 'readwrite');
    tx.objectStore(ASSETS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
};

// 按来源查找已有资产，用于在同一资产上追加版本（工作台 slide / 单页会话）
export const findAssetBySource = async (
  source: AssetSource,
  sourceId: string
): Promise<DesignAsset | undefined> => {
  const all = await loadAssets();
  return all.find(a => a.source === source && a.sourceId === sourceId);
};
