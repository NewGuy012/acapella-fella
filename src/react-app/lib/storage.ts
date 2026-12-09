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

function runTransaction<T>(
	db: IDBDatabase,
	storeName: string,
	mode: IDBTransactionMode,
	operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(storeName, mode);
		const store = tx.objectStore(storeName);
		const request = operation(store);

		let result: T;
		request.onsuccess = () => {
			result = request.result;
		};
		tx.oncomplete = () => resolve(result);
		tx.onerror = () =>
			reject(tx.error ?? new Error("IndexedDB transaction failed"));
		tx.onabort = () =>
			reject(tx.error ?? new Error("IndexedDB transaction aborted"));
	});
}

/** Loads persisted tracks and settings from IndexedDB. */
export async function loadStudio(): Promise<{
	tracks: TrackRecord[];
	settings: Partial<StudioSettings>;
}> {
	const db = await openDb();
	try {
		const tracks = await runTransaction<TrackRecord[]>(
			db,
			TRACKS_STORE,
			"readonly",
			(store) => store.getAll() as IDBRequest<TrackRecord[]>,
		);
		const settings = await runTransaction<Partial<StudioSettings> | undefined>(
			db,
			SETTINGS_STORE,
			"readonly",
			(store) =>
				store.get(SETTINGS_KEY) as IDBRequest<
					Partial<StudioSettings> | undefined
				>,
		);
		return {
			tracks: Array.isArray(tracks) ? tracks : [],
			settings: settings ?? {},
		};
	} finally {
		db.close();
	}
}

/** Saves or updates a recorded track in IndexedDB. */
export async function saveTrack(track: TrackRecord): Promise<void> {
	const db = await openDb();
	try {
		await runTransaction(db, TRACKS_STORE, "readwrite", (store) =>
			store.put(track),
		);
	} finally {
		db.close();
	}
}

/** Deletes a single track slot from IndexedDB. */
export async function deleteTrack(id: SlotIndex): Promise<void> {
	const db = await openDb();
	try {
		await runTransaction(db, TRACKS_STORE, "readwrite", (store) =>
			store.delete(id),
		);
	} finally {
		db.close();
	}
}

/** Clears all recorded tracks while keeping user settings. */
export async function clearTracks(): Promise<void> {
	const db = await openDb();
	try {
		await runTransaction(db, TRACKS_STORE, "readwrite", (store) =>
			store.clear(),
		);
	} finally {
		db.close();
	}
}

/** Persists studio settings in IndexedDB. */
export async function saveSettings(settings: StudioSettings): Promise<void> {
	const db = await openDb();
	try {
		await runTransaction(db, SETTINGS_STORE, "readwrite", (store) =>
			store.put(settings, SETTINGS_KEY),
		);
	} finally {
		db.close();
	}
}
