import { afterEach, describe, expect, test } from "bun:test";
import { registerEscapeHandler } from "./overlays.tsx";

describe("overlay escape stack", () => {
	const originalDocument = globalThis.document;

	afterEach(() => {
		globalThis.document = originalDocument;
	});

	test("dispatches Escape to the topmost active layer only and removes listener when empty", () => {
		const listeners = new Set<(event: KeyboardEvent) => void>();
		globalThis.document = {
			addEventListener: (_type: string, fn: (event: KeyboardEvent) => void) => {
				listeners.add(fn);
			},
			removeEventListener: (
				_type: string,
				fn: (event: KeyboardEvent) => void,
			) => {
				listeners.delete(fn);
			},
		} as unknown as Document;

		const closed: string[] = [];
		const unsubSidebar = registerEscapeHandler(() => closed.push("sidebar"));
		const unsubPopover = registerEscapeHandler(() => closed.push("popover"));
		const unsubModal = registerEscapeHandler(() => closed.push("modal"));
		expect(listeners.size).toBe(1);

		const fireEscape = () => {
			let prevented = false;
			for (const fn of [...listeners]) {
				fn({
					key: "Escape",
					preventDefault: () => {
						prevented = true;
					},
				} as unknown as KeyboardEvent);
			}
			return prevented;
		};

		expect(fireEscape()).toBe(true);
		expect(closed).toEqual(["modal"]);
		unsubModal();

		expect(fireEscape()).toBe(true);
		expect(closed).toEqual(["modal", "popover"]);
		unsubPopover();

		expect(fireEscape()).toBe(true);
		expect(closed).toEqual(["modal", "popover", "sidebar"]);
		unsubSidebar();
		expect(listeners.size).toBe(0);
	});
});
