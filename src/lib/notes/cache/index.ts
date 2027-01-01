// extracted from Notea (MIT License)
import { openDB, deleteDB, IDBPDatabase } from 'idb';

let uiDb: IDBPDatabase | null = null;
let noteCacheDb: IDBPDatabase | null = null;

// Initialize IndexedDB with lazy loading.
// After clearing site data some browsers (notably Firefox) leave
// the database metadata at version 1 but drop the object stores.
// When that happens the upgrade callback never fires and the 'data'
// store is missing.  Detect the broken state, delete, and retry.
const initDb = async (name: string): Promise<IDBPDatabase> => {
    let db = await openDB(name, 1, {
        upgrade(db) {
            if (!db.objectStoreNames.contains('data')) {
                db.createObjectStore('data');
            }
        },
    });

    if (!db.objectStoreNames.contains('data')) {
        db.close();
        await deleteDB(name);
        db = await openDB(name, 1, {
            upgrade(db) {
                db.createObjectStore('data');
            },
        });
    }

    return db;
};

const getDb = async (dbName: 'ui' | 'note'): Promise<IDBPDatabase> => {
    if (dbName === 'ui') {
        if (!uiDb) {
            uiDb = await initDb('oghma-ui');
        }
        return uiDb;
    } else {
        if (!noteCacheDb) {
            noteCacheDb = await initDb('oghma-notes');
        }
        return noteCacheDb;
    }
};

const createCacheInterface = (dbName: 'ui' | 'note') => ({
    getItem: async <T = unknown>(key: string): Promise<T | undefined> => {
        const db = await getDb(dbName);
        return db.get('data', key) as Promise<T | undefined>;
    },
    setItem: async <T = unknown>(key: string, value: T): Promise<void> => {
        const db = await getDb(dbName);
        const tx = db.transaction('data', 'readwrite');
        const put = tx.store.put(value, key);
        // commit now: a closing page is gone before the browser commits by itself
        tx.commit();
        await Promise.all([put, tx.done]);
    },
    removeItem: async (key: string): Promise<void> => {
        const db = await getDb(dbName);
        await db.delete('data', key);
    },
    removeItemIf: async <T = unknown>(
        key: string,
        matches: (current: T | undefined) => boolean,
    ): Promise<void> => {
        const db = await getDb(dbName);
        const tx = db.transaction('data', 'readwrite');
        const current = await tx.store.get(key) as T | undefined;
        if (matches(current)) await tx.store.delete(key);
        await tx.done;
    },
    getOrMoveItem: async <T = unknown>(
        key: string,
        fallbackKey: string,
        canMove: () => boolean,
    ): Promise<T | undefined> => {
        const db = await getDb(dbName);
        const tx = db.transaction('data', 'readwrite');
        let value = await tx.store.get(key) as T | undefined;
        if (value === undefined) {
            const fallback = await tx.store.get(fallbackKey) as T | undefined;
            if (fallback !== undefined && canMove()) {
                await tx.store.put(fallback, key);
                await tx.store.delete(fallbackKey);
                value = fallback;
            }
        }
        await tx.done;
        return value;
    },
    clear: async (): Promise<void> => {
        const db = await getDb(dbName);
        await db.clear('data');
    },
    keys: async (): Promise<string[]> => {
        const db = await getDb(dbName);
        return (await db.getAllKeys('data')) as string[];
    },
});

export const uiCache = createCacheInterface('ui');
export const noteCacheInstance = createCacheInterface('note');
