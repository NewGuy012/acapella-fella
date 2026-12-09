import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import logoUrl from "../../../public/logo.svg";
import { clampBpm, getBeatsPerBar } from "../lib/timeline.ts";
import {
	getVideoDimensions,
	MAX_BPM,
	MIN_BPM,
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
	FolderIcon,
	InfoIcon,
	MetronomeIcon,
	SaveIcon,
	SettingsIcon,
} from "./Icons.tsx";
import { InfoModal } from "./InfoModal.tsx";

interface HeaderBarProps {
	settings: StudioSettings;
	onUpdateSettings: (patch: Partial<StudioSettings>) => void;
	onTapTempo: () => void;
	activeBeat: { beatInBar: number; isCountIn: boolean } | null;
	practiceClickActive: boolean;
	onTogglePracticeClick: () => void;
	hasTracks: boolean;
	isBusyRecording: boolean;
	isExporting: boolean;
	isCalibrating: boolean;
	calibrationError: string | null;
	onCalibrateSync: () => void;
	cameras: readonly MediaDeviceInfo[];
	microphones: readonly MediaDeviceInfo[];
	onRefreshDevices: () => void;
	projectsCount: number;
	activeProjectName: string | null;
	isDirty: boolean;
	canSaveProject: boolean;
	isSavingProject: boolean;
	sidebarOpen: boolean;
	projectsBtnRef?: RefObject<HTMLButtonElement | null>;
	onToggleSidebar: () => void;
	onSaveProject: () => void;
}

type HeaderPanel = "none" | "metronome" | "settings" | "info";

interface MetronomePopoverProps {
	settings: StudioSettings;
	hasTracks: boolean;
	practiceClickActive: boolean;
	isBusyRecording: boolean;
	isExporting: boolean;
	isCalibrating: boolean;
	onUpdateSettings: (patch: Partial<StudioSettings>) => void;
	onTapTempo: () => void;
	onTogglePracticeClick: () => void;
}

/** Dropdown popover for metronome on/off, sync lock, tempo, and click testing. */
export function MetronomePopover({
	settings,
	hasTracks,
	practiceClickActive,
	isBusyRecording,
	isExporting,
	isCalibrating,
	onUpdateSettings,
	onTapTempo,
	onTogglePracticeClick,
}: MetronomePopoverProps) {
	const [bpmDraft, setBpmDraft] = useState<string | null>(null);
	const ignoreNextBlurRef = useRef(false);
	const tempoLocked =
		isBusyRecording || isCalibrating || (settings.metronomeSync && hasTracks);
	const tempoLockReason = isBusyRecording
		? "Tempo is locked while recording"
		: isCalibrating
			? "Tempo is locked during sync calibration"
			: "Tempo locked to recorded tracks while Metronome Sync is On (toggle Off or clear tracks to edit)";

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

	return (
		<div
			className="metronome-popover"
			role="dialog"
			aria-label="Metronome controls"
		>
			<div className="popover-section">
				<div className="popover-section-header">
					<h3 className="popover-section-title">Tempo</h3>
					<button
						type="button"
						className={`ghost-btn compact ${practiceClickActive ? "is-active" : ""}`}
						onClick={onTogglePracticeClick}
						disabled={isBusyRecording || isExporting || isCalibrating}
						aria-pressed={practiceClickActive}
						title="Hear standalone click to test tempo"
					>
						{practiceClickActive ? "Stop Click" : "Test"}
					</button>
				</div>

				<div className="controls-row tempo-controls-row">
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
								onFocus={() => {
									ignoreNextBlurRef.current = false;
								}}
								onChange={(event) => {
									ignoreNextBlurRef.current = false;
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
											onUpdateSettings({
												bpm: Math.round(parsed),
											});
										}
									}
								}}
								onBlur={() => {
									if (ignoreNextBlurRef.current) {
										ignoreNextBlurRef.current = false;
										return;
									}
									commitBpmDraft();
								}}
								onKeyDown={(event) => {
									if (event.key === "Enter") {
										commitBpmDraft();
										ignoreNextBlurRef.current = true;
										event.currentTarget.blur();
									} else if (event.key === "Escape") {
										if (bpmDraft !== null) {
											event.stopPropagation();
											setBpmDraft(null);
										}
										ignoreNextBlurRef.current = true;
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
						title={tempoLocked ? tempoLockReason : "Tap repeatedly to set BPM"}
					>
						Tap
					</button>
				</div>

				{tempoLocked && (
					<small className="popover-hint">{tempoLockReason}</small>
				)}
			</div>

			<div className="popover-section">
				<h3 className="popover-section-title">Toggle</h3>

				<div className="controls-row metronome-toggle-row">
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
						<span>Metronome {settings.metronomeEnabled ? "On" : "Off"}</span>
					</button>

					<button
						type="button"
						className={`ghost-btn compact ${settings.metronomeSync ? "is-sync" : ""}`}
						onClick={() =>
							onUpdateSettings({
								metronomeSync: !settings.metronomeSync,
							})
						}
						disabled={isBusyRecording}
						aria-pressed={settings.metronomeSync}
						title="Lock tempo, shared AudioContext clock, pre-roll alignment, and latency compensation across recordings"
					>
						<span>Metronome Sync {settings.metronomeSync ? "On" : "Off"}</span>
					</button>
				</div>
			</div>

			<div className="popover-section">
				<h3 className="popover-section-title">Click</h3>

				<label
					className="popover-toggle"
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
					<span>Play Click During Playback?</span>
				</label>
			</div>
		</div>
	);
}

interface SettingsPopoverProps {
	settings: StudioSettings;
	onUpdateSettings: (patch: Partial<StudioSettings>) => void;
	isBusyRecording: boolean;
	isExporting: boolean;
	isCalibrating: boolean;
	calibrationError: string | null;
	onCalibrateSync: () => void;
	cameras: readonly MediaDeviceInfo[];
	microphones: readonly MediaDeviceInfo[];
}

/** Studio settings dropdown for devices, grid appearance, Track Color, and latency calibration. */
export function SettingsPopover({
	settings,
	onUpdateSettings,
	isBusyRecording,
	isExporting,
	isCalibrating,
	calibrationError,
	onCalibrateSync,
	cameras,
	microphones,
}: SettingsPopoverProps) {
	return (
		<div
			className="settings-popover"
			role="dialog"
			aria-label="Studio settings"
		>
			<div className="popover-section">
				<h3 className="popover-section-title">Audio &amp; Camera</h3>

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
							<option key={cam.deviceId || index} value={cam.deviceId}>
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
							<option key={mic.deviceId || index} value={mic.deviceId}>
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
							Disables browser echo cancellation &amp; noise suppression for
							cleaner singing with headphones.
						</small>
					</div>
				</label>
			</div>

			<div className="popover-section">
				<h3 className="popover-section-title">Grid &amp; Export</h3>

				<div className="popover-field">
					<label htmlFor="aspect-ratio-select">Aspect Ratio</label>
					<select
						id="aspect-ratio-select"
						value={settings.videoAspectRatio}
						onChange={(event) =>
							onUpdateSettings({
								videoAspectRatio: event.target.value as VideoAspectRatio,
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
								videoResolution: event.target.value as VideoResolution,
							})
						}
					>
						{VIDEO_RESOLUTIONS.map((res) => {
							const dims = getVideoDimensions(settings.videoAspectRatio, res);
							return (
								<option key={res} value={res}>
									{res} ({dims.width}×{dims.height})
								</option>
							);
						})}
					</select>
				</div>

				<div className="popover-field">
					<label htmlFor="track-outline-select">Track Color</label>
					<div className="popover-inline-control">
						<select
							id="track-outline-select"
							value={settings.trackOutlineMode}
							onChange={(event) =>
								onUpdateSettings({
									trackOutlineMode: event.target.value as TrackOutlineMode,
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
								aria-label="Custom track color"
								title="Choose custom track color"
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
				<h3 className="popover-section-title">Latency Calibration</h3>

				<div className="popover-calibration">
					<div className="popover-calibration-row">
						<span>Audio Sync</span>
						<button
							type="button"
							className="ghost-btn compact"
							onClick={onCalibrateSync}
							disabled={isBusyRecording || isExporting || isCalibrating}
						>
							{isCalibrating ? "Listening..." : "Calibrate Sync"}
						</button>
					</div>
					{settings.recordingLatencyMs > 0 && (
						<div className="popover-calibration-row">
							<strong>Calibrated: {settings.recordingLatencyMs}ms</strong>
							<button
								type="button"
								className="ghost-btn compact"
								onClick={() => onUpdateSettings({ recordingLatencyMs: 0 })}
								disabled={isCalibrating}
							>
								Reset
							</button>
						</div>
					)}
					<small>
						Plays 4 quick clicks to measure speaker, mic, or Bluetooth delay for
						future recordings.
					</small>
					{calibrationError && (
						<p className="popover-calibration-error" role="alert">
							{calibrationError}
						</p>
					)}
				</div>
			</div>
		</div>
	);
}

/** Sticky studio header bar with brand lockup, project workspace controls, metronome strip, and studio actions. */
export function HeaderBar({
	settings,
	onUpdateSettings,
	onTapTempo,
	activeBeat,
	practiceClickActive,
	onTogglePracticeClick,
	hasTracks,
	isBusyRecording,
	isExporting,
	isCalibrating,
	calibrationError,
	onCalibrateSync,
	cameras,
	microphones,
	onRefreshDevices,
	projectsCount,
	activeProjectName,
	isDirty,
	canSaveProject,
	isSavingProject,
	sidebarOpen,
	projectsBtnRef,
	onToggleSidebar,
	onSaveProject,
}: HeaderBarProps) {
	const [openPanel, setOpenPanel] = useState<HeaderPanel>("none");
	const metronomeRef = useRef<HTMLDivElement>(null);
	const popoverRef = useRef<HTMLDivElement>(null);
	const infoBtnRef = useRef<HTMLButtonElement>(null);

	const metronomeOpen = openPanel === "metronome";
	const settingsOpen = openPanel === "settings";
	const infoOpen = openPanel === "info";

	const closePanel = useCallback(() => {
		setOpenPanel("none");
	}, []);

	useEffect(() => {
		if (!settingsOpen && !metronomeOpen) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") closePanel();
		};
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node;
			const activeRef = settingsOpen ? popoverRef : metronomeRef;
			if (!activeRef.current?.contains(target)) closePanel();
		};
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("pointerdown", onPointerDown);
		};
	}, [settingsOpen, metronomeOpen, closePanel]);

	const beatsPerBar = getBeatsPerBar(settings.timeSignature);

	const togglePanel = (panel: Exclude<HeaderPanel, "none">) => {
		const nextOpen = openPanel !== panel;
		setOpenPanel(nextOpen ? panel : "none");
		if (nextOpen && panel === "settings") onRefreshDevices();
	};

	const handleCloseInfo = useCallback(() => {
		setOpenPanel((prev) => (prev === "info" ? "none" : prev));
	}, []);

	const saveDisabled =
		!canSaveProject ||
		isBusyRecording ||
		isExporting ||
		isCalibrating ||
		isSavingProject;

	return (
		<>
			<header className="studio-header">
				<div className="header-top">
					<div className="header-left">
						<div className="brand-group">
							<img
								src={logoUrl}
								alt="Acapella Fella logo"
								className="brand-logo"
								width={32}
								height={32}
							/>
							<div className="brand-text">
								<h1 className="brand-title">Acapella Fella</h1>
								<p className="brand-subtitle">4-Track SATB Vocal Studio</p>
							</div>
						</div>

						<div className="header-workspace">
							<button
								ref={projectsBtnRef}
								type="button"
								className={`ghost-btn compact projects-toggle-btn ${sidebarOpen ? "is-active" : ""}`}
								onClick={onToggleSidebar}
								aria-expanded={sidebarOpen}
								aria-label={
									activeProjectName
										? `Projects (${activeProjectName}${isDirty ? ", unsaved changes" : ""})`
										: `Projects (${projectsCount} saved)`
								}
								title="Open local projects & backups sidebar"
							>
								<FolderIcon width={14} height={14} />
								{activeProjectName ? (
									<>
										<span className="projects-toggle-label">
											{activeProjectName}
										</span>
										{isDirty && (
											<span className="project-dirty-dot" aria-hidden="true" />
										)}
									</>
								) : (
									<>
										<span className="projects-toggle-label">Projects</span>
										{projectsCount > 0 && (
											<span className="projects-count-badge">
												({projectsCount})
											</span>
										)}
									</>
								)}
							</button>

							<button
								type="button"
								className={`ghost-btn compact header-save-btn ${isDirty && canSaveProject ? "is-active" : ""}`}
								onClick={onSaveProject}
								disabled={saveDisabled}
								title={
									!canSaveProject
										? "Record at least 1 track before saving a project"
										: activeProjectName
											? `Save changes to "${activeProjectName}"`
											: "Save current scratchpad as a local project"
								}
							>
								<SaveIcon width={14} height={14} />
								<span>{isSavingProject ? "Saving..." : "Save"}</span>
							</button>
						</div>
					</div>

					<div className="header-live-strip">
						<section className="live-strip-group" aria-label="Metronome status">
							<span className="strip-group-label">Metronome:</span>
							<div className="popover-anchor" ref={metronomeRef}>
								<button
									type="button"
									className={`tempo-chip-btn ${metronomeOpen ? "is-active" : ""}`}
									onClick={() => togglePanel("metronome")}
									aria-expanded={metronomeOpen}
									aria-label={`Metronome ${settings.metronomeEnabled ? "On" : "Off"}, ${settings.bpm} BPM, ${settings.timeSignature}. Open metronome controls`}
									title="Open metronome controls to toggle click, sync, tempo, and time signature"
								>
									<MetronomeIcon />
									<span className="tempo-chip-text">
										{settings.bpm} <span className="tempo-chip-unit">BPM</span>{" "}
										· {settings.timeSignature}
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

								{metronomeOpen && (
									<MetronomePopover
										settings={settings}
										hasTracks={hasTracks}
										practiceClickActive={practiceClickActive}
										isBusyRecording={isBusyRecording}
										isExporting={isExporting}
										isCalibrating={isCalibrating}
										onUpdateSettings={onUpdateSettings}
										onTapTempo={onTapTempo}
										onTogglePracticeClick={onTogglePracticeClick}
									/>
								)}
							</div>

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
					</div>

					<div className="header-actions">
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
								<SettingsPopover
									settings={settings}
									onUpdateSettings={onUpdateSettings}
									isBusyRecording={isBusyRecording}
									isExporting={isExporting}
									isCalibrating={isCalibrating}
									calibrationError={calibrationError}
									onCalibrateSync={onCalibrateSync}
									cameras={cameras}
									microphones={microphones}
								/>
							)}
						</div>
					</div>
				</div>
			</header>

			<InfoModal
				open={infoOpen}
				onClose={handleCloseInfo}
				returnFocusRef={infoBtnRef}
			/>
		</>
	);
}
