import type { SlotIndex, StudioSettings, TrackRecord } from "./types.ts";

const DB_NAME = "acapella-fella-db";
const DB_VERSION = 1;
const TRACKS_STORE = "tracks";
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
			if (!db.objectStoreNames.contains(TRACKS_STORE)) {
				db.createObjectStore(TRACKS_STORE, { keyPath: "id" });
			}
			if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
				db.createObjectStore(SETTINGS_STORE);
			}
		};

		request.onsuccess = () => resolve(request.result);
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

function runWrite<T>(
	storeName: string,
	operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<void> {
	return withDb(
		(db) =>
			new Promise((resolve, reject) => {
				const tx = db.transaction(storeName, "readwrite");
				operation(tx.objectStore(storeName));
				tx.oncomplete = () => resolve();
				tx.onerror = () =>
					reject(tx.error ?? new Error("IndexedDB transaction failed"));
				tx.onabort = () =>
					reject(tx.error ?? new Error("IndexedDB transaction aborted"));
			}),
	);
}

/** Loads persisted tracks and settings from IndexedDB. */
export function loadStudio(): Promise<{
	tracks: TrackRecord[];
	settings: Partial<StudioSettings>;
}> {
	return withDb(
		(db) =>
			new Promise((resolve, reject) => {
				const tx = db.transaction([TRACKS_STORE, SETTINGS_STORE], "readonly");
				const tracksReq = tx.objectStore(TRACKS_STORE).getAll() as IDBRequest<
					TrackRecord[]
				>;
				const settingsReq = tx
					.objectStore(SETTINGS_STORE)
					.get(SETTINGS_KEY) as IDBRequest<Partial<StudioSettings> | undefined>;

				tx.oncomplete = () =>
					resolve({
						tracks: Array.isArray(tracksReq.result) ? tracksReq.result : [],
						settings: settingsReq.result ?? {},
					});
				tx.onerror = () =>
					reject(tx.error ?? new Error("IndexedDB transaction failed"));
				tx.onabort = () =>
					reject(tx.error ?? new Error("IndexedDB transaction aborted"));
			}),
	);
}

/** Saves or updates a recorded track in IndexedDB. */
export function saveTrack(track: TrackRecord): Promise<void> {
	return runWrite(TRACKS_STORE, (store) => store.put(track));
}

/** Deletes a single track slot from IndexedDB. */
export function deleteTrack(id: SlotIndex): Promise<void> {
	return runWrite(TRACKS_STORE, (store) => store.delete(id));
}

/** Clears all recorded tracks while keeping user settings. */
export function clearTracks(): Promise<void> {
	return runWrite(TRACKS_STORE, (store) => store.clear());
}

/** Persists studio settings in IndexedDB. */
export function saveSettings(settings: StudioSettings): Promise<void> {
	return runWrite(SETTINGS_STORE, (store) => store.put(settings, SETTINGS_KEY));
}
