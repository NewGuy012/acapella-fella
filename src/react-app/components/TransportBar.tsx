import { useCallback, useEffect, useRef, useState } from "react";
import type { ExportKind } from "../lib/exporter.ts";
import { formatTime } from "../lib/timeline.ts";
import { SLOT_INDICES } from "../lib/types.ts";
import {
	ChevronDownIcon,
	DownloadIcon,
	LoopIcon,
	MusicIcon,
	PauseIcon,
	PlayIcon,
	RefreshIcon,
	RestartIcon,
	TrashIcon,
	VideoIcon,
} from "./Icons.tsx";
import { useDismissablePopover } from "./overlays.tsx";

interface TransportBarProps {
	recordedCount: number;
	hasUnsavedChanges?: boolean;
	isPlayingAll: boolean;
	isPreparingPlayAll?: boolean;
	isBusy: boolean;
	exportProgress: number | null;
	exportDimensions: { width: number; height: number };
	masterTime: number;
	masterDuration: number;
	loopPlayback: boolean;
	statusText: string;
	errorMessage: string | null;
	onTogglePlayAll: () => void;
	onRestart: () => void;
	onSeek: (timeSec: number) => void;
	onToggleLoop: () => void;
	onClearAll: () => void;
	onExport: (kind: ExportKind) => void;
	onCancelExport: () => void;
	onDismissError: () => void;
}

/** Bottom transport deck for synchronized Play All, Restart, Looping, timeline scrubbing, Export, and Clear All. */
export function TransportBar({
	recordedCount,
	hasUnsavedChanges,
	isPlayingAll,
	isPreparingPlayAll = false,
	isBusy,
	exportProgress,
	exportDimensions,
	masterTime,
	masterDuration,
	loopPlayback,
	statusText,
	errorMessage,
	onTogglePlayAll,
	onRestart,
	onSeek,
	onToggleLoop,
	onClearAll,
	onExport,
	onCancelExport,
	onDismissError,
}: TransportBarProps) {
	const allTracksReady = recordedCount === SLOT_INDICES.length;
	const [confirmClear, setConfirmClear] = useState(false);
	const [exportMenuOpen, setExportMenuOpen] = useState(false);
	const isExporting = exportProgress !== null;
	const showUnsaved = hasUnsavedChanges ?? recordedCount > 0;
	const disabled = recordedCount === 0 || isBusy;
	const playAllDisabled = disabled || isPreparingPlayAll;
	const restartDisabled = disabled || (isPlayingAll && isPreparingPlayAll);
	const shouldShowExportReminder =
		allTracksReady && showUnsaved && !isBusy && !errorMessage;
	const [showExportReminder, setShowExportReminder] = useState(
		shouldShowExportReminder,
	);
	const exportMenuRef = useRef<HTMLDivElement>(null);
	const exportToggleBtnRef = useRef<HTMLButtonElement>(null);
	const prevReminderEligibleRef = useRef(shouldShowExportReminder);

	useEffect(() => {
		if (!shouldShowExportReminder) {
			prevReminderEligibleRef.current = false;
			setShowExportReminder(false);
			return;
		}
		if (!prevReminderEligibleRef.current) {
			setShowExportReminder(true);
		}
		prevReminderEligibleRef.current = true;
	}, [shouldShowExportReminder]);

	useEffect(() => {
		if (!showExportReminder) return;
		const timer = setTimeout(() => setShowExportReminder(false), 5000);
		return () => clearTimeout(timer);
	}, [showExportReminder]);

	useEffect(() => {
		if (!confirmClear) return;
		if (disabled) {
			setConfirmClear(false);
			return;
		}
		const timer = setTimeout(() => setConfirmClear(false), 3000);
		return () => clearTimeout(timer);
	}, [confirmClear, disabled]);

	useEffect(() => {
		if (exportMenuOpen && (disabled || isExporting)) {
			setExportMenuOpen(false);
		}
	}, [exportMenuOpen, disabled, isExporting]);

	const closeExportMenu = useCallback(() => {
		setExportMenuOpen(false);
	}, []);

	useDismissablePopover(
		exportMenuOpen,
		exportMenuRef,
		closeExportMenu,
		exportToggleBtnRef,
	);

	const handleClearClick = () => {
		if (!confirmClear) {
			setConfirmClear(true);
			return;
		}
		setConfirmClear(false);
		onClearAll();
	};

	return (
		<footer className="transport-bar">
			{errorMessage && (
				<div className="error-banner" role="alert">
					<span>{errorMessage}</span>
					<button
						type="button"
						className="banner-close"
						onClick={onDismissError}
						aria-label="Dismiss message"
					>
						×
					</button>
				</div>
			)}

			<div className="transport-inner">
				<div className="transport-buttons">
					<button
						type="button"
						className={`play-all-btn ${isPreparingPlayAll ? "is-preparing" : isPlayingAll ? "is-playing" : ""}`}
						onClick={onTogglePlayAll}
						disabled={playAllDisabled}
						aria-busy={isPreparingPlayAll || undefined}
						title={
							isPreparingPlayAll
								? "Preparing audio & video playback..."
								: undefined
						}
					>
						{isPreparingPlayAll ? (
							<RefreshIcon />
						) : isPlayingAll ? (
							<PauseIcon />
						) : (
							<PlayIcon />
						)}
						<span>
							{isPreparingPlayAll
								? "Preparing..."
								: isPlayingAll
									? "Pause All"
									: "Play All"}
						</span>
					</button>

					<button
						type="button"
						className="ghost-btn"
						onClick={onRestart}
						disabled={restartDisabled}
						title="Restart from 0:00"
					>
						<RestartIcon />
						<span>Restart</span>
					</button>

					<button
						type="button"
						className={`ghost-btn ${loopPlayback ? "is-active" : ""}`}
						onClick={onToggleLoop}
						aria-pressed={loopPlayback}
						title="Loop playback"
					>
						<LoopIcon />
						<span>Loop</span>
					</button>
				</div>

				<div className="timeline-scrubber">
					<span className="time-readout">{formatTime(masterTime, true)}</span>
					<input
						type="range"
						className="master-range"
						min={0}
						max={Math.max(0.1, masterDuration)}
						step={0.02}
						value={Math.min(masterTime, masterDuration)}
						disabled={disabled || masterDuration <= 0}
						aria-label="Master timeline scrubber"
						onChange={(event) => onSeek(Number(event.target.value))}
					/>
					<span className="time-readout">
						{formatTime(masterDuration, true)}
					</span>
				</div>

				<div className="transport-actions">
					<div
						className={`status-pill ${showUnsaved ? "has-unsaved" : ""}`}
						title={
							showUnsaved
								? "Unsaved changes — click Save or Export to keep copies"
								: recordedCount > 0
									? "Project saved locally in your browser"
									: undefined
						}
					>
						{statusText}
					</div>
					<button
						type="button"
						className={
							confirmClear
								? "ghost-btn is-danger is-confirming"
								: "ghost-btn is-danger"
						}
						onClick={handleClearClick}
						disabled={disabled}
						title="Remove all recorded tracks"
					>
						<TrashIcon />
						<span>{confirmClear ? "Confirm Clear?" : "Clear All"}</span>
					</button>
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
							{showExportReminder &&
								shouldShowExportReminder &&
								!exportMenuOpen && (
									<div
										className="export-reminder-banner"
										role="status"
										aria-live="polite"
										title="Unsaved 4-track recording — click Save or Export to keep copies"
									>
										<span>Export to save</span>
										<button
											type="button"
											className="banner-close"
											onClick={() => setShowExportReminder(false)}
											aria-label="Dismiss export reminder"
										>
											×
										</button>
									</div>
								)}
							<div
								className={`split-btn-group ${disabled ? "is-disabled" : ""}`}
							>
								<button
									type="button"
									className="accent-btn split-main-btn"
									onClick={() => {
										setExportMenuOpen(false);
										setShowExportReminder(false);
										onExport("video");
									}}
									disabled={disabled}
									title="Export 2x2 grid video with volume, mute, vocal FX, trims, and sync offsets"
								>
									<DownloadIcon />
									<span>Export</span>
								</button>
								<button
									ref={exportToggleBtnRef}
									type="button"
									className={`accent-btn split-toggle-btn ${exportMenuOpen ? "is-open" : ""}`}
									onClick={() => {
										setShowExportReminder(false);
										setExportMenuOpen((prev) => !prev);
									}}
									disabled={disabled}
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
											onExport("video");
										}}
									>
										<VideoIcon />
										<div>
											<span>Export 2x2 Video</span>
											<small>
												{exportDimensions.width}×{exportDimensions.height} grid
												video + audio
											</small>
										</div>
									</button>
									<button
										type="button"
										className="export-menu-item"
										role="menuitem"
										onClick={() => {
											setExportMenuOpen(false);
											onExport("audio");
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

			<p className="transport-verse">
				“The people whom I formed for myself that they might declare my praise.”{" "}
				<span className="transport-verse-ref">— Isaiah 43:21 ESV</span>
			</p>
		</footer>
	);
}
