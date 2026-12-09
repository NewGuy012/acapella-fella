import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App.tsx";
import {
	HeaderBar,
	MetronomePopover,
	SettingsPopover,
} from "./components/HeaderBar.tsx";
import { InfoModal } from "./components/InfoModal.tsx";
import { TrackTile } from "./components/TrackTile.tsx";
import { TransportBar } from "./components/TransportBar.tsx";
import { DEFAULT_EFFECTS } from "./lib/effects.ts";
import { DEFAULT_SETTINGS, type TrackItem } from "./lib/types.ts";

describe("App smoke render", () => {
	test("renders studio header, 4 track tiles, and transport bar", () => {
		const html = renderToStaticMarkup(<App />);
		expect(html).toContain("Acapella Fella");
		expect(html).toContain("Record Soprano");
		expect(html).toContain("Record Alto");
		expect(html).toContain("Record Tenor");
		expect(html).toContain("Record Bass");
		expect(html.match(/class="tile-controls"/g)?.length).toBe(4);
		expect(html).toContain("Play All");
		expect(html).toContain("<span>Export</span>");
		expect(html).toContain('aria-label="Export options"');
		expect(html).toContain('aria-haspopup="menu"');
		expect(html).toContain('aria-haspopup="dialog"');
		expect(DEFAULT_SETTINGS.metronomeEnabled).toBe(true);
		expect(html).toContain('aria-label="Info"');
		expect(html).toContain('aria-label="Settings"');
		expect(html).toContain("Metronome:");
		expect(html).toContain("Open metronome controls");
		expect(html).toContain("100");
		expect(html).toContain("4/4");
		expect(html).toContain("Overdub On");
		expect(html).not.toContain(">Metronome On<");
		expect(html).not.toContain(">Metronome Off<");
		expect(html).not.toContain("Metronome Sync On");
		expect(html).not.toContain("Metronome Sync Off");
		expect(html).not.toContain(">Controls<");
		expect(html.indexOf("Metronome:")).toBeGreaterThan(
			html.indexOf("Acapella Fella"),
		);
		expect(html.indexOf("Open metronome controls")).toBeGreaterThan(
			html.indexOf("Metronome:"),
		);
		expect(html.indexOf("Overdub On")).toBeGreaterThan(
			html.indexOf('class="header-actions"'),
		);
		expect(html.indexOf("Overdub On")).toBeLessThan(
			html.indexOf('aria-label="Info"'),
		);
		expect(html.indexOf("Overdub On")).toBeLessThan(html.indexOf("</header>"));
		expect(html).toContain("--grid-zoom:1");
		expect(html).toContain("--tile-aspect:16 / 9");
		expect(html).toContain('data-outline-mode="part"');
		expect(html).toContain("--part-accent:#22d3ee");
		expect(html).toContain('class="stage-zoom"');
		expect(html).not.toContain("Stage Zoom");
		expect(html).not.toContain("zoom-slider");
		expect(html).toContain('aria-label="Zoom out grid"');
		expect(html).toContain('aria-label="Grid zoom 100%"');
		expect(html).toContain('aria-label="Zoom in grid"');
		expect(html.indexOf('aria-label="Grid zoom 100%"')).toBeGreaterThan(
			html.indexOf('aria-label="Zoom out grid"'),
		);
		expect(html.indexOf('aria-label="Zoom in grid"')).toBeGreaterThan(
			html.indexOf('aria-label="Grid zoom 100%"'),
		);
		expect(html.indexOf('class="stage-zoom"')).toBeGreaterThan(
			html.indexOf("Record Bass"),
		);
		expect(html.indexOf('class="stage-zoom"')).toBeLessThan(
			html.indexOf("</main>"),
		);
		expect(html.indexOf('class="stage-zoom"')).toBeLessThan(
			html.indexOf("<footer"),
		);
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
		expect(html).toContain("current session");
		expect(html).toContain("delete and reset all recordings");
		expect(html).toContain("IndexedDB");
		expect(html).toContain('<details class="info-section" open="">');
		expect(html).not.toContain('<details class="info-section">');
		expect(html).toContain('<ul class="info-list">');
		expect(html).toContain('<li class="info-item">');
		expect(html.indexOf("Local-Only Storage")).toBeLessThan(
			html.indexOf('<span class="info-section-title">Overdub</span>'),
		);
		expect(
			html.indexOf('<span class="info-section-title">Overdub</span>'),
		).toBeLessThan(
			html.indexOf('<span class="info-section-title">Metronome</span>'),
		);
	});

	test("HeaderBar shows Stop Click chip in live strip and MetronomePopover contains Metronome and Sync toggles", () => {
		const headerHtml = renderToStaticMarkup(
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
		expect(headerHtml).toContain("Stop Click");
		expect(headerHtml).not.toContain("Metronome Sync Off");
		expect(headerHtml).not.toContain(">Metronome On<");
		expect(headerHtml).not.toContain("controls-trigger-btn");

		const defaultPopoverHtml = renderToStaticMarkup(
			<MetronomePopover
				settings={DEFAULT_SETTINGS}
				hasTracks={false}
				practiceClickActive={false}
				isBusyRecording={false}
				isExporting={false}
				isCalibrating={false}
				onUpdateSettings={() => undefined}
				onTapTempo={() => undefined}
				onTogglePracticeClick={() => undefined}
			/>,
		);
		expect(defaultPopoverHtml).toContain('class="metronome-popover"');
		expect(defaultPopoverHtml).toContain("Metronome On");
		expect(defaultPopoverHtml).toContain("Metronome Sync On");
		expect(defaultPopoverHtml).toContain(
			'<h3 class="popover-section-title">Tempo</h3>',
		);
		expect(defaultPopoverHtml).toContain(
			'<h3 class="popover-section-title">Toggle</h3>',
		);
		expect(defaultPopoverHtml).not.toContain(
			'<h3 class="popover-section-title">Metronome</h3>',
		);
		expect(defaultPopoverHtml).not.toContain("Tempo &amp; Click");
		expect(defaultPopoverHtml).toContain(
			'<h3 class="popover-section-title">Click</h3>',
		);
		expect(defaultPopoverHtml).toContain("Play Click During Playback?");
		expect(defaultPopoverHtml.indexOf(">Test<")).toBeGreaterThan(
			defaultPopoverHtml.indexOf(
				'<h3 class="popover-section-title">Tempo</h3>',
			),
		);
		expect(defaultPopoverHtml.indexOf(">Test<")).toBeLessThan(
			defaultPopoverHtml.indexOf('aria-label="Time signature"'),
		);
		expect(
			defaultPopoverHtml.indexOf('aria-label="Time signature"'),
		).toBeLessThan(defaultPopoverHtml.indexOf('aria-label="Tempo BPM"'));
		expect(defaultPopoverHtml.indexOf('aria-label="Tempo BPM"')).toBeLessThan(
			defaultPopoverHtml.indexOf(
				'<h3 class="popover-section-title">Toggle</h3>',
			),
		);
		expect(
			defaultPopoverHtml.indexOf(
				'<h3 class="popover-section-title">Toggle</h3>',
			),
		).toBeLessThan(defaultPopoverHtml.indexOf("Metronome On"));
		expect(defaultPopoverHtml.indexOf("Metronome On")).toBeLessThan(
			defaultPopoverHtml.indexOf(
				'<h3 class="popover-section-title">Click</h3>',
			),
		);
		expect(
			defaultPopoverHtml.indexOf("Play Click During Playback?"),
		).toBeGreaterThan(
			defaultPopoverHtml.indexOf(
				'<h3 class="popover-section-title">Click</h3>',
			),
		);

		const offPopoverHtml = renderToStaticMarkup(
			<MetronomePopover
				settings={{
					...DEFAULT_SETTINGS,
					metronomeEnabled: false,
					metronomeSync: false,
				}}
				hasTracks={false}
				practiceClickActive={false}
				isBusyRecording={false}
				isExporting={false}
				isCalibrating={false}
				onUpdateSettings={() => undefined}
				onTapTempo={() => undefined}
				onTogglePracticeClick={() => undefined}
			/>,
		);
		expect(offPopoverHtml).toContain("Metronome Off");
		expect(offPopoverHtml).toContain("Metronome Sync Off");

		const settingsHtml = renderToStaticMarkup(
			<SettingsPopover
				settings={{
					...DEFAULT_SETTINGS,
					trackOutlineMode: "custom",
				}}
				onUpdateSettings={() => undefined}
				isBusyRecording={false}
				isExporting={false}
				isCalibrating={false}
				calibrationError={null}
				onCalibrateSync={() => undefined}
				cameras={[]}
				microphones={[]}
			/>,
		);
		expect(settingsHtml).toContain("Track Color");
		expect(settingsHtml).not.toContain("Track Box Outline");
		expect(settingsHtml).not.toContain("Stage Zoom");
		expect(settingsHtml).not.toContain("zoom-control");
		expect(settingsHtml).toContain("Audio Sync");
		expect(settingsHtml).not.toContain("Auto: Device");
		expect(settingsHtml).toContain("Calibrate Sync");
		expect(settingsHtml.indexOf("Calibrate Sync")).toBeGreaterThan(
			settingsHtml.indexOf("Audio Sync"),
		);
		expect(settingsHtml.indexOf("Calibrate Sync")).toBeLessThan(
			settingsHtml.indexOf("Plays 4 quick clicks"),
		);
		expect(settingsHtml).toContain('aria-label="Custom track color"');

		const calibratedSettingsHtml = renderToStaticMarkup(
			<SettingsPopover
				settings={{
					...DEFAULT_SETTINGS,
					recordingLatencyMs: 90,
				}}
				onUpdateSettings={() => undefined}
				isBusyRecording={false}
				isExporting={false}
				isCalibrating={false}
				calibrationError={null}
				onCalibrateSync={() => undefined}
				cameras={[]}
				microphones={[]}
			/>,
		);
		expect(calibratedSettingsHtml).toContain("Calibrated: 90ms");
		expect(calibratedSettingsHtml).toContain("Reset");
	});

	test("TransportBar renders compact status pill and export reminder banner above Export only when all 4 tracks are ready", () => {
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
		expect(emptyHtml).not.toContain("Export to save");

		const partialHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={3}
				statusText="3/4 tracks ready"
			/>,
		);
		expect(partialHtml).toContain("status-pill has-unsaved");
		expect(partialHtml).toContain("3/4 tracks ready");
		expect(partialHtml).not.toContain('class="export-reminder-banner"');
		expect(partialHtml).not.toContain("Export to save");

		const allReadyHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={4}
				statusText="4/4 tracks ready"
			/>,
		);
		expect(allReadyHtml).toContain("status-pill has-unsaved");
		expect(allReadyHtml).toContain("4/4 tracks ready");
		expect(allReadyHtml).toContain('class="export-reminder-banner"');
		expect(allReadyHtml).toContain("Export to save");
		expect(allReadyHtml.indexOf("Export to save")).toBeGreaterThan(
			allReadyHtml.indexOf('class="split-btn-anchor"'),
		);
		expect(allReadyHtml.indexOf("Export to save")).toBeLessThan(
			allReadyHtml.indexOf("<span>Export</span>"),
		);

		const busyHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={4}
				isBusy
				statusText="Recording Bass"
			/>,
		);
		expect(busyHtml).not.toContain("Export to save");

		const errorHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={4}
				errorMessage="Export failed."
				statusText="4/4 tracks ready"
			/>,
		);
		expect(errorHtml).not.toContain("Export to save");
	});

	test("TrackTile renders playback and FX strip by default, disabled until a recorded track is idle", () => {
		const recordedTrack: TrackItem = {
			id: 0,
			blob: new Blob(["test"], { type: "video/webm" }),
			url: "blob:test-track",
			mimeType: "video/webm",
			durationSec: 4,
			trimStartSec: 0,
			trimEndSec: 4,
			volume: 0.85,
			muted: false,
			syncOffsetMs: 0,
			mirrored: true,
			effects: { ...DEFAULT_EFFECTS },
		};
		const baseProps = {
			slot: 0 as const,
			countInRemaining: 0,
			recordingElapsedSec: 0,
			referenceDurationSec: 0,
			isSoloPlaying: false,
			isPlayAllActive: false,
			currentTimeSec: 0,
			mirrorPreview: true,
			disableActions: false,
			onStartRecord: () => undefined,
			onStopRecord: () => undefined,
			onCancelCountIn: () => undefined,
			onToggleSolo: () => undefined,
			onDelete: () => undefined,
			onDownload: () => undefined,
			onPatchTrack: () => undefined,
			setRecordedVideoRef: () => undefined,
			setLivePreviewRef: () => undefined,
		};

		const emptyHtml = renderToStaticMarkup(
			<TrackTile {...baseProps} track={null} recordingPhase="idle" />,
		);
		expect(emptyHtml).toContain('class="tile-controls"');
		expect(emptyHtml).toContain('class="tile-mix-row"');
		expect(emptyHtml).toContain(
			'disabled="" aria-pressed="false" aria-label="Play this track solo"',
		);
		expect(emptyHtml).toContain('disabled="" aria-label="Soprano volume"');
		expect(emptyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);
		expect(emptyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Trim and sync"',
		);

		const recordingHtml = renderToStaticMarkup(
			<TrackTile
				{...baseProps}
				track={recordedTrack}
				recordingPhase="recording"
			/>,
		);
		expect(recordingHtml).toContain('class="tile-controls"');
		expect(recordingHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);

		const readyHtml = renderToStaticMarkup(
			<TrackTile {...baseProps} track={recordedTrack} recordingPhase="idle" />,
		);
		expect(readyHtml).toContain('class="tile-controls"');
		expect(readyHtml).not.toContain('disabled="" aria-label="Soprano volume"');
		expect(readyHtml).not.toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);
	});
});
