import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App.tsx";
import {
	HeaderBar,
	MetronomePopover,
	SettingsPopover,
} from "./components/HeaderBar.tsx";
import { InfoModal } from "./components/InfoModal.tsx";
import {
	SaveProjectModal,
	UnsavedChangesModal,
} from "./components/ProjectDialogs.tsx";
import { ProjectsSidebar } from "./components/ProjectsSidebar.tsx";
import {
	TrackEqDrawer,
	TrackFxDrawer,
	TrackTile,
	TrackVolumePopover,
} from "./components/TrackTile.tsx";
import { TransportBar } from "./components/TransportBar.tsx";
import { DEFAULT_EFFECTS, FX_PRESETS } from "./lib/effects.ts";
import { pickProjectSettings } from "./lib/timeline.ts";
import {
	DEFAULT_SETTINGS,
	type ProjectRecord,
	SLOT_ACCENTS,
	type TrackItem,
} from "./lib/types.ts";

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
		expect(html).toContain("projects-sidebar is-collapsed");
		expect(html).toContain('class="studio-body"');
		expect(html).toContain("Expand recordings sidebar");
		expect(html).toContain("Save recording");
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
		expect(html).toContain("OPFS");
		expect(html).toContain("IndexedDB");
		expect(html).toContain("Recordings &amp; Backups");
		expect(html).toContain(".acapella.zip");
		expect(html).toContain("Overdub On / Off");
		expect(html).toContain("Metronome On / Off");
		expect(html).toContain("Calibrate Sync");
		expect(html).toContain("Reverb");
		expect(html).toContain("Concert Hall");
		expect(html).toContain("Studio");
		expect(html).toContain("Leveler On / Off");
		expect(html).toContain("EQ (High, Mid, Bass)");
		expect(html).toContain('<details class="info-section" open="">');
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
				activeProjectName="Hymn 1"
				isDirty
			/>,
		);
		expect(headerHtml).toContain("Stop Click");
		expect(headerHtml).toContain("Hymn 1 • Unsaved");
		expect(headerHtml).not.toContain("settings-sync-dot");
		expect(headerHtml).toContain("Overdub sync uncalibrated");

		const calibratedHeaderHtml = renderToStaticMarkup(
			<HeaderBar
				settings={{
					...DEFAULT_SETTINGS,
					recordingLatencyMs: 90,
				}}
				onUpdateSettings={() => undefined}
				onTapTempo={() => undefined}
				activeBeat={null}
				practiceClickActive={false}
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
				activeProjectName={null}
				isDirty={false}
			/>,
		);
		expect(calibratedHeaderHtml).not.toContain("settings-sync-dot");
		expect(calibratedHeaderHtml).not.toContain("Overdub sync uncalibrated");
		expect(calibratedHeaderHtml).toContain("4-Track SATB Vocal Studio");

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
		expect(defaultPopoverHtml.indexOf("tempo-test-btn")).toBeGreaterThan(
			defaultPopoverHtml.indexOf("Tap"),
		);
		expect(defaultPopoverHtml.indexOf("tempo-test-btn")).toBeLessThan(
			defaultPopoverHtml.indexOf("Toggle"),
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
		expect(customSettingsHtml).toContain("Decrease recording latency by 10ms");
		expect(customSettingsHtml).toContain("Increase recording latency by 10ms");
		expect(customSettingsHtml).toContain("Reset");

		const autoSettingsHtml = renderToStaticMarkup(
			<SettingsPopover
				settings={DEFAULT_SETTINGS}
				onUpdateSettings={() => undefined}
				isBusyRecording={false}
				isExporting={false}
				isCalibrating={false}
				calibrationError={null}
				estimatedLatencyMs={72}
				onCalibrateSync={() => undefined}
				cameras={[]}
				microphones={[]}
			/>,
		);
		expect(autoSettingsHtml).toContain("Auto: ~72ms");
		expect(autoSettingsHtml).toContain("Uncalibrated");
		expect(autoSettingsHtml).not.toContain("Reset");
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
		expect(emptyHtml).toContain('class="ghost-btn is-danger"');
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

		const savedCleanHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={2}
				hasUnsavedChanges={false}
				statusText="2/4 tracks ready"
			/>,
		);
		expect(savedCleanHtml).not.toContain("has-unsaved");

		const savedAllCleanHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={4}
				hasUnsavedChanges={false}
				statusText="4/4 tracks ready"
			/>,
		);
		expect(savedAllCleanHtml).not.toContain("has-unsaved");
		expect(savedAllCleanHtml).not.toContain("Export to save");

		const eagerPrepHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={4}
				isPreparingPlayAll
				statusText="Preparing playback..."
			/>,
		);
		expect(eagerPrepHtml).toContain("play-all-btn is-preparing");
		expect(eagerPrepHtml).toContain('aria-busy="true"');
		expect(eagerPrepHtml).toContain("<span>Preparing...</span>");
		expect(eagerPrepHtml).toContain("Preparing playback...");
		expect(eagerPrepHtml).toContain(
			'<button type="button" class="play-all-btn is-preparing" disabled=""',
		);
		expect(eagerPrepHtml).toContain(
			'<button type="button" class="ghost-btn" title="Restart from 0:00">',
		);
		expect(eagerPrepHtml).toContain(
			'<button type="button" class="ghost-btn is-danger" title="Remove all recorded tracks">',
		);
		expect(eagerPrepHtml).not.toContain("split-btn-group is-disabled");

		const clickPrepHtml = renderToStaticMarkup(
			<TransportBar
				{...baseProps}
				recordedCount={4}
				isPlayingAll
				isPreparingPlayAll
				statusText="Preparing playback..."
			/>,
		);
		expect(clickPrepHtml).toContain("play-all-btn is-preparing");
		expect(clickPrepHtml).toContain("<span>Preparing...</span>");
		expect(clickPrepHtml).not.toContain("Pause All");
		expect(clickPrepHtml).toContain(
			'<button type="button" class="ghost-btn" disabled="" title="Restart from 0:00">',
		);
	});

	test("ProjectsSidebar and project dialogs render empty, populated, save, and 0-track unsaved states", () => {
		const sampleProject: ProjectRecord = {
			id: "proj-1",
			name: "Sunday Quartet",
			createdAt: Date.now() - 60_000,
			updatedAt: Date.now() - 30_000,
			totalSizeBytes: 12 * 1024 * 1024,
			settings: pickProjectSettings(DEFAULT_SETTINGS),
			tracks: [
				{
					id: 0,
					mimeType: "video/webm",
					durationSec: 10,
					trimStartSec: 0,
					trimEndSec: 10,
					volume: 1,
					muted: false,
					syncOffsetMs: 0,
					mirrored: true,
					effects: { ...DEFAULT_EFFECTS },
					blobKey: "blob-0",
					sizeBytes: 12 * 1024 * 1024,
				},
				null,
				null,
				null,
			],
		};

		const baseSidebarProps = {
			activeProjectId: null,
			activeProjectName: "",
			isDirty: false,
			recordedCount: 0,
			isBusy: false,
			storageEstimate: null,
			onToggleOpen: () => undefined,
			onClose: () => undefined,
			onNewProject: () => undefined,
			onSaveProject: () => undefined,
			onSaveAsProject: () => undefined,
			onLoadProject: () => undefined,
			onRenameProject: () => undefined,
			onDuplicateProject: () => undefined,
			onDeleteProject: () => undefined,
			onExportProjectZip: () => undefined,
			onImportProjectZip: () => undefined,
		};

		const collapsedRailHtml = renderToStaticMarkup(
			<ProjectsSidebar
				{...baseSidebarProps}
				open={false}
				projects={[sampleProject]}
				activeProjectId="proj-1"
				activeProjectName="Sunday Quartet"
				isDirty
				recordedCount={1}
			/>,
		);
		expect(collapsedRailHtml).toContain("projects-sidebar is-collapsed");
		expect(collapsedRailHtml).toContain("Expand recordings sidebar");
		expect(collapsedRailHtml).toContain("projects-rail-badge");
		expect(collapsedRailHtml).toContain("projects-rail-dirty-dot");

		const emptySidebarHtml = renderToStaticMarkup(
			<ProjectsSidebar
				{...baseSidebarProps}
				open
				projects={[]}
				storageEstimate={{ usageBytes: 0, quotaBytes: 1000 }}
			/>,
		);
		expect(emptySidebarHtml).toContain("Recordings");
		expect(emptySidebarHtml).toContain("Saved Recordings");
		expect(emptySidebarHtml).toContain(
			'class="projects-section-badge">0</span>',
		);
		expect(emptySidebarHtml).toContain('class="projects-nav-list"');
		expect(emptySidebarHtml.match(/class="projects-nav-row"/g)?.length).toBe(3);
		expect(emptySidebarHtml).toContain("Local: 0 B");
		expect(emptySidebarHtml).toContain("0%");

		const populatedSidebarHtml = renderToStaticMarkup(
			<ProjectsSidebar
				{...baseSidebarProps}
				open
				projects={[sampleProject]}
				activeProjectId="proj-1"
				activeProjectName="Sunday Quartet"
				recordedCount={1}
				storageEstimate={{
					usageBytes: 12 * 1024 * 1024,
					quotaBytes: 100 * 1024 * 1024,
				}}
			/>,
		);
		expect(populatedSidebarHtml).toContain("Saved Recordings");
		expect(populatedSidebarHtml).toContain(
			'aria-label="Sort recordings oldest to newest"',
		);
		expect(populatedSidebarHtml).toContain('aria-pressed="false"');
		expect(populatedSidebarHtml).toContain(
			'class="projects-section-badge">1</span>',
		);
		expect(populatedSidebarHtml).toContain("Sunday Quartet");
		expect(populatedSidebarHtml).toContain("100 BPM · 12 MB · now");
		expect(populatedSidebarHtml).toContain("Local: 12 MB");
		expect(populatedSidebarHtml).toContain("12%");
		expect(populatedSidebarHtml).toContain("Save As");
		expect(
			populatedSidebarHtml.match(/class="projects-nav-row"/g)?.length,
		).toBe(4);

		const baseTime = 1_700_000_000_000;
		const newestFirstProjects = Array.from({ length: 5 }, (_, index) => {
			const songNumber = 5 - index;
			return {
				...sampleProject,
				id: `proj-${songNumber}`,
				name: `Song ${songNumber}`,
				createdAt: baseTime + songNumber * 1000,
				updatedAt: baseTime + songNumber * 1000,
			};
		});
		const extractTitleColors = (html: string) =>
			Array.from(
				html.matchAll(/<span class="project-card-name" style="color:([^"]+)"/g),
				(match) => match[1],
			);
		const cycledSidebarHtml = renderToStaticMarkup(
			<ProjectsSidebar
				{...baseSidebarProps}
				open
				projects={newestFirstProjects}
			/>,
		);
		expect(extractTitleColors(cycledSidebarHtml)).toEqual([
			SLOT_ACCENTS[0].color,
			SLOT_ACCENTS[3].color,
			SLOT_ACCENTS[2].color,
			SLOT_ACCENTS[1].color,
			SLOT_ACCENTS[0].color,
		]);

		const reorderedAfterEditProjects = [
			{ ...newestFirstProjects[3], updatedAt: baseTime + 10_000 },
			...newestFirstProjects.slice(0, 3),
			newestFirstProjects[4],
		];
		const reorderedSidebarHtml = renderToStaticMarkup(
			<ProjectsSidebar
				{...baseSidebarProps}
				open
				projects={reorderedAfterEditProjects}
			/>,
		);
		expect(extractTitleColors(reorderedSidebarHtml)).toEqual([
			SLOT_ACCENTS[1].color,
			SLOT_ACCENTS[0].color,
			SLOT_ACCENTS[3].color,
			SLOT_ACCENTS[2].color,
			SLOT_ACCENTS[0].color,
		]);

		const saveModalHtml = renderToStaticMarkup(
			<SaveProjectModal
				mode="save"
				initialName="Song 1"
				isBusy={false}
				onConfirm={() => undefined}
				onCancel={() => undefined}
			/>,
		);
		expect(saveModalHtml).toContain("Save Recording");
		expect(saveModalHtml).toContain('value="Song 1"');

		const unsavedZeroTrackHtml = renderToStaticMarkup(
			<UnsavedChangesModal
				open
				targetLabel='switch to "Sunday Quartet"'
				needsProjectName={false}
				defaultName="Song 1"
				recordedCount={0}
				isBusy={false}
				onSaveAndContinue={() => undefined}
				onDiscardAndContinue={() => undefined}
				onCancel={() => undefined}
			/>,
		);
		expect(unsavedZeroTrackHtml).toContain("Record at least 1 track");
		expect(unsavedZeroTrackHtml).toContain("Discard &amp; Switch");
		expect(unsavedZeroTrackHtml).toContain("Save &amp; Switch");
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
			canApplyEffectsToAll: false,
			canApplyEqToAll: false,
			onStartRecord: () => undefined,
			onStopRecord: () => undefined,
			onCancelCountIn: () => undefined,
			onToggleSolo: () => undefined,
			onDelete: () => undefined,
			onDownload: () => undefined,
			onPatchTrack: () => undefined,
			onApplyEffectsToAll: () => undefined,
			onApplyEqToAll: () => undefined,
			setRecordedVideoRef: () => undefined,
			setLivePreviewRef: () => undefined,
		};

		const emptyHtml = renderToStaticMarkup(
			<TrackTile {...baseProps} track={null} recordingPhase="idle" />,
		);
		expect(emptyHtml).toContain('class="tile-controls"');
		expect(emptyHtml).toContain('class="tile-mix-row"');
		expect(emptyHtml).not.toContain('class="volume-slider"');
		expect(emptyHtml).not.toContain('class="volume-popover"');
		expect(emptyHtml).not.toContain('class="tile-progress-scrubber');
		expect(emptyHtml).toContain(
			'disabled="" aria-pressed="false" aria-label="Play this track solo"',
		);
		expect(emptyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Volume"',
		);
		expect(emptyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);
		expect(emptyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Equalizer"',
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
		expect(recordingHtml).not.toContain('class="volume-slider"');
		expect(recordingHtml).not.toContain('class="tile-progress-scrubber');
		expect(recordingHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Volume"',
		);
		expect(recordingHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);
		expect(recordingHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Equalizer"',
		);

		const readyHtml = renderToStaticMarkup(
			<TrackTile
				{...baseProps}
				track={recordedTrack}
				currentTimeSec={1.5}
				recordingPhase="idle"
			/>,
		);
		expect(readyHtml).not.toContain('class="volume-slider"');
		expect(readyHtml).not.toContain('class="volume-popover"');
		expect(readyHtml).toContain('aria-label="Soprano playback slider"');
		expect(readyHtml).toContain('aria-valuetext="0:01.5 of 0:04.0"');
		expect(readyHtml).not.toContain(
			'disabled="" aria-label="Soprano playback slider"',
		);
		expect(readyHtml).toContain('aria-expanded="false" aria-label="Volume"');
		expect(readyHtml).not.toContain(
			'disabled="" aria-expanded="false" aria-label="Volume"',
		);
		expect(readyHtml).not.toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);
		expect(readyHtml).not.toContain(
			'disabled="" aria-expanded="false" aria-label="Equalizer"',
		);

		const busyHtml = renderToStaticMarkup(
			<TrackTile
				{...baseProps}
				track={recordedTrack}
				recordingPhase="idle"
				disableActions
			/>,
		);
		expect(busyHtml).toContain(
			'disabled="" aria-label="Soprano playback slider"',
		);
		expect(busyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Volume"',
		);
		expect(busyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Sound effects"',
		);
		expect(busyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Equalizer"',
		);
		expect(busyHtml).toContain(
			'disabled="" aria-expanded="false" aria-label="Trim and sync"',
		);

		const mutedReadyHtml = renderToStaticMarkup(
			<TrackTile
				{...baseProps}
				track={{ ...recordedTrack, muted: true }}
				recordingPhase="idle"
			/>,
		);
		expect(mutedReadyHtml).toContain(
			'aria-expanded="false" aria-label="Volume (muted)"',
		);
	});

	test("TrackVolumePopover renders floating slider, mute toggle, and volume/muted readout", () => {
		const activeHtml = renderToStaticMarkup(
			<TrackVolumePopover
				slotLabel="Soprano"
				volume={0.85}
				muted={false}
				disabled={false}
				onChangeVolume={() => undefined}
				onToggleMute={() => undefined}
			/>,
		);
		expect(activeHtml).toContain('class="volume-popover"');
		expect(activeHtml).toContain('aria-label="Soprano volume controls"');
		expect(activeHtml).toContain('aria-label="Mute Soprano"');
		expect(activeHtml).toContain('aria-pressed="false"');
		expect(activeHtml).toContain('aria-label="Soprano volume"');
		expect(activeHtml).toContain("85%");

		const mutedHtml = renderToStaticMarkup(
			<TrackVolumePopover
				slotLabel="Soprano"
				volume={0.85}
				muted
				disabled={false}
				onChangeVolume={() => undefined}
				onToggleMute={() => undefined}
			/>,
		);
		expect(mutedHtml).toContain('aria-label="Unmute Soprano"');
		expect(mutedHtml).toContain('aria-pressed="true"');
		expect(mutedHtml).toContain('class="volume-slider is-muted"');
		expect(mutedHtml).toContain("Muted");
	});

	test("TrackFxDrawer combines sound effects into one dropdown with classical presets, Custom fallback, and Add to All button", () => {
		const dryDrawerHtml = renderToStaticMarkup(
			<TrackFxDrawer
				slotLabel="Soprano"
				effects={DEFAULT_EFFECTS}
				disabled={false}
				canApplyToAll={false}
				onChangeEffects={() => undefined}
				onApplyToAll={() => undefined}
			/>,
		);
		expect(dryDrawerHtml).toContain('aria-label="Soprano sound effects"');
		expect(dryDrawerHtml).toContain("<select");
		expect(dryDrawerHtml).toContain("Concert Hall");
		expect(dryDrawerHtml).toContain("Studio");
		expect(dryDrawerHtml).not.toContain('value="custom"');
		expect(dryDrawerHtml).toContain("Add to All");
		expect(dryDrawerHtml).toContain(
			'class="mini-btn fx-apply-all-btn" disabled=""',
		);
		for (const preset of FX_PRESETS) {
			expect(dryDrawerHtml).toContain(`<option value="${preset.id}"`);
		}

		// EQ adjustments keep the FX preset selected rather than turning Effect into Custom.
		const dryWithEqHtml = renderToStaticMarkup(
			<TrackFxDrawer
				slotLabel="Soprano"
				effects={{ ...DEFAULT_EFFECTS, eqBassDb: 4, eqHighDb: -2 }}
				disabled={false}
				canApplyToAll={false}
				onChangeEffects={() => undefined}
				onApplyToAll={() => undefined}
			/>,
		);
		expect(dryWithEqHtml).not.toContain('value="custom"');
		expect(dryWithEqHtml).toContain('<option value="dry" selected="">Dry');

		const customDrawerHtml = renderToStaticMarkup(
			<TrackFxDrawer
				slotLabel="Soprano"
				effects={{ ...DEFAULT_EFFECTS, reverb: 0.43 }}
				disabled={false}
				canApplyToAll
				onChangeEffects={() => undefined}
				onApplyToAll={() => undefined}
			/>,
		);
		expect(customDrawerHtml).toContain(
			'<option value="custom" disabled="" selected="">Custom</option>',
		);
		expect(customDrawerHtml).toContain(
			'<button type="button" class="mini-btn fx-apply-all-btn"',
		);
		expect(customDrawerHtml).not.toContain(
			'class="mini-btn fx-apply-all-btn" disabled=""',
		);
	});

	test("TrackEqDrawer renders High, Mid, Bass sliders (-12..12 dB) with Reset and Add to All controls", () => {
		const flatHtml = renderToStaticMarkup(
			<TrackEqDrawer
				slotLabel="Alto"
				effects={DEFAULT_EFFECTS}
				disabled={false}
				canApplyToAll={false}
				onChangeEffects={() => undefined}
				onApplyToAll={() => undefined}
			/>,
		);
		expect(flatHtml).toContain("3-Band EQ");
		expect(flatHtml).toContain('aria-label="Alto high EQ"');
		expect(flatHtml).toContain('aria-label="Alto mid EQ"');
		expect(flatHtml).toContain('aria-label="Alto bass EQ"');
		expect(
			flatHtml.indexOf("High") < flatHtml.indexOf("Mid") &&
				flatHtml.indexOf("Mid") < flatHtml.indexOf("Bass"),
		).toBe(true);
		expect(flatHtml).toContain('min="-12" max="12" step="1"');
		expect(flatHtml).toContain("<strong>0 dB</strong>");
		expect(flatHtml).toContain('class="mini-btn" disabled=""');
		expect(flatHtml).toContain('class="mini-btn fx-apply-all-btn" disabled=""');

		const editedHtml = renderToStaticMarkup(
			<TrackEqDrawer
				slotLabel="Alto"
				effects={{ ...DEFAULT_EFFECTS, eqHighDb: 4, eqMidDb: 0, eqBassDb: -3 }}
				disabled={false}
				canApplyToAll
				onChangeEffects={() => undefined}
				onApplyToAll={() => undefined}
			/>,
		);
		expect(editedHtml).toContain("<strong>+4 dB</strong>");
		expect(editedHtml).toContain("<strong>0 dB</strong>");
		expect(editedHtml).toContain("<strong>-3 dB</strong>");
		expect(editedHtml).not.toContain('class="mini-btn" disabled=""');
		expect(editedHtml).not.toContain(
			'class="mini-btn fx-apply-all-btn" disabled=""',
		);
	});
});
