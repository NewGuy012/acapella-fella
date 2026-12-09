import { useCallback, useEffect, useRef, useState } from "react";
import logoUrl from "../../../public/logo.svg";
import { clampBpm, clampGridZoom, getBeatsPerBar } from "../lib/timeline.ts";
import {
	DEFAULT_GRID_ZOOM,
	MAX_BPM,
	MAX_GRID_ZOOM,
	MIN_BPM,
	MIN_GRID_ZOOM,
	type StudioSettings,
	TIME_SIGNATURES,
	type TimeSignature,
} from "../lib/types.ts";
import {
	ChevronDownIcon,
	DownloadIcon,
	InfoIcon,
	MetronomeIcon,
	MusicIcon,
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
	onExportVideo: () => void;
	onExportAudio: () => void;
	onCancelExport: () => void;
	cameras: readonly MediaDeviceInfo[];
	microphones: readonly MediaDeviceInfo[];
	onRefreshDevices: () => void;
}

/** Sticky studio header bar plus scrollable metronome and overdub controls bar. */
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
	onExportVideo,
	onExportAudio,
	onCancelExport,
	cameras,
	microphones,
	onRefreshDevices,
}: HeaderBarProps) {
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [exportMenuOpen, setExportMenuOpen] = useState(false);
	const [infoOpen, setInfoOpen] = useState(false);
	const [bpmDraft, setBpmDraft] = useState<string | null>(null);
	const popoverRef = useRef<HTMLDivElement>(null);
	const exportMenuRef = useRef<HTMLDivElement>(null);
	const infoBtnRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!settingsOpen && !exportMenuOpen) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setSettingsOpen(false);
				setExportMenuOpen(false);
			}
		};
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node;
			if (settingsOpen && !popoverRef.current?.contains(target)) {
				setSettingsOpen(false);
			}
			if (exportMenuOpen && !exportMenuRef.current?.contains(target)) {
				setExportMenuOpen(false);
			}
		};
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("pointerdown", onPointerDown);
		};
	}, [settingsOpen, exportMenuOpen]);

	const beatsPerBar = getBeatsPerBar(settings.timeSignature);
	const isExporting = exportProgress !== null;
	const exportDisabled = !hasTracks || isBusyRecording;
	const zoomPercent = Math.round(settings.gridZoom * 100);
	const isCustomZoom = Math.abs(settings.gridZoom - DEFAULT_GRID_ZOOM) > 0.005;

	useEffect(() => {
		if (exportDisabled || isExporting) {
			setExportMenuOpen(false);
		}
	}, [exportDisabled, isExporting]);

	const handleToggleSettings = () => {
		const nextOpen = !settingsOpen;
		setSettingsOpen(nextOpen);
		if (nextOpen) {
			setInfoOpen(false);
			setExportMenuOpen(false);
			onRefreshDevices();
		}
	};

	const handleToggleInfo = () => {
		const nextOpen = !infoOpen;
		if (nextOpen) {
			setSettingsOpen(false);
			setExportMenuOpen(false);
		}
		setInfoOpen(nextOpen);
	};

	const handleToggleExportMenu = () => {
		const nextOpen = !exportMenuOpen;
		if (nextOpen) {
			setSettingsOpen(false);
			setInfoOpen(false);
		}
		setExportMenuOpen(nextOpen);
	};

	const handleCloseInfo = useCallback(() => setInfoOpen(false), []);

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
							className={`ghost-btn ${infoOpen ? "is-active" : ""}`}
							onClick={handleToggleInfo}
							aria-haspopup="dialog"
							aria-expanded={infoOpen}
							title="Guide to metronome, overdub, and sound effect settings"
						>
							<InfoIcon />
							<span>Info</span>
						</button>

						<div className="popover-anchor" ref={popoverRef}>
							<button
								type="button"
								className={`ghost-btn ${settingsOpen ? "is-active" : ""}`}
								onClick={handleToggleSettings}
								aria-expanded={settingsOpen}
								title="Camera and microphone settings"
							>
								<SlidersIcon />
								<span>Audio / Cam</span>
							</button>

							{settingsOpen && (
								<div
									className="settings-popover"
									role="dialog"
									aria-label="Camera and microphone settings"
								>
									<div className="popover-field">
										<label htmlFor="camera-select">Camera</label>
										<select
											id="camera-select"
											value={settings.videoDeviceId}
											onChange={(event) =>
												onUpdateSettings({ videoDeviceId: event.target.value })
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
												onUpdateSettings({ audioDeviceId: event.target.value })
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
												onUpdateSettings({ rawVocalMode: event.target.checked })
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
											setExportMenuOpen(false);
											onExportVideo();
										}}
										disabled={exportDisabled}
										title="Export 2x2 grid video with volume, mute, vocal FX, trims, and sync offsets"
									>
										<DownloadIcon />
										<span>Export 2x2</span>
									</button>
									<button
										type="button"
										className={`accent-btn split-toggle-btn ${exportMenuOpen ? "is-open" : ""}`}
										onClick={handleToggleExportMenu}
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
												setExportMenuOpen(false);
												onExportVideo();
											}}
										>
											<VideoIcon />
											<div>
												<span>Export 2x2 Video</span>
												<small>1280×720 grid video + audio</small>
											</div>
										</button>
										<button
											type="button"
											className="export-menu-item"
											role="menuitem"
											onClick={() => {
												setExportMenuOpen(false);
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
					<section className="metronome-panel" aria-label="Metronome controls">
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
							className={`ghost-btn compact ${practiceClickActive ? "is-active" : ""}`}
							onClick={onTogglePracticeClick}
							disabled={isBusyRecording}
							aria-pressed={practiceClickActive}
							title="Hear standalone click to test tempo"
						>
							{practiceClickActive ? "Stop Click" : "Test"}
						</button>

						<div className="bpm-control">
							<button
								type="button"
								className="icon-step-btn"
								onClick={() => stepBpm(-1)}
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
							title="Tap repeatedly to set BPM"
						>
							Tap
						</button>

						<select
							className="sig-select"
							value={settings.timeSignature}
							aria-label="Time signature"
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

						<div className="beat-leds" aria-label="Visual beat indicator">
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
						</div>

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
					</section>

					<div className="stage-controls">
						<div className="zoom-control" role="group" aria-label="Grid zoom">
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

						<button
							type="button"
							className={`ghost-btn compact ${settings.overdubEnabled ? "is-overdub" : ""}`}
							onClick={() =>
								onUpdateSettings({ overdubEnabled: !settings.overdubEnabled })
							}
							aria-pressed={settings.overdubEnabled}
							title="Play existing recorded tracks while recording a new slot"
						>
							<span>Overdub {settings.overdubEnabled ? "On" : "Off"}</span>
						</button>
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
