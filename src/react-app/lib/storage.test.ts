import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_EFFECTS } from "./effects.ts";
import {
	cleanupOrphanedProjectBlobs,
	deleteProject,
	duplicateProject,
	listProjects,
	loadProject,
	loadSettings,
	renameProject,
	saveProject,
	saveSettings,
} from "./storage.ts";
import { pickProjectSettings } from "./timeline.ts";
import { DEFAULT_SETTINGS, type TrackRecord } from "./types.ts";

interface FakeIdbHarness {
	indexedDB: IDBFactory;
	stores: Set<string>;
	deletedStores: string[];
	settingsData: Map<string, unknown>;
	projectsData: Map<string, unknown>;
	projectBlobsData: Map<string, unknown>;
	getOpenedVersion: () => number;
	getCloseCalls: () => number;
	setFailPutError: (storeName: string, err: unknown) => void;
}

function createFakeIndexedDb(
	initialStores: string[] = ["settings", "projects", "projectBlobs"],
	initialSettings: [string, unknown][] = [],
): FakeIdbHarness {
	const stores = new Set(initialStores);
	const deletedStores: string[] = [];
	const settingsData = new Map<string, unknown>(initialSettings);
	const projectsData = new Map<string, unknown>();
	const projectBlobsData = new Map<string, unknown>();
	const failPutErrors = new Map<string, unknown>();
	let openedVersion = 0;
	let closeCalls = 0;

	const getStoreMap = (name: string): Map<string, unknown> => {
		if (name === "settings") return settingsData;
		if (name === "projects") return projectsData;
		if (name === "projectBlobs") return projectBlobsData;
		throw new Error(`Unexpected store: ${name}`);
	};

	const indexedDB = {
		open: (_name: string, version?: number) => {
			openedVersion = version ?? 0;
			const request: Record<string, unknown> = {};
			const fakeDb = {
				objectStoreNames: {
					contains: (name: string) => stores.has(name),
				},
				deleteObjectStore: (name: string) => {
					stores.delete(name);
					deletedStores.push(name);
				},
				createObjectStore: (name: string) => {
					stores.add(name);
					return {};
				},
				close: () => {
					closeCalls++;
				},
				transaction: (storeName: string) => {
					const map = getStoreMap(storeName);
					const tx: Record<string, unknown> = {
						error: null,
						oncomplete: null,
						onerror: null,
						onabort: null,
						objectStore: () => ({
							get: (key: string) => {
								const req = { result: map.get(key) };
								queueMicrotask(() =>
									(tx.oncomplete as (() => void) | null)?.(),
								);
								return req;
							},
							getKey: (key: string) => {
								const req = { result: map.has(key) ? key : undefined };
								queueMicrotask(() =>
									(tx.oncomplete as (() => void) | null)?.(),
								);
								return req;
							},
							getAll: () => {
								const req = { result: [...map.values()] };
								queueMicrotask(() =>
									(tx.oncomplete as (() => void) | null)?.(),
								);
								return req;
							},
							getAllKeys: () => {
								const req = { result: [...map.keys()] };
								queueMicrotask(() =>
									(tx.oncomplete as (() => void) | null)?.(),
								);
								return req;
							},
							put: (value: unknown, key?: string) => {
								const failErr = failPutErrors.get(storeName);
								if (failErr) {
									tx.error = failErr;
									queueMicrotask(() => (tx.onerror as (() => void) | null)?.());
									return { result: undefined };
								}
								const resolvedKey =
									key ??
									(typeof (value as { id?: unknown })?.id === "string"
										? (value as { id: string }).id
										: "");
								map.set(resolvedKey, value);
								queueMicrotask(() =>
									(tx.oncomplete as (() => void) | null)?.(),
								);
								return { result: resolvedKey };
							},
							delete: (key: string) => {
								map.delete(key);
								queueMicrotask(() =>
									(tx.oncomplete as (() => void) | null)?.(),
								);
								return { result: undefined };
							},
						}),
					};
					return tx;
				},
			};
			request.result = fakeDb;

			queueMicrotask(() => {
				(request.onupgradeneeded as (() => void) | null)?.();
				(request.onsuccess as (() => void) | null)?.();
				(
					fakeDb as { onversionchange?: (() => void) | null }
				).onversionchange?.();
			});
			return request as unknown as IDBOpenDBRequest;
		},
	} as unknown as IDBFactory;

	return {
		indexedDB,
		stores,
		deletedStores,
		settingsData,
		projectsData,
		projectBlobsData,
		getOpenedVersion: () => openedVersion,
		getCloseCalls: () => closeCalls,
		setFailPutError: (storeName: string, err: unknown) => {
			if (err) {
				failPutErrors.set(storeName, err);
			} else {
				failPutErrors.delete(storeName);
			}
		},
	};
}

interface FakeOpfsDirNode {
	kind: "directory";
	children: Map<string, FakeOpfsDirNode | FakeOpfsFileNode>;
}

interface FakeOpfsFileNode {
	kind: "file";
	blob: Blob | null;
}

function createFakeOpfsStorage() {
	const rootNode: FakeOpfsDirNode = {
		kind: "directory",
		children: new Map(),
	};
	let writeCalls = 0;
	let failNextWriteError: Error | null = null;
	let writableSupported = true;

	const wrapFile = (name: string, node: FakeOpfsFileNode) => ({
		kind: "file" as const,
		name,
		getFile: () => {
			if (!node.blob) {
				return Promise.reject(new DOMException("Missing", "NotFoundError"));
			}
			return Promise.resolve(
				new File([node.blob], name, { type: node.blob.type }),
			);
		},
		...(writableSupported
			? {
					createWritable: () => {
						let pendingBlob: Blob | null = null;
						return Promise.resolve({
							write: (data: Blob) => {
								if (failNextWriteError) {
									const err = failNextWriteError;
									failNextWriteError = null;
									return Promise.reject(err);
								}
								pendingBlob = data;
								return Promise.resolve();
							},
							close: () => {
								writeCalls++;
								node.blob = pendingBlob;
								return Promise.resolve();
							},
							abort: () => {
								pendingBlob = null;
								return Promise.resolve();
							},
						});
					},
				}
			: {}),
	});

	const wrapDir = (
		name: string,
		node: FakeOpfsDirNode,
	): FileSystemDirectoryHandle => {
		const buildEntries = (): [string, FileSystemHandle][] =>
			[...node.children.entries()].map(([childName, child]) => [
				childName,
				child.kind === "directory"
					? wrapDir(childName, child)
					: (wrapFile(childName, child) as unknown as FileSystemFileHandle),
			]);

		return {
			kind: "directory",
			name,
			isSameEntry: () => Promise.resolve(false),
			getDirectoryHandle: (childName: string, opts?: { create?: boolean }) => {
				const existing = node.children.get(childName);
				if (existing) {
					if (existing.kind !== "directory") {
						return Promise.reject(
							new DOMException("Mismatch", "TypeMismatchError"),
						);
					}
					return Promise.resolve(wrapDir(childName, existing));
				}
				if (!opts?.create) {
					return Promise.reject(new DOMException("Not found", "NotFoundError"));
				}
				const created: FakeOpfsDirNode = {
					kind: "directory",
					children: new Map(),
				};
				node.children.set(childName, created);
				return Promise.resolve(wrapDir(childName, created));
			},
			getFileHandle: (childName: string, opts?: { create?: boolean }) => {
				const existing = node.children.get(childName);
				if (existing) {
					if (existing.kind !== "file") {
						return Promise.reject(
							new DOMException("Mismatch", "TypeMismatchError"),
						);
					}
					return Promise.resolve(
						wrapFile(childName, existing) as unknown as FileSystemFileHandle,
					);
				}
				if (!opts?.create) {
					return Promise.reject(new DOMException("Not found", "NotFoundError"));
				}
				const created: FakeOpfsFileNode = { kind: "file", blob: null };
				node.children.set(childName, created);
				return Promise.resolve(
					wrapFile(childName, created) as unknown as FileSystemFileHandle,
				);
			},
			removeEntry: (childName: string) => {
				if (!node.children.has(childName)) {
					return Promise.reject(new DOMException("Not found", "NotFoundError"));
				}
				node.children.delete(childName);
				return Promise.resolve();
			},
			resolve: () => Promise.resolve(null),
			entries: async function* () {
				await Promise.resolve();
				yield* buildEntries();
			},
		} as unknown as FileSystemDirectoryHandle;
	};

	const storageManager: Partial<StorageManager> = {
		getDirectory: () => Promise.resolve(wrapDir("", rootNode)),
		estimate: () => Promise.resolve({ usage: 4096, quota: 1024 * 1024 }),
		persist: () => Promise.resolve(true),
	};

	const listOpfsFiles = (projectId: string): string[] => {
		const projectsDir = rootNode.children.get("projects");
		if (!projectsDir || projectsDir.kind !== "directory") return [];
		const projectDir = projectsDir.children.get(projectId);
		if (!projectDir || projectDir.kind !== "directory") return [];
		return [...projectDir.children.keys()];
	};

	return {
		storageManager,
		rootNode,
		getWriteCalls: () => writeCalls,
		setFailNextWriteError: (err: Error | null) => {
			failNextWriteError = err;
		},
		setWritableSupported: (supported: boolean) => {
			writableSupported = supported;
		},
		listOpfsFiles,
	};
}

function makeTrack(
	slot: 0 | 1 | 2 | 3,
	payload = `track-${slot}`,
): TrackRecord {
	return {
		id: slot,
		blob: new Blob([payload], { type: "video/webm" }),
		mimeType: "video/webm",
		durationSec: 6.5,
		trimStartSec: 0.25,
		trimEndSec: 6.0,
		volume: 0.9,
		muted: false,
		syncOffsetMs: -25,
		mirrored: true,
		effects: { ...DEFAULT_EFFECTS, reverb: 0.2 },
	};
}

describe("settings & project storage", () => {
	const originalIndexedDb = globalThis.indexedDB;
	const originalNavigatorStorage = navigator.storage;

	afterEach(() => {
		globalThis.indexedDB = originalIndexedDb;
		Object.defineProperty(navigator, "storage", {
			configurable: true,
			value: originalNavigatorStorage,
		});
	});

	test("upgrades legacy v1 database to v3 while keeping settings and creating project stores", async () => {
		const idb = createFakeIndexedDb(
			["tracks", "settings"],
			[["studio", { bpm: 112 }]],
		);
		globalThis.indexedDB = idb.indexedDB;

		expect(await loadSettings()).toEqual({ bpm: 112 });
		expect(idb.getOpenedVersion()).toBe(3);
		expect(idb.deletedStores).toEqual(["tracks"]);
		expect(idb.stores.has("settings")).toBe(true);
		expect(idb.stores.has("projects")).toBe(true);
		expect(idb.stores.has("projectBlobs")).toBe(true);

		await saveSettings({ ...DEFAULT_SETTINGS, bpm: 132 });
		expect(idb.settingsData.get("studio")).toEqual({
			...DEFAULT_SETTINGS,
			bpm: 132,
		});
		// 2 normal closes in withDb + 2 onversionchange closes
		expect(idb.getCloseCalls()).toBe(4);
	});

	test("rejects when IndexedDB upgrade is blocked by another tab", async () => {
		globalThis.indexedDB = {
			open: () => {
				const request: Record<string, unknown> = {};
				queueMicrotask(() => (request.onblocked as (() => void) | null)?.());
				return request as unknown as IDBOpenDBRequest;
			},
		} as unknown as IDBFactory;

		await expect(loadSettings()).rejects.toThrow(
			"IndexedDB upgrade blocked by another tab",
		);
	});

	test("saves, reuses unchanged OPFS blobs, deletes superseded blobs, duplicates, renames, deletes, and GCs", async () => {
		const idb = createFakeIndexedDb();
		const opfs = createFakeOpfsStorage();
		globalThis.indexedDB = idb.indexedDB;
		Object.defineProperty(navigator, "storage", {
			configurable: true,
			value: opfs.storageManager,
		});

		const projectSettings = pickProjectSettings({
			...DEFAULT_SETTINGS,
			bpm: 124,
			videoAspectRatio: "1:1",
		});

		await expect(
			saveProject({
				name: "Empty",
				settings: projectSettings,
				tracks: [null, null, null, null],
			}),
		).rejects.toThrow("Record at least one track");

		const track0 = makeTrack(0, "soprano-bytes");
		const track1 = makeTrack(1, "alto-bytes");
		const saved = await saveProject({
			name: "Hymn Take 1",
			settings: projectSettings,
			tracks: [track0, track1, null, null],
		});
		expect(saved.project.name).toBe("Hymn Take 1");
		expect(opfs.getWriteCalls()).toBe(2);
		expect(opfs.listOpfsFiles(saved.project.id).length).toBe(2);

		// Re-saving after FX/BPM tweaks reuses unchanged OPFS blobs without rewriting
		const resaved = await saveProject({
			id: saved.project.id,
			name: "Hymn Take 1",
			settings: { ...projectSettings, bpm: 128 },
			tracks: [
				{
					...track0,
					effects: { ...DEFAULT_EFFECTS, reverb: 0.6 },
					persistedBlobKey: saved.blobKeys[0] ?? undefined,
				},
				{
					...track1,
					persistedBlobKey: saved.blobKeys[1] ?? undefined,
				},
				null,
				null,
			],
		});
		expect(opfs.getWriteCalls()).toBe(2);
		expect(resaved.blobKeys).toEqual(saved.blobKeys);

		// Replacing slot 1 writes a new blob and deletes superseded blob after commit
		const replaced = await saveProject({
			id: saved.project.id,
			name: "Hymn Take 1",
			settings: { ...projectSettings, bpm: 128 },
			tracks: [
				{
					...track0,
					persistedBlobKey: saved.blobKeys[0] ?? undefined,
				},
				makeTrack(1, "new-alto-take"),
				null,
				null,
			],
		});
		expect(opfs.getWriteCalls()).toBe(3);
		expect(replaced.blobKeys[1]).not.toBe(saved.blobKeys[1]);
		expect(opfs.listOpfsFiles(saved.project.id).length).toBe(2);
		expect(
			opfs.listOpfsFiles(saved.project.id).includes(saved.blobKeys[1] ?? ""),
		).toBe(false);

		// Load project restores typed blobs and metadata
		const loaded = await loadProject(saved.project.id);
		expect(loaded.project.settings.bpm).toBe(128);
		expect(loaded.tracks[0]?.mimeType).toBe("video/webm");
		expect(await loaded.tracks[1]?.blob.text()).toBe("new-alto-take");

		// Rename updates name in place
		const renamed = await renameProject(saved.project.id, "  Hymn Final  ");
		expect(renamed.name).toBe("Hymn Final");

		await new Promise((resolve) => setTimeout(resolve, 5));

		// Duplicate copies blobs into an independent project directory
		const duplicated = await duplicateProject(saved.project.id);
		expect(duplicated.id).not.toBe(saved.project.id);
		expect(duplicated.name).toBe("Hymn Final (Copy)");
		expect(opfs.listOpfsFiles(duplicated.id).length).toBe(2);

		const allProjects = await listProjects();
		expect(allProjects.length).toBe(2);
		expect(allProjects[0].id).toBe(duplicated.id);

		// Delete duplicate removes only its own directory while leaving original intact
		await deleteProject(duplicated.id);
		expect(opfs.listOpfsFiles(duplicated.id).length).toBe(0);
		expect(opfs.listOpfsFiles(saved.project.id).length).toBe(2);

		// Orphan cleanup removes stale OPFS dirs/files and stale IDB fallback keys
		const rootProjects = opfs.rootNode.children.get("projects");
		if (rootProjects?.kind === "directory") {
			rootProjects.children.set("ghost-project", {
				kind: "directory",
				children: new Map([
					["stale-file", { kind: "file", blob: new Blob(["x"]) }],
				]),
			});
		}
		idb.projectBlobsData.set("ghost-project/stale", new Blob(["y"]));
		await cleanupOrphanedProjectBlobs();
		expect(opfs.listOpfsFiles("ghost-project").length).toBe(0);
		expect(idb.projectBlobsData.has("ghost-project/stale")).toBe(false);
		expect(opfs.listOpfsFiles(saved.project.id).length).toBe(2);
	});

	test("maps QuotaExceededError and falls back to IDB projectBlobs when OPFS is unavailable", async () => {
		const idb = createFakeIndexedDb();
		const opfs = createFakeOpfsStorage();
		globalThis.indexedDB = idb.indexedDB;
		Object.defineProperty(navigator, "storage", {
			configurable: true,
			value: opfs.storageManager,
		});

		opfs.setFailNextWriteError(
			new DOMException("Disk full", "QuotaExceededError"),
		);
		await expect(
			saveProject({
				id: "quota-fail-proj",
				name: "Too Big",
				settings: pickProjectSettings(DEFAULT_SETTINGS),
				tracks: [makeTrack(0), null, null, null],
			}),
		).rejects.toThrow("Browser storage quota is full");
		expect(opfs.listOpfsFiles("quota-fail-proj")).toEqual([]);
		const opfsProjects = opfs.rootNode.children.get("projects");
		expect(
			opfsProjects?.kind === "directory" &&
				opfsProjects.children.has("quota-fail-proj"),
		).toBe(false);

		// Disable OPFS and verify IDB projectBlobs fallback round-trip
		Object.defineProperty(navigator, "storage", {
			configurable: true,
			value: undefined,
		});
		const fallbackSave = await saveProject({
			name: "Fallback Project",
			settings: pickProjectSettings(DEFAULT_SETTINGS),
			tracks: [null, null, makeTrack(2, "tenor-fallback"), null],
		});
		expect(idb.projectBlobsData.size).toBe(1);

		const loadedFallback = await loadProject(fallbackSave.project.id);
		expect(await loadedFallback.tracks[2]?.blob.text()).toBe("tenor-fallback");

		await deleteProject(fallbackSave.project.id);
		expect(idb.projectBlobsData.size).toBe(0);
	});

	test("rolls back OPFS blobs on IDB commit failure, cleans 0-byte OPFS stubs, and validates keys/blobs", async () => {
		const idb = createFakeIndexedDb();
		const opfs = createFakeOpfsStorage();
		globalThis.indexedDB = idb.indexedDB;
		Object.defineProperty(navigator, "storage", {
			configurable: true,
			value: opfs.storageManager,
		});

		idb.setFailPutError(
			"projects",
			new DOMException("Quota full", "QuotaExceededError"),
		);
		await expect(
			saveProject({
				id: "rollback-proj",
				name: "Rollback Test",
				settings: pickProjectSettings(DEFAULT_SETTINGS),
				tracks: [makeTrack(0, "rollback-bytes"), null, null, null],
			}),
		).rejects.toThrow("Browser storage quota is full");
		expect(opfs.listOpfsFiles("rollback-proj").length).toBe(0);
		const rootProjectsDir = opfs.rootNode.children.get("projects");
		expect(
			rootProjectsDir?.kind === "directory" &&
				rootProjectsDir.children.has("rollback-proj"),
		).toBe(false);
		idb.setFailPutError("projects", null);

		// Missing createWritable cleans up the 0-byte OPFS stub and falls back to IDB
		opfs.setWritableSupported(false);
		const stubFallback = await saveProject({
			name: "No Writable",
			settings: pickProjectSettings(DEFAULT_SETTINGS),
			tracks: [makeTrack(0, "idb-fallback"), null, null, null],
		});
		expect(opfs.listOpfsFiles(stubFallback.project.id).length).toBe(0);
		expect(idb.projectBlobsData.size).toBe(1);
		opfs.setWritableSupported(true);

		await expect(
			saveProject({
				id: "../evil",
				name: "Bad ID",
				settings: pickProjectSettings(DEFAULT_SETTINGS),
				tracks: [makeTrack(0), null, null, null],
			}),
		).rejects.toThrow("Invalid project identifier");
		await expect(deleteProject("../evil")).rejects.toThrow(
			"Invalid project identifier",
		);
		await expect(loadProject("../evil")).rejects.toThrow(
			"Saved project was not found",
		);

		await expect(
			saveProject({
				name: "Empty Blob",
				settings: pickProjectSettings(DEFAULT_SETTINGS),
				tracks: [makeTrack(0, ""), null, null, null],
			}),
		).rejects.toThrow("empty and cannot be saved");
	});
});
