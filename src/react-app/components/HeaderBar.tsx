import { useCallback, useEffect, useRef, useState } from "react";
import logoUrl from "../../../public/logo.svg";
import { clampBpm, clampGridZoom, getBeatsPerBar } from "../lib/timeline.ts";
import {
	DEFAULT_GRID_ZOOM,
	getVideoDimensions,
	MAX_BPM,
	MAX_GRID_ZOOM,
	MIN_BPM,
	MIN_GRID_ZOOM,
	type StudioSettings,
	TIME_SIGNATURES,
	type TimeSignature,
	TRACK_OUTLINE_MODES,
	type TrackOutlineMode,
	VIDEO_ASPECT_RATIOS,
	VIDEO_RESOLUTIONS,
	type VideoAspectRatio,
	type VideoResolution,
} from "../lib/types.ts";
import {
	ChevronDownIcon,
	DownloadIcon,
	InfoIcon,
	MetronomeIcon,
	MusicIcon,
	SettingsIcon,
	SlidersIcon,
	VideoIcon,
	ZoomIcon,
} from "./Icons.tsx";
import { InfoModal } from "./InfoModal.tsx";

export interface HeaderBarProps {
	settings: StudioSettings;
	onUpdateSettings: (patch: Partial<StudioSettings>) => void;
	onTapTempo: () => void;
	activeBeat: { beatInBar: number; isCountIn: boolean } | null;
	practiceClickActive: boolean;
	onTogglePracticeClick: () => void;
	hasTracks: boolean;
	isBusyRecording: boolean;
	exportProgress: number | null;
	isCalibrating: boolean;
	calibrationError: string | null;
	onCalibrateSync: () => void;
	onExportVideo: () => void;
	onExportAudio: () => void;
	onCancelExport: () => void;
	cameras: readonly MediaDeviceInfo[];
	microphones: readonly MediaDeviceInfo[];
	onRefreshDevices: () => void;
}

type HeaderPanel = "none" | "controls" | "settings" | "export" | "info";

/** Sticky studio header bar plus single-row live strip with anchored Controls and Settings popovers. */
export function HeaderBar({
	settings,
	onUpdateSettings,
	onTapTempo,
	activeBeat,
	practiceClickActive,
	onTogglePracticeClick,
	hasTracks,
	isBusyRecording,
	exportProgress,
	isCalibrating,
	calibrationError,
	onCalibrateSync,
	onExportVideo,
	onExportAudio,
	onCancelExport,
	cameras,
	microphones,
	onRefreshDevices,
}: HeaderBarProps) {
	const [openPanel, setOpenPanel] = useState<HeaderPanel>("none");
	const [bpmDraft, setBpmDraft] = useState<string | null>(null);
	const controlsRef = useRef<HTMLDivElement>(null);
	const popoverRef = useRef<HTMLDivElement>(null);
	const exportMenuRef = useRef<HTMLDivElement>(null);
	const infoBtnRef = useRef<HTMLButtonElement>(null);

	const controlsOpen = openPanel === "controls";
	const settingsOpen = openPanel === "settings";
	const exportMenuOpen = openPanel === "export";
	const infoOpen = openPanel === "info";

	useEffect(() => {
		if (!settingsOpen && !exportMenuOpen && !controlsOpen) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpenPanel("none");
		};
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node;
			const activeContainer = settingsOpen
				? popoverRef.current
				: controlsOpen
					? controlsRef.current
					: exportMenuRef.current;
			if (!activeContainer?.contains(target)) setOpenPanel("none");
		};
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("pointerdown", onPointerDown);
		};
	}, [settingsOpen, exportMenuOpen, controlsOpen]);

	const beatsPerBar = getBeatsPerBar(settings.timeSignature);
	const isExporting = exportProgress !== null;
	const exportDisabled = !hasTracks || isBusyRecording || isCalibrating;
	const tempoLocked =
		isBusyRecording || isCalibrating || (settings.metronomeSync && hasTracks);
	const tempoLockReason = isBusyRecording
		? "Tempo is locked while recording"
		: isCalibrating
			? "Tempo is locked during sync calibration"
			: "Tempo locked to recorded tracks while Metronome Sync is On (toggle Off or clear tracks to edit)";
	const zoomPercent = Math.round(settings.gridZoom * 100);
	const isCustomZoom = Math.abs(settings.gridZoom - DEFAULT_GRID_ZOOM) > 0.005;
	const exportDims = getVideoDimensions(
		settings.videoAspectRatio,
		settings.videoResolution,
	);
	const controlsHighlighted =
		controlsOpen ||
		practiceClickActive ||
		isCustomZoom ||
		!settings.metronomeSync;

	useEffect(() => {
		if (openPanel === "export" && (exportDisabled || isExporting)) {
			setOpenPanel("none");
		}
	}, [openPanel, exportDisabled, isExporting]);

	const togglePanel = (panel: Exclude<HeaderPanel, "none">) => {
		const nextOpen = openPanel !== panel;
		setOpenPanel(nextOpen ? panel : "none");
		if (nextOpen && panel === "settings") onRefreshDevices();
	};

	const handleCloseInfo = useCallback(() => {
		setOpenPanel((prev) => (prev === "info" ? "none" : prev));
	}, []);

	const commitBpmDraft = () => {
		if (bpmDraft === null) return;
		const trimmed = bpmDraft.trim();
		if (trimmed !== "") {
			const parsed = Number(trimmed);
			if (Number.isFinite(parsed)) {
				onUpdateSettings({ bpm: clampBpm(parsed) });
			}
		}
		setBpmDraft(null);
	};

	const stepBpm = (delta: number) => {
		setBpmDraft(null);
		onUpdateSettings({ bpm: clampBpm(settings.bpm + delta) });
	};

	const stepZoom = (delta: number) => {
		onUpdateSettings({ gridZoom: clampGridZoom(settings.gridZoom + delta) });
	};

	return (
		<>
			<header className="studio-header">
				<div className="header-top">
					<div className="brand-group">
						<img
							src={logoUrl}
							alt="Acapella Fella logo"
							className="brand-logo"
							width={32}
							height={32}
						/>
						<div>
							<h1 className="brand-title">Acapella Fella</h1>
							<p className="brand-subtitle">4-Track SATB Vocal Studio</p>
						</div>
					</div>

					<div className="header-actions">
						<button
							ref={infoBtnRef}
							type="button"
							className={`ghost-btn icon-only-btn ${infoOpen ? "is-active" : ""}`}
							onClick={() => togglePanel("info")}
							aria-haspopup="dialog"
							aria-expanded={infoOpen}
							aria-label="Info"
							title="Studio settings guide"
						>
							<InfoIcon />
						</button>

						<div className="popover-anchor" ref={popoverRef}>
							<button
								type="button"
								className={`ghost-btn icon-only-btn ${settingsOpen ? "is-active" : ""}`}
								onClick={() => togglePanel("settings")}
								aria-expanded={settingsOpen}
								aria-label="Settings"
								title="Studio settings"
							>
								<SettingsIcon />
							</button>

							{settingsOpen && (
								<div
									className="settings-popover"
									role="dialog"
									aria-label="Studio settings"
								>
									<div className="popover-section">
										<h3 className="popover-section-title">
											Audio &amp; Camera
										</h3>

										<div className="popover-field">
											<label htmlFor="camera-select">Camera</label>
											<select
												id="camera-select"
												value={settings.videoDeviceId}
												onChange={(event) =>
													onUpdateSettings({
														videoDeviceId: event.target.value,
													})
												}
											>
												<option value="">System Default Camera</option>
												{cameras.map((cam, index) => (
													<option
														key={cam.deviceId || index}
														value={cam.deviceId}
													>
														{cam.label || `Camera ${index + 1}`}
													</option>
												))}
											</select>
										</div>

										<div className="popover-field">
											<label htmlFor="mic-select">Microphone</label>
											<select
												id="mic-select"
												value={settings.audioDeviceId}
												onChange={(event) =>
													onUpdateSettings({
														audioDeviceId: event.target.value,
													})
												}
											>
												<option value="">System Default Microphone</option>
												{microphones.map((mic, index) => (
													<option
														key={mic.deviceId || index}
														value={mic.deviceId}
													>
														{mic.label || `Microphone ${index + 1}`}
													</option>
												))}
											</select>
										</div>

										<label className="popover-toggle">
											<input
												type="checkbox"
												checked={settings.mirrorPreview}
												onChange={(event) =>
													onUpdateSettings({
														mirrorPreview: event.target.checked,
													})
												}
											/>
											<span>Mirror camera preview</span>
										</label>

										<label className="popover-toggle">
											<input
												type="checkbox"
												checked={settings.rawVocalMode}
												onChange={(event) =>
													onUpdateSettings({
														rawVocalMode: event.target.checked,
													})
												}
											/>
											<div>
												<span>Headphones / Raw Vocal</span>
												<small>
													Disables browser echo cancellation &amp; noise
													suppression for cleaner singing with headphones.
												</small>
											</div>
										</label>
									</div>

									<div className="popover-section">
										<h3 className="popover-section-title">Grid &amp; Export</h3>

										<div className="popover-field-row">
											<div className="popover-field">
												<label htmlFor="aspect-ratio-select">
													Aspect Ratio
												</label>
												<select
													id="aspect-ratio-select"
													value={settings.videoAspectRatio}
													onChange={(event) =>
														onUpdateSettings({
															videoAspectRatio: event.target
																.value as VideoAspectRatio,
														})
													}
												>
													{VIDEO_ASPECT_RATIOS.map((aspect) => (
														<option key={aspect.value} value={aspect.value}>
															{aspect.label}
														</option>
													))}
												</select>
											</div>

											<div className="popover-field">
												<label htmlFor="resolution-select">Resolution</label>
												<select
													id="resolution-select"
													value={settings.videoResolution}
													onChange={(event) =>
														onUpdateSettings({
															videoResolution: event.target
																.value as VideoResolution,
														})
													}
												>
													{VIDEO_RESOLUTIONS.map((res) => {
														const dims = getVideoDimensions(
															settings.videoAspectRatio,
															res,
														);
														return (
															<option key={res} value={res}>
																{res} ({dims.width}×{dims.height})
															</option>
														);
													})}
												</select>
											</div>
										</div>

										<div className="popover-field">
											<label htmlFor="track-outline-select">
												Track Box Outline
											</label>
											<div className="popover-inline-control">
												<select
													id="track-outline-select"
													value={settings.trackOutlineMode}
													onChange={(event) =>
														onUpdateSettings({
															trackOutlineMode: event.target
																.value as TrackOutlineMode,
														})
													}
												>
													{TRACK_OUTLINE_MODES.map((mode) => (
														<option key={mode.value} value={mode.value}>
															{mode.label}
														</option>
													))}
												</select>
												{settings.trackOutlineMode === "custom" && (
													<input
														type="color"
														className="popover-color-input"
														value={settings.trackOutlineColor}
														aria-label="Track box outline color"
														title="Choose track box outline color"
														onChange={(event) =>
															onUpdateSettings({
																trackOutlineColor: event.target.value,
															})
														}
													/>
												)}
											</div>
										</div>
									</div>

									<div className="popover-section">
										<h3 className="popover-section-title">
											Latency Calibration
										</h3>

										<div className="popover-calibration">
											<div className="popover-calibration-header">
												<span>Audio Latency Sync</span>
												<strong>
													{settings.recordingLatencyMs > 0
														? `Calibrated: ${settings.recordingLatencyMs}ms`
														: "Auto (device latency)"}
												</strong>
											</div>
											<div className="popover-calibration-actions">
												<button
													type="button"
													className="ghost-btn compact"
													onClick={onCalibrateSync}
													disabled={
														isBusyRecording || isExporting || isCalibrating
													}
												>
													{isCalibrating ? "Listening..." : "Calibrate Sync"}
												</button>
												{settings.recordingLatencyMs > 0 && (
													<button
														type="button"
														className="ghost-btn compact"
														onClick={() =>
															onUpdateSettings({ recordingLatencyMs: 0 })
														}
														disabled={isCalibrating}
													>
														Reset
													</button>
												)}
											</div>
											<small>
												Plays 4 quick clicks to measure speaker, mic, or
												Bluetooth delay for future recordings.
											</small>
											{calibrationError && (
												<p className="popover-calibration-error" role="alert">
													{calibrationError}
												</p>
											)}
										</div>
									</div>
								</div>
							)}
						</div>

						{isExporting ? (
							<button
								type="button"
								className="danger-btn"
								onClick={onCancelExport}
							>
								<span>Cancel ({Math.round(exportProgress * 100)}%)</span>
							</button>
						) : (
							<div className="split-btn-anchor" ref={exportMenuRef}>
								<div
									className={`split-btn-group ${exportDisabled ? "is-disabled" : ""}`}
								>
									<button
										type="button"
										className="accent-btn split-main-btn"
										onClick={() => {
											setOpenPanel("none");
											onExportVideo();
										}}
										disabled={exportDisabled}
										title="Export 2x2 grid video with volume, mute, vocal FX, trims, and sync offsets"
									>
										<DownloadIcon />
										<span>Export</span>
									</button>
									<button
										type="button"
										className={`accent-btn split-toggle-btn ${exportMenuOpen ? "is-open" : ""}`}
										onClick={() => togglePanel("export")}
										disabled={exportDisabled}
										aria-haspopup="menu"
										aria-expanded={exportMenuOpen}
										aria-label="Export options"
										title="Choose export format (video or audio only)"
									>
										<ChevronDownIcon width={14} height={14} />
									</button>
								</div>

								{exportMenuOpen && (
									<div
										className="export-menu"
										role="menu"
										aria-label="Export format options"
									>
										<button
											type="button"
											className="export-menu-item"
											role="menuitem"
											onClick={() => {
												setOpenPanel("none");
												onExportVideo();
											}}
										>
											<VideoIcon />
											<div>
												<span>Export 2x2 Video</span>
												<small>
													{exportDims.width}×{exportDims.height} grid video +
													audio
												</small>
											</div>
										</button>
										<button
											type="button"
											className="export-menu-item"
											role="menuitem"
											onClick={() => {
												setOpenPanel("none");
												onExportAudio();
											}}
										>
											<MusicIcon />
											<div>
												<span>Export Audio Only</span>
												<small>Mixed stereo WAV with FX &amp; sync</small>
											</div>
										</button>
									</div>
								)}
							</div>
						)}
					</div>
				</div>
			</header>

			<div className="header-controls">
				<div className="header-controls-inner">
					<section className="live-strip-group" aria-label="Metronome status">
						<button
							type="button"
							className={`ghost-btn compact ${settings.metronomeEnabled ? "is-active" : ""}`}
							onClick={() =>
								onUpdateSettings({
									metronomeEnabled: !settings.metronomeEnabled,
								})
							}
							aria-pressed={settings.metronomeEnabled}
							title="Enable metronome click during count-in and recording"
						>
							<MetronomeIcon />
							<span className="strip-label-full">
								Metronome {settings.metronomeEnabled ? "On" : "Off"}
							</span>
							<span className="strip-label-short" aria-hidden="true">
								{settings.metronomeEnabled ? "On" : "Off"}
							</span>
						</button>

						<button
							type="button"
							className={`tempo-chip-btn ${controlsOpen ? "is-active" : ""}`}
							onClick={() => togglePanel("controls")}
							aria-expanded={controlsOpen}
							aria-label={`Tempo ${settings.bpm} BPM, ${settings.timeSignature}. Open controls`}
							title="Open Controls to adjust tempo, time signature, and click"
						>
							<span className="tempo-chip-text">
								{settings.bpm} <span className="tempo-chip-unit">BPM</span> ·{" "}
								{settings.timeSignature}
							</span>
							<span className="beat-leds" aria-hidden="true">
								{Array.from({ length: beatsPerBar }, (_, index) => {
									const lit = activeBeat?.beatInBar === index;
									const isDownbeat = index === 0;
									return (
										<span
											key={index}
											className={`beat-led ${isDownbeat ? "is-downbeat" : ""} ${lit ? "is-lit" : ""} ${lit && activeBeat?.isCountIn ? "is-count-in" : ""}`}
										/>
									);
								})}
							</span>
						</button>

						{practiceClickActive && (
							<button
								type="button"
								className="ghost-btn compact is-active"
								onClick={onTogglePracticeClick}
								disabled={isBusyRecording || isExporting || isCalibrating}
								title="Stop standalone test click"
							>
								Stop Click
							</button>
						)}
					</section>

					<div className="live-strip-group">
						<button
							type="button"
							className={`ghost-btn compact ${settings.overdubEnabled ? "is-overdub" : ""}`}
							onClick={() =>
								onUpdateSettings({ overdubEnabled: !settings.overdubEnabled })
							}
							disabled={isBusyRecording}
							aria-pressed={settings.overdubEnabled}
							title="Play existing recorded tracks while recording a new slot"
						>
							<span className="strip-label-full">
								Overdub {settings.overdubEnabled ? "On" : "Off"}
							</span>
							<span className="strip-label-short" aria-hidden="true">
								Overdub
							</span>
						</button>

						<div className="popover-anchor" ref={controlsRef}>
							<button
								type="button"
								className={`ghost-btn compact controls-trigger-btn ${controlsHighlighted ? "is-active" : ""}`}
								onClick={() => togglePanel("controls")}
								aria-expanded={controlsOpen}
								title="Tempo, click, sync, and stage zoom controls"
							>
								<SlidersIcon width={14} height={14} />
								<span>Controls</span>
								<ChevronDownIcon
									className={`controls-chevron ${controlsOpen ? "is-open" : ""}`}
									width={13}
									height={13}
								/>
							</button>

							{controlsOpen && (
								<div
									className="controls-popover"
									role="dialog"
									aria-label="Studio controls"
								>
									<div className="popover-section">
										<h3 className="popover-section-title">Tempo &amp; Click</h3>

										<div className="controls-row">
											<div
												className={`bpm-control ${tempoLocked ? "is-locked" : ""}`}
												title={tempoLocked ? tempoLockReason : undefined}
											>
												<button
													type="button"
													className="icon-step-btn"
													onClick={() => stepBpm(-1)}
													disabled={tempoLocked}
													aria-label="Decrease BPM"
												>
													-
												</button>
												<label className="bpm-input-wrap">
													<input
														type="number"
														className="bpm-input"
														min={MIN_BPM}
														max={MAX_BPM}
														value={bpmDraft ?? String(settings.bpm)}
														disabled={tempoLocked}
														aria-label="Tempo BPM"
														onChange={(event) => {
															const raw = event.target.value;
															setBpmDraft(raw);
															const trimmed = raw.trim();
															if (trimmed !== "") {
																const parsed = Number(trimmed);
																if (
																	Number.isFinite(parsed) &&
																	parsed >= MIN_BPM &&
																	parsed <= MAX_BPM
																) {
																	onUpdateSettings({ bpm: Math.round(parsed) });
																}
															}
														}}
														onBlur={commitBpmDraft}
														onKeyDown={(event) => {
															if (event.key === "Enter") {
																commitBpmDraft();
																event.currentTarget.blur();
															} else if (event.key === "Escape") {
																setBpmDraft(null);
																event.currentTarget.blur();
															}
														}}
													/>
													<span className="bpm-unit">BPM</span>
												</label>
												<button
													type="button"
													className="icon-step-btn"
													onClick={() => stepBpm(1)}
													disabled={tempoLocked}
													aria-label="Increase BPM"
												>
													+
												</button>
											</div>

											<button
												type="button"
												className="ghost-btn compact"
												onClick={() => {
													setBpmDraft(null);
													onTapTempo();
												}}
												disabled={tempoLocked}
												title={
													tempoLocked
														? tempoLockReason
														: "Tap repeatedly to set BPM"
												}
											>
												Tap
											</button>

											<select
												className="sig-select"
												value={settings.timeSignature}
												disabled={tempoLocked}
												aria-label="Time signature"
												title={tempoLocked ? tempoLockReason : "Time signature"}
												onChange={(event) =>
													onUpdateSettings({
														timeSignature: event.target.value as TimeSignature,
													})
												}
											>
												{TIME_SIGNATURES.map((sig) => (
													<option key={sig} value={sig}>
														{sig}
													</option>
												))}
											</select>
										</div>

										<div className="controls-row">
											<button
												type="button"
												className={`ghost-btn compact ${practiceClickActive ? "is-active" : ""}`}
												onClick={onTogglePracticeClick}
												disabled={
													isBusyRecording || isExporting || isCalibrating
												}
												aria-pressed={practiceClickActive}
												title="Hear standalone click to test tempo"
											>
												{practiceClickActive ? "Stop Click" : "Test"}
											</button>

											<label
												className="checkbox-chip"
												title="Also play metronome click during Play All / Solo playback"
											>
												<input
													type="checkbox"
													checked={settings.metronomeDuringPlayback}
													onChange={(event) =>
														onUpdateSettings({
															metronomeDuringPlayback: event.target.checked,
														})
													}
												/>
												<span>Play Click</span>
											</label>
										</div>
									</div>

									<div className="popover-section">
										<h3 className="popover-section-title">Sync</h3>
										<button
											type="button"
											className={`ghost-btn compact controls-sync-btn ${settings.metronomeSync ? "is-sync" : ""}`}
											onClick={() =>
												onUpdateSettings({
													metronomeSync: !settings.metronomeSync,
												})
											}
											disabled={isBusyRecording}
											aria-pressed={settings.metronomeSync}
											title="Lock tempo, shared AudioContext clock, pre-roll alignment, and latency compensation across recordings"
										>
											<span>
												Metronome Sync {settings.metronomeSync ? "On" : "Off"}
											</span>
										</button>
										<small className="popover-hint">
											{tempoLocked
												? tempoLockReason
												: "Locks tempo and aligns overdubs to one audio clock."}
										</small>
									</div>

									<div className="popover-section">
										<h3 className="popover-section-title">Stage Zoom</h3>
										<div
											className="zoom-control"
											role="group"
											aria-label="Grid zoom"
										>
											<ZoomIcon className="zoom-icon" width={14} height={14} />
											<button
												type="button"
												className="icon-step-btn"
												onClick={() => stepZoom(-0.1)}
												disabled={settings.gridZoom <= MIN_GRID_ZOOM}
												aria-label="Zoom out grid"
												title="Zoom out grid"
											>
												-
											</button>
											<input
												type="range"
												className="zoom-slider"
												min={MIN_GRID_ZOOM}
												max={MAX_GRID_ZOOM}
												step={0.05}
												value={settings.gridZoom}
												aria-label="Grid zoom percentage"
												aria-valuetext={`${zoomPercent}%`}
												title="Adjust 2x2 grid size to fit your screen"
												onChange={(event) =>
													onUpdateSettings({
														gridZoom: clampGridZoom(Number(event.target.value)),
													})
												}
											/>
											<button
												type="button"
												className="icon-step-btn"
												onClick={() => stepZoom(0.1)}
												disabled={settings.gridZoom >= MAX_GRID_ZOOM}
												aria-label="Zoom in grid"
												title="Zoom in grid"
											>
												+
											</button>
											<button
												type="button"
												className={`zoom-reset-btn ${isCustomZoom ? "is-custom" : ""}`}
												onClick={() =>
													onUpdateSettings({ gridZoom: DEFAULT_GRID_ZOOM })
												}
												aria-label={
													isCustomZoom
														? `Reset grid zoom from ${zoomPercent}% to 100%`
														: "Grid zoom 100%"
												}
												title={
													isCustomZoom
														? "Reset grid zoom to 100% (Fit)"
														: "Default screen fit (100%)"
												}
											>
												{zoomPercent}%
											</button>
										</div>
									</div>
								</div>
							)}
						</div>
					</div>
				</div>
			</div>

			<InfoModal
				open={infoOpen}
				onClose={handleCloseInfo}
				returnFocusRef={infoBtnRef}
			/>
		</>
	);
}
