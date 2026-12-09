import type { StudioSettings } from "./types.ts";

const DB_NAME = "acapella-fella-db";
const DB_VERSION = 2;
const LEGACY_TRACKS_STORE = "tracks";
const SETTINGS_STORE = "settings";
const SETTINGS_KEY = "studio";

function openDb(): Promise<IDBDatabase> {
	if (typeof indexedDB === "undefined") {
		return Promise.reject(new Error("IndexedDB unavailable"));
	}

	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);

		request.onupgradeneeded = () => {
			const db = request.result;
			if (db.objectStoreNames.contains(LEGACY_TRACKS_STORE)) {
				db.deleteObjectStore(LEGACY_TRACKS_STORE);
			}
			if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
				db.createObjectStore(SETTINGS_STORE);
			}
		};

		request.onsuccess = () => {
			const db = request.result;
			db.onversionchange = () => db.close();
			resolve(db);
		};
		request.onblocked = () =>
			reject(new Error("IndexedDB upgrade blocked by another tab"));
		request.onerror = () =>
			reject(request.error ?? new Error("Failed to open IndexedDB"));
	});
}

async function withDb<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
	const db = await openDb();
	try {
		return await fn(db);
	} finally {
		db.close();
	}
}

function runStoreTx<T>(
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
	return withDb(
		(db) =>
			new Promise((resolve, reject) => {
				const tx = db.transaction(SETTINGS_STORE, mode);
				const req = run(tx.objectStore(SETTINGS_STORE));
				tx.oncomplete = () => resolve(req.result);
				tx.onerror = () =>
					reject(tx.error ?? new Error("IndexedDB transaction failed"));
				tx.onabort = () =>
					reject(tx.error ?? new Error("IndexedDB transaction aborted"));
			}),
	);
}

/** Loads persisted studio settings from IndexedDB. */
export async function loadSettings(): Promise<Partial<StudioSettings>> {
	const result = await runStoreTx(
		"readonly",
		(store) =>
			store.get(SETTINGS_KEY) as IDBRequest<
				Partial<StudioSettings> | undefined
			>,
	);
	return result ?? {};
}

/** Persists studio settings in IndexedDB. */
export async function saveSettings(settings: StudioSettings): Promise<void> {
	await runStoreTx("readwrite", (store) => store.put(settings, SETTINGS_KEY));
}
