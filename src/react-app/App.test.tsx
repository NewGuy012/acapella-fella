import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App.tsx";
import { HeaderBar } from "./components/HeaderBar.tsx";
import { InfoModal } from "./components/InfoModal.tsx";
import { TransportBar } from "./components/TransportBar.tsx";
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
		expect(html).toContain('aria-label="Export options"');
		expect(html).toContain('aria-haspopup="menu"');
		expect(html).toContain('aria-haspopup="dialog"');
		expect(html).toContain('aria-label="Info"');
		expect(html).toContain('aria-label="Settings"');
		expect(html).toContain("Metronome On");
		expect(html).toContain("100");
		expect(html).toContain("4/4");
		expect(html).toContain("Overdub On");
		expect(html).toContain("Metronome Sync On");
		expect(html).not.toContain(">Controls<");
		expect(html.indexOf("Metronome On")).toBeGreaterThan(
			html.indexOf("Acapella Fella"),
		);
		expect(html.indexOf("Metronome Sync On")).toBeGreaterThan(
			html.indexOf("Overdub On"),
		);
		expect(html.indexOf("Metronome Sync On")).toBeLessThan(
			html.indexOf("</header>"),
		);
		expect(html).toContain("--grid-zoom:1");
		expect(html).toContain("--tile-aspect:16 / 9");
		expect(html).toContain('data-outline-mode="part"');
		expect(html).toContain("--part-accent:#22d3ee");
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
		expect(html).toContain('<ul class="info-list">');
		expect(html).toContain('<li class="info-item">');
		expect(html.indexOf("Local-Only Storage")).toBeLessThan(
			html.indexOf("Metronome"),
		);
	});

	test("HeaderBar shows Stop Click chip and Metronome Sync status in live strip", () => {
		const html = renderToStaticMarkup(
			<HeaderBar
				settings={{
					...DEFAULT_SETTINGS,
					gridZoom: 1.25,
					metronomeSync: false,
				}}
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
		expect(html).toContain("Stop Click");
		expect(html).toContain("Metronome Sync Off");
		expect(html).not.toContain("controls-trigger-btn");
	});

	test("TransportBar renders compact status pill and export reminder banner above Export when tracks exist", () => {
		const baseProps = {
			isPlayingAll: false,
			isBusy: false,
			exportProgress: null,
			exportDimensions: { width: 1280, height: 720 },
			masterTime: 0,
			masterDuration: 0,
			loopPlayback: false,
			errorMessage: null,
			onTogglePlayAll: () => undefined,
			onRestart: () => undefined,
			onSeek: () => undefined,
			onToggleLoop: () => undefined,
			onClearAll: () => undefined,
			onExport: () => undefined,
			onCancelExport: () => undefined,
			onDismissError: () => undefined,
		};

		const emptyHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={0}
				statusText="0/4 tracks ready"
			/>,
		);
		expect(emptyHtml).toContain("0/4 tracks ready");
		expect(emptyHtml).not.toContain("has-unsaved");
		expect(emptyHtml).not.toContain("Export before refresh");

		const recordedHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={2}
				statusText="2/4 tracks ready"
			/>,
		);
		expect(recordedHtml).toContain("status-pill has-unsaved");
		expect(recordedHtml).toContain("2/4 tracks ready");
		expect(recordedHtml).toContain('class="export-reminder-banner"');
		expect(recordedHtml).toContain("Export before refresh");
		expect(recordedHtml.indexOf("Export before refresh")).toBeGreaterThan(
			recordedHtml.indexOf('class="split-btn-anchor"'),
		);
		expect(recordedHtml.indexOf("Export before refresh")).toBeLessThan(
			recordedHtml.indexOf("<span>Export</span>"),
		);

		const busyHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={2}
				isBusy
				statusText="Recording Tenor"
			/>,
		);
		expect(busyHtml).not.toContain("Export before refresh");

		const errorHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={2}
				errorMessage="Export failed."
				statusText="2/4 tracks ready"
			/>,
		);
		expect(errorHtml).not.toContain("Export before refresh");
	});
});
