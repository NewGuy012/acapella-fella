import { afterEach, describe, expect, test } from "bun:test";
import { loadSettings, saveSettings } from "./storage.ts";
import { DEFAULT_SETTINGS } from "./types.ts";

describe("settings storage", () => {
	const originalIndexedDb = globalThis.indexedDB;

	afterEach(() => {
		globalThis.indexedDB = originalIndexedDb;
	});

	test("upgrades legacy v1 database by deleting tracks store while keeping and updating settings", async () => {
		const stores = new Set(["tracks", "settings"]);
		const deletedStores: string[] = [];
		const settingsData = new Map<string, unknown>([["studio", { bpm: 112 }]]);
		let openedVersion = 0;
		let closeCalls = 0;

		globalThis.indexedDB = {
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
					transaction: () => {
						const tx: Record<string, unknown> = {
							objectStore: () => ({
								get: (key: string) => {
									const req = { result: settingsData.get(key) };
									queueMicrotask(() =>
										(tx.oncomplete as (() => void) | null)?.(),
									);
									return req;
								},
								put: (value: unknown, key: string) => {
									settingsData.set(key, value);
									queueMicrotask(() =>
										(tx.oncomplete as (() => void) | null)?.(),
									);
									return { result: key };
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

		expect(await loadSettings()).toEqual({ bpm: 112 });
		expect(openedVersion).toBe(2);
		expect(deletedStores).toEqual(["tracks"]);
		expect(stores.has("settings")).toBe(true);

		await saveSettings({ ...DEFAULT_SETTINGS, bpm: 132 });
		expect(settingsData.get("studio")).toEqual({
			...DEFAULT_SETTINGS,
			bpm: 132,
		});
		// 2 normal closes in withDb + 2 onversionchange closes
		expect(closeCalls).toBe(4);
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
});
