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
		expect(html).toContain("Clear All");
		expect(html).toContain("Overdub On");
		expect(html).toContain("Open metronome controls");
		expect(html).toContain('aria-label="Info"');
		expect(html).toContain('aria-label="Settings"');
		expect(html).toContain('class="stage-zoom"');
		expect(html).toContain("--grid-zoom:1");
		expect(html).toContain("--tile-aspect:16 / 9");
		expect(html).toContain('data-outline-mode="part"');
		expect(html).toContain("Isaiah 43:21 ESV");
	});

	test("InfoModal renders closed when hidden and explains studio settings when open", () => {
		expect(
			renderToStaticMarkup(
				<InfoModal open={false} onClose={() => undefined} />,
			),
		).toBe("");

		const html = renderToStaticMarkup(
			<InfoModal open onClose={() => undefined} />,
		);
		expect(html).toContain('role="dialog"');
		expect(html).toContain("Local-Only Storage");
		expect(html).toContain("current session");
		expect(html).toContain("IndexedDB");
		expect(html).toContain("Overdub On / Off");
		expect(html).toContain("Metronome On / Off");
		expect(html).toContain("Calibrate Sync");
		expect(html).toContain("Reverb");
		expect(html).toContain("Leveler On / Off");
		expect(html).toContain('<details class="info-section" open="">');
		expect(html).not.toContain('<details class="info-section">');
	});

	test("HeaderBar, MetronomePopover, and SettingsPopover reflect state branches", () => {
		const headerHtml = renderToStaticMarkup(
			<HeaderBar
				settings={{
					...DEFAULT_SETTINGS,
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
		expect(defaultPopoverHtml).toContain("Metronome On");
		expect(defaultPopoverHtml).toContain("Metronome Sync On");
		expect(defaultPopoverHtml).toContain("Play Click During Playback?");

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

		const customSettingsHtml = renderToStaticMarkup(
			<SettingsPopover
				settings={{
					...DEFAULT_SETTINGS,
					trackOutlineMode: "custom",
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
		expect(customSettingsHtml).toContain('aria-label="Custom track color"');
		expect(customSettingsHtml).toContain("Calibrated: 90ms");
		expect(customSettingsHtml).toContain("Reset");
	});

	test("TransportBar gates export reminder banner on all 4 idle, error-free tracks", () => {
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
		expect(partialHtml).not.toContain('class="export-reminder-banner"');
		expect(partialHtml).not.toContain("Export to save");

		const allReadyHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={4}
				statusText="4/4 tracks ready"
			/>,
		);
		expect(allReadyHtml).toContain('class="export-reminder-banner"');
		expect(allReadyHtml).toContain("Export to save");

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
		expect(recordingHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);

		const readyHtml = renderToStaticMarkup(
			<TrackTile {...baseProps} track={recordedTrack} recordingPhase="idle" />,
		);
		expect(readyHtml).not.toContain('disabled="" aria-label="Soprano volume"');
		expect(readyHtml).not.toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);
	});
});
