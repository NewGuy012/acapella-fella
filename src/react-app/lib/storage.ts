import { clampEffects } from "./effects.ts";
import {
	sanitizeProjectName,
	sanitizeProjectSettings,
	sanitizeTrackMetadata,
} from "./timeline.ts";
import {
	type ProjectRecord,
	type ProjectSettings,
	type SavedTrackMeta,
	type SavedTrackSlots,
	SLOT_ACCENTS,
	SLOT_INDICES,
	type StudioSettings,
	type TrackItem,
	type TrackRecord,
} from "./types.ts";

const DB_NAME = "acapella-fella-db";
const DB_VERSION = 3;
const LEGACY_TRACKS_STORE = "tracks";
const SETTINGS_STORE = "settings";
const SETTINGS_KEY = "studio";
const PROJECTS_STORE = "projects";
const PROJECT_BLOBS_STORE = "projectBlobs";
const OPFS_PROJECTS_DIR = "projects";

export type LoadedTrack = TrackRecord & { persistedBlobKey: string };

export type LoadedTrackSlots = [
	LoadedTrack | null,
	LoadedTrack | null,
	LoadedTrack | null,
	LoadedTrack | null,
];

export interface SaveProjectInput {
	id?: string;
	name: string;
	settings: ProjectSettings;
	tracks: readonly (
		(TrackRecord & { persistedBlobKey?: string }) | TrackItem | null
	)[];
}

export interface SaveProjectResult {
	project: ProjectRecord;
	blobKeys: (string | null)[];
}

export interface StorageEstimate {
	usageBytes: number;
	quotaBytes: number;
	persisted: boolean;
}

type IterableDirectoryHandle = FileSystemDirectoryHandle & {
	entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
};

let storageQueue: Promise<unknown> = Promise.resolve();

function withStorageLock<T>(fn: () => Promise<T>): Promise<T> {
	const next = storageQueue.then(fn, fn);
	storageQueue = next.catch(() => undefined);
	return next;
}

function isSafeStorageKey(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length > 0 &&
		value.length <= 128 &&
		value !== "." &&
		value !== ".." &&
		!/[/\\\0]/.test(value)
	);
}

function generateId(): string {
	if (
		typeof crypto !== "undefined" &&
		typeof crypto.randomUUID === "function"
	) {
		return crypto.randomUUID();
	}
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isQuotaError(err: unknown): boolean {
	if (err instanceof DOMException) {
		return (
			err.name === "QuotaExceededError" ||
			err.name === "NS_ERROR_DOM_QUOTA_REACHED"
		);
	}
	if (err instanceof Error) {
		return err.name === "QuotaExceededError" || /quota/i.test(err.message);
	}
	return false;
}

function toFriendlyStorageError(err: unknown): Error {
	if (isQuotaError(err)) {
		return new Error(
			"Browser storage quota is full. Delete older saved projects or export .acapella.zip backups to free space.",
		);
	}
	return err instanceof Error
		? err
		: new Error("Local browser storage failed.");
}

function isOpfsUnsupportedError(err: unknown): boolean {
	if (err instanceof TypeError) return true;
	if (err instanceof DOMException) {
		return (
			err.name === "SecurityError" ||
			err.name === "NotAllowedError" ||
			err.name === "NotSupportedError"
		);
	}
	return false;
}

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
			if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
				db.createObjectStore(PROJECTS_STORE, { keyPath: "id" });
			}
			if (!db.objectStoreNames.contains(PROJECT_BLOBS_STORE)) {
				db.createObjectStore(PROJECT_BLOBS_STORE);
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
	storeName: string,
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
	return withDb(
		(db) =>
			new Promise((resolve, reject) => {
				const tx = db.transaction(storeName, mode);
				const req = run(tx.objectStore(storeName));
				tx.oncomplete = () => resolve(req.result);
				tx.onerror = () =>
					reject(
						toFriendlyStorageError(
							tx.error ?? new Error("IndexedDB transaction failed"),
						),
					);
				tx.onabort = () =>
					reject(
						toFriendlyStorageError(
							tx.error ?? new Error("IndexedDB transaction aborted"),
						),
					);
			}),
	);
}

function runStoreBatch(
	storeName: string,
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => void,
): Promise<void> {
	return withDb(
		(db) =>
			new Promise((resolve, reject) => {
				const tx = db.transaction(storeName, mode);
				run(tx.objectStore(storeName));
				tx.oncomplete = () => resolve();
				tx.onerror = () =>
					reject(
						toFriendlyStorageError(
							tx.error ?? new Error("IndexedDB transaction failed"),
						),
					);
				tx.onabort = () =>
					reject(
						toFriendlyStorageError(
							tx.error ?? new Error("IndexedDB transaction aborted"),
						),
					);
			}),
	);
}

function idbBlobKey(projectId: string, blobKey: string): string {
	return `${projectId}/${blobKey}`;
}

async function getOpfsProjectsDir(
	create: boolean,
): Promise<IterableDirectoryHandle | null> {
	if (
		typeof navigator === "undefined" ||
		typeof navigator.storage?.getDirectory !== "function"
	) {
		return null;
	}
	try {
		const root = await navigator.storage.getDirectory();
		return await root.getDirectoryHandle(OPFS_PROJECTS_DIR, { create });
	} catch {
		return null;
	}
}

async function writeOpfsBlob(
	projectId: string,
	blobKey: string,
	blob: Blob,
): Promise<boolean> {
	const projectsDir = await getOpfsProjectsDir(true);
	if (!projectsDir) return false;
	let projectDir: FileSystemDirectoryHandle;
	try {
		projectDir = await projectsDir.getDirectoryHandle(projectId, {
			create: true,
		});
		const fileHandle = await projectDir.getFileHandle(blobKey, {
			create: true,
		});
		if (typeof fileHandle.createWritable !== "function") {
			await projectDir.removeEntry(blobKey).catch(() => undefined);
			return false;
		}
		const writable = await fileHandle.createWritable();
		try {
			await writable.write(blob);
			await writable.close();
			return true;
		} catch (err) {
			await writable.abort().catch(() => undefined);
			throw err;
		}
	} catch (err) {
		if (isQuotaError(err)) {
			throw toFriendlyStorageError(err);
		}
		if (isOpfsUnsupportedError(err)) {
			return false;
		}
		throw toFriendlyStorageError(err);
	}
}

async function readOpfsBlob(
	projectId: string,
	blobKey: string,
): Promise<Blob | null> {
	const projectsDir = await getOpfsProjectsDir(false);
	if (!projectsDir) return null;
	try {
		const projectDir = await projectsDir.getDirectoryHandle(projectId);
		const fileHandle = await projectDir.getFileHandle(blobKey);
		const file = await fileHandle.getFile();
		return file.size > 0 ? file : null;
	} catch {
		return null;
	}
}

async function writeBlob(
	projectId: string,
	blobKey: string,
	blob: Blob,
): Promise<void> {
	const wroteOpfs = await writeOpfsBlob(projectId, blobKey, blob);
	if (wroteOpfs) return;
	await runStoreTx(PROJECT_BLOBS_STORE, "readwrite", (store) =>
		store.put(blob, idbBlobKey(projectId, blobKey)),
	);
}

async function readBlob(
	projectId: string,
	blobKey: string,
): Promise<Blob | null> {
	const opfsBlob = await readOpfsBlob(projectId, blobKey);
	if (opfsBlob) return opfsBlob;
	try {
		const idbBlob = await runStoreTx(
			PROJECT_BLOBS_STORE,
			"readonly",
			(store) =>
				store.get(idbBlobKey(projectId, blobKey)) as IDBRequest<
					Blob | undefined
				>,
		);
		return idbBlob instanceof Blob && idbBlob.size > 0 ? idbBlob : null;
	} catch {
		return null;
	}
}

async function blobExists(
	projectId: string,
	blobKey: string,
): Promise<boolean> {
	if ((await readOpfsBlob(projectId, blobKey)) !== null) {
		return true;
	}
	try {
		const key = idbBlobKey(projectId, blobKey);
		const existing = await runStoreTx(
			PROJECT_BLOBS_STORE,
			"readonly",
			(store) =>
				(typeof store.getKey === "function"
					? store.getKey(key)
					: store.get(key)) as IDBRequest<unknown>,
		);
		return existing !== undefined;
	} catch {
		return false;
	}
}

async function deleteBlob(projectId: string, blobKey: string): Promise<void> {
	const projectsDir = await getOpfsProjectsDir(false);
	if (projectsDir) {
		try {
			const projectDir = await projectsDir.getDirectoryHandle(projectId);
			await projectDir.removeEntry(blobKey);
		} catch {
			// Best-effort OPFS cleanup.
		}
	}
	try {
		await runStoreTx(PROJECT_BLOBS_STORE, "readwrite", (store) =>
			store.delete(idbBlobKey(projectId, blobKey)),
		);
	} catch {
		// Best-effort fallback blob cleanup.
	}
}

async function deleteProjectBlobs(projectId: string): Promise<void> {
	const projectsDir = await getOpfsProjectsDir(false);
	if (projectsDir) {
		try {
			await projectsDir.removeEntry(projectId, { recursive: true });
		} catch {
			// Best-effort OPFS directory cleanup.
		}
	}
	try {
		const keys = await runStoreTx(PROJECT_BLOBS_STORE, "readonly", (store) =>
			store.getAllKeys(),
		);
		const prefix = `${projectId}/`;
		const matching = keys.filter(
			(key): key is string => typeof key === "string" && key.startsWith(prefix),
		);
		if (matching.length > 0) {
			await runStoreBatch(PROJECT_BLOBS_STORE, "readwrite", (store) => {
				for (const key of matching) {
					store.delete(key);
				}
			});
		}
	} catch {
		// Best-effort IDB blob cleanup.
	}
}

async function getProjectRecord(id: string): Promise<ProjectRecord | null> {
	const record = await runStoreTx(
		PROJECTS_STORE,
		"readonly",
		(store) => store.get(id) as IDBRequest<ProjectRecord | undefined>,
	);
	return record ?? null;
}

function normalizeProjectRecord(raw: unknown): ProjectRecord | null {
	if (!raw || typeof raw !== "object") return null;
	const src = raw as Partial<ProjectRecord>;
	if (!isSafeStorageKey(src.id)) return null;
	const tracks: SavedTrackSlots = [null, null, null, null];
	let computedSize = 0;
	for (const slot of SLOT_INDICES) {
		const rawTrack = Array.isArray(src.tracks) ? src.tracks[slot] : null;
		if (!rawTrack || typeof rawTrack !== "object") continue;
		const meta = rawTrack as Partial<SavedTrackMeta>;
		const sanitized = sanitizeTrackMetadata(slot, meta);
		if (!sanitized || !isSafeStorageKey(meta.blobKey)) {
			continue;
		}
		const sizeBytes =
			typeof meta.sizeBytes === "number" &&
			Number.isFinite(meta.sizeBytes) &&
			meta.sizeBytes >= 0
				? meta.sizeBytes
				: 0;
		tracks[slot] = {
			...sanitized,
			blobKey: meta.blobKey,
			sizeBytes,
		};
		computedSize += sizeBytes;
	}
	const createdAt =
		typeof src.createdAt === "number" && Number.isFinite(src.createdAt)
			? src.createdAt
			: Date.now();
	const updatedAt =
		typeof src.updatedAt === "number" && Number.isFinite(src.updatedAt)
			? src.updatedAt
			: createdAt;
	return {
		id: src.id,
		name: sanitizeProjectName(src.name),
		createdAt,
		updatedAt,
		totalSizeBytes:
			typeof src.totalSizeBytes === "number" &&
			Number.isFinite(src.totalSizeBytes) &&
			src.totalSizeBytes >= 0
				? src.totalSizeBytes
				: computedSize,
		settings: sanitizeProjectSettings(src.settings),
		tracks,
	};
}

/** Loads persisted studio settings from IndexedDB. */
export async function loadSettings(): Promise<Partial<StudioSettings>> {
	const result = await runStoreTx(
		SETTINGS_STORE,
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
	await runStoreTx(SETTINGS_STORE, "readwrite", (store) =>
		store.put(settings, SETTINGS_KEY),
	);
}

/** Lists saved local projects sorted by most recently updated first. */
export async function listProjects(): Promise<ProjectRecord[]> {
	const rows = await runStoreTx(
		PROJECTS_STORE,
		"readonly",
		(store) => store.getAll() as IDBRequest<unknown[]>,
	);
	return rows
		.map(normalizeProjectRecord)
		.filter((project): project is ProjectRecord => project !== null)
		.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Loads a saved project record and hydrates all populated track blobs from OPFS or IndexedDB fallback. */
export function loadProject(
	id: string,
): Promise<{ project: ProjectRecord; tracks: LoadedTrackSlots }> {
	return withStorageLock(async () => {
		if (!isSafeStorageKey(id)) {
			throw new Error("Saved project was not found.");
		}
		const raw = await getProjectRecord(id);
		const project = normalizeProjectRecord(raw);
		if (!project) {
			throw new Error("Saved project was not found.");
		}

		const tracks: LoadedTrackSlots = [null, null, null, null];
		await Promise.all(
			SLOT_INDICES.map(async (slot) => {
				const meta = project.tracks[slot];
				if (!meta) return;
				const blob = await readBlob(project.id, meta.blobKey);
				if (!blob) {
					throw new Error(
						`Media clip for ${SLOT_ACCENTS[slot].label} is missing or unreadable in local storage.`,
					);
				}
				const typedBlob =
					blob.type === meta.mimeType
						? blob
						: blob.slice(0, blob.size, meta.mimeType);
				tracks[slot] = {
					id: slot,
					blob: typedBlob,
					mimeType: meta.mimeType,
					durationSec: meta.durationSec,
					trimStartSec: meta.trimStartSec,
					trimEndSec: meta.trimEndSec,
					volume: meta.volume,
					muted: meta.muted,
					syncOffsetMs: meta.syncOffsetMs,
					mirrored: meta.mirrored,
					effects: clampEffects(meta.effects),
					persistedBlobKey: meta.blobKey,
				};
			}),
		);

		return { project, tracks };
	});
}

/** Saves a new or existing local project using crash-safe OPFS/IDB writes and blob key reuse. */
export function saveProject(
	input: SaveProjectInput,
): Promise<SaveProjectResult> {
	return withStorageLock(async () => {
		if (!input.tracks.some(Boolean)) {
			throw new Error("Record at least one track before saving a project.");
		}

		const rawId = input.id?.trim();
		if (rawId && !isSafeStorageKey(rawId)) {
			throw new Error("Invalid project identifier.");
		}
		const projectId = rawId || generateId();
		const name = sanitizeProjectName(input.name);
		const settings = sanitizeProjectSettings(input.settings);
		const existing = rawId ? await getProjectRecord(projectId) : null;
		const now = Date.now();
		const createdAt =
			existing &&
			typeof existing.createdAt === "number" &&
			Number.isFinite(existing.createdAt)
				? existing.createdAt
				: now;

		const savedTracks: SavedTrackSlots = [null, null, null, null];
		const blobKeys: (string | null)[] = [null, null, null, null];
		const newlyWrittenKeys: string[] = [];
		let totalSizeBytes = 0;

		try {
			for (const slot of SLOT_INDICES) {
				const track = input.tracks[slot];
				if (!track) continue;

				if (!(track.blob instanceof Blob) || track.blob.size <= 0) {
					throw new Error(
						`Media clip for ${SLOT_ACCENTS[slot].label} is empty and cannot be saved.`,
					);
				}
				const sanitized = sanitizeTrackMetadata(slot, track);
				if (!sanitized) {
					throw new Error(
						`Media metadata for ${SLOT_ACCENTS[slot].label} is invalid.`,
					);
				}

				const persistedKey =
					"persistedBlobKey" in track ? track.persistedBlobKey : undefined;
				const existingMeta = existing?.tracks?.[slot];
				const blobKey =
					isSafeStorageKey(persistedKey) &&
					existingMeta?.blobKey === persistedKey &&
					(await blobExists(projectId, persistedKey))
						? persistedKey
						: generateId();
				if (blobKey !== persistedKey) {
					await writeBlob(projectId, blobKey, track.blob);
					newlyWrittenKeys.push(blobKey);
				}

				const sizeBytes = track.blob.size;
				totalSizeBytes += sizeBytes;
				blobKeys[slot] = blobKey;
				savedTracks[slot] = {
					...sanitized,
					blobKey,
					sizeBytes,
				};
			}

			const project: ProjectRecord = {
				id: projectId,
				name,
				createdAt,
				updatedAt: now,
				totalSizeBytes,
				settings,
				tracks: savedTracks,
			};

			await runStoreTx(PROJECTS_STORE, "readwrite", (store) =>
				store.put(project),
			);

			// Best-effort cleanup of superseded blobs from prior revision after commit succeeds.
			if (existing?.tracks) {
				const retainedKeys = new Set(
					blobKeys.filter((key): key is string => key !== null),
				);
				for (const oldMeta of existing.tracks) {
					if (oldMeta?.blobKey && !retainedKeys.has(oldMeta.blobKey)) {
						await deleteBlob(projectId, oldMeta.blobKey);
					}
				}
			}

			if (typeof navigator !== "undefined") {
				void navigator.storage?.persist?.().catch(() => undefined);
			}

			return { project, blobKeys };
		} catch (err) {
			for (const writtenKey of newlyWrittenKeys) {
				await deleteBlob(projectId, writtenKey);
			}
			throw toFriendlyStorageError(err);
		}
	});
}

/** Renames an existing saved project in IndexedDB. */
export function renameProject(
	id: string,
	name: string,
): Promise<ProjectRecord> {
	return withStorageLock(async () => {
		if (!isSafeStorageKey(id)) {
			throw new Error("Saved project was not found.");
		}
		const trimmed = sanitizeProjectName(name, "");
		if (!trimmed) {
			throw new Error("Project name cannot be empty.");
		}
		const existing = normalizeProjectRecord(await getProjectRecord(id));
		if (!existing) {
			throw new Error("Saved project was not found.");
		}
		const updated: ProjectRecord = {
			...existing,
			name: trimmed,
			updatedAt: Date.now(),
		};
		await runStoreTx(PROJECTS_STORE, "readwrite", (store) =>
			store.put(updated),
		);
		return updated;
	});
}

/** Creates an independent copy of a saved project including isolated media blobs. */
export async function duplicateProject(
	id: string,
	name?: string,
): Promise<ProjectRecord> {
	const { project, tracks } = await loadProject(id);
	const copyName = name
		? sanitizeProjectName(name)
		: sanitizeProjectName(`${project.name} (Copy)`);
	const { project: saved } = await saveProject({
		name: copyName,
		settings: project.settings,
		tracks,
	});
	return saved;
}

/** Deletes a project record from IndexedDB and cleans up its OPFS/fallback media blobs. */
export function deleteProject(id: string): Promise<void> {
	return withStorageLock(async () => {
		if (!isSafeStorageKey(id)) {
			throw new Error("Invalid project identifier.");
		}
		await runStoreTx(PROJECTS_STORE, "readwrite", (store) => store.delete(id));
		await deleteProjectBlobs(id);
	});
}

/** Returns browser storage usage, quota, and persistence status when available. */
export async function getStorageEstimate(): Promise<StorageEstimate | null> {
	if (
		typeof navigator === "undefined" ||
		typeof navigator.storage?.estimate !== "function"
	) {
		return null;
	}
	try {
		const estimate = await navigator.storage.estimate();
		const persisted =
			typeof navigator.storage.persisted === "function"
				? await navigator.storage.persisted().catch(() => false)
				: false;
		return {
			usageBytes: estimate.usage ?? 0,
			quotaBytes: estimate.quota ?? 0,
			persisted,
		};
	} catch {
		return null;
	}
}

/** Removes orphaned OPFS directories/files and fallback blobs not referenced by any saved project. */
export function cleanupOrphanedProjectBlobs(): Promise<void> {
	return withStorageLock(async () => {
		try {
			const projects = await listProjects();
			const validKeysByProject = new Map<string, Set<string>>();
			for (const project of projects) {
				const keys = new Set<string>();
				for (const meta of project.tracks) {
					if (meta?.blobKey) keys.add(meta.blobKey);
				}
				validKeysByProject.set(project.id, keys);
			}

			const iterableDir = await getOpfsProjectsDir(false);
			if (iterableDir && typeof iterableDir.entries === "function") {
				for await (const [projectId, handle] of iterableDir.entries()) {
					const validKeys = validKeysByProject.get(projectId);
					if (!validKeys) {
						await iterableDir
							.removeEntry(projectId, { recursive: true })
							.catch(() => undefined);
						continue;
					}
					if (handle.kind === "directory") {
						const subDir = handle as IterableDirectoryHandle;
						if (typeof subDir.entries === "function") {
							for await (const [blobKey] of subDir.entries()) {
								if (!validKeys.has(blobKey)) {
									await subDir.removeEntry(blobKey).catch(() => undefined);
								}
							}
						}
					}
				}
			}

			const allBlobKeys = await runStoreTx(
				PROJECT_BLOBS_STORE,
				"readonly",
				(store) => store.getAllKeys(),
			);
			const staleKeys = allBlobKeys.filter((key): key is string => {
				if (typeof key !== "string") return false;
				const slash = key.indexOf("/");
				if (slash <= 0) return true;
				const projectId = key.slice(0, slash);
				const blobKey = key.slice(slash + 1);
				return !validKeysByProject.get(projectId)?.has(blobKey);
			});
			if (staleKeys.length > 0) {
				await runStoreBatch(PROJECT_BLOBS_STORE, "readwrite", (store) => {
					for (const key of staleKeys) {
						store.delete(key);
					}
				});
			}
		} catch {
			// Best-effort startup garbage collection.
		}
	});
}
