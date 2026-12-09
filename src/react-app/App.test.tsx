import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App.tsx";
import { InfoModal } from "./components/InfoModal.tsx";

describe("App smoke render", () => {
	test("renders studio header, 4 track tiles, and transport bar", () => {
		const html = renderToStaticMarkup(<App />);
		expect(html).toContain("Acapella Fella");
		expect(html).toContain("Record Soprano");
		expect(html).toContain("Record Alto");
		expect(html).toContain("Record Tenor");
		expect(html).toContain("Record Bass");
		expect(html).toContain("Play All");
		expect(html).toContain("Export 2x2");
		expect(html).toContain("Metronome Sync On");
		expect(html).toContain('aria-label="Export options"');
		expect(html).toContain('aria-haspopup="menu"');
		expect(html).toContain('aria-label="Grid zoom"');
		expect(html).toContain("--grid-zoom:1");
		const headerCloseIndex = html.indexOf("</header>");
		const infoIndex = html.indexOf('aria-haspopup="dialog"');
		const settingsIndex = html.indexOf("Audio / Cam");
		const footerOpenIndex = html.indexOf("<footer");
		const statusPillIndex = html.indexOf('class="status-pill"');
		const clearAllIndex = html.indexOf("Clear All");
		expect(infoIndex).toBeGreaterThan(-1);
		expect(infoIndex).toBeLessThan(settingsIndex);
		expect(settingsIndex).toBeLessThan(headerCloseIndex);
		expect(html.indexOf('class="header-controls"')).toBeGreaterThan(
			headerCloseIndex,
		);
		expect(clearAllIndex).toBeGreaterThan(footerOpenIndex);
		expect(clearAllIndex).toBeGreaterThan(statusPillIndex);
	});

	test("InfoModal renders closed when hidden and explains metronome, overdub, and FX settings when open", () => {
		expect(
			renderToStaticMarkup(
				<InfoModal open={false} onClose={() => undefined} />,
			),
		).toBe("");

		const html = renderToStaticMarkup(
			<InfoModal open onClose={() => undefined} />,
		);
		expect(html).toContain('role="dialog"');
		expect(html).toContain("Metronome On / Off");
		expect(html).toContain("Test / Stop Click");
		expect(html).toContain("Play Click");
		expect(html).toContain("Metronome Sync On / Off");
		expect(html).toContain("Calibrate Sync (Audio / Cam)");
		expect(html).toContain("Overdub On / Off");
		expect(html).toContain("Reverb");
		expect(html).toContain("Echo (Mix &amp; Delay)");
		expect(html).toContain("Tone");
		expect(html).toContain("Leveler On / Off");
		expect(html).toContain("Local-Only Storage");
		expect(html).toContain("IndexedDB");
	});
});
