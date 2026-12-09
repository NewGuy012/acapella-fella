import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App.tsx";
import { HeaderBar } from "./components/HeaderBar.tsx";
import { InfoModal } from "./components/InfoModal.tsx";
import { DEFAULT_SETTINGS } from "./lib/types.ts";

describe("App smoke render", () => {
	test("renders studio header, 4 track tiles, and transport bar", () => {
		const html = renderToStaticMarkup(<App />);
		expect(html).toContain("Acapella Fella");
		expect(html).toContain("Record Soprano");
		expect(html).toContain("Record Alto");
		expect(html).toContain("Record Tenor");
		expect(html).toContain("Record Bass");
		expect(html).toContain("Play All");
		expect(html).toContain("<span>Export</span>");
		expect(html).not.toContain("<span>Export 2x2</span>");
		expect(html).toContain('aria-label="Export options"');
		expect(html).toContain('aria-haspopup="menu"');
		expect(html).toContain('aria-haspopup="dialog"');
		expect(html).toContain('aria-label="Info"');
		expect(html).toContain('aria-label="Settings"');
		expect(html).not.toContain("<span>Info</span>");
		expect(html).not.toContain("<span>Settings</span>");
		expect(html).not.toContain("Audio / Cam");
		expect(html).toContain("Metronome On");
		expect(html).toContain("100");
		expect(html).toContain("4/4");
		expect(html).toContain("Overdub On");
		expect(html).toContain("Controls");
		expect(html).not.toContain("header-controls");
		expect(html.indexOf("Metronome On")).toBeGreaterThan(
			html.indexOf("Acapella Fella"),
		);
		expect(html.indexOf("Controls")).toBeLessThan(html.indexOf("</header>"));
		expect(html).toContain("--grid-zoom:1");
		expect(html).toContain("--tile-aspect:16 / 9");
		expect(html).toContain('data-outline-mode="part"');
		expect(html).toContain("--part-accent:#22d3ee");
		expect(html).not.toContain("--slot-accent:");
		expect(html.indexOf("<span>Export</span>")).toBeGreaterThan(
			html.indexOf("<footer"),
		);
		expect(html.indexOf("<span>Export</span>")).toBeLessThan(
			html.indexOf("Clear All"),
		);
		expect(html).toContain("Clear All");
		expect(html).toContain(
			"The people whom I formed for myself that they might declare my praise.",
		);
		expect(html).toContain("Isaiah 43:21 ESV");
		expect(html.indexOf("Isaiah 43:21 ESV")).toBeGreaterThan(
			html.indexOf("Clear All"),
		);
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
		expect(html).toContain("Tap");
		expect(html).toContain("Test / Stop Click");
		expect(html).toContain("Play Click");
		expect(html).toContain("Metronome Sync On / Off");
		expect(html).toContain("Calibrate Sync");
		expect(html).toContain("Overdub On / Off");
		expect(html).toContain("Reverb");
		expect(html).toContain("Echo (Mix &amp; Delay)");
		expect(html).toContain("Tone");
		expect(html).toContain("Leveler On / Off");
		expect(html).toContain("Local-Only Storage");
		expect(html).toContain("IndexedDB");
		expect(html).toContain('<details class="info-section">');
		expect(html).not.toContain("<details open");
		expect(html).toContain('<ul class="info-list">');
		expect(html).toContain('<li class="info-item">');
		expect(html).not.toContain("<dl");
		expect(html.indexOf("Local-Only Storage")).toBeLessThan(
			html.indexOf("Metronome"),
		);

		const activeClickHtml = renderToStaticMarkup(
			<HeaderBar
				settings={{ ...DEFAULT_SETTINGS, gridZoom: 1.25 }}
				onUpdateSettings={() => undefined}
				onTapTempo={() => undefined}
				activeBeat={null}
				practiceClickActive
				onTogglePracticeClick={() => undefined}
				hasTracks={false}
				isBusyRecording={false}
				isExporting={false}
				isCalibrating={false}
				calibrationError={null}
				onCalibrateSync={() => undefined}
				cameras={[]}
				microphones={[]}
				onRefreshDevices={() => undefined}
			/>,
		);
		expect(activeClickHtml).toContain("Stop Click");
		expect(activeClickHtml).toContain("controls-trigger-btn is-active");
	});
});
