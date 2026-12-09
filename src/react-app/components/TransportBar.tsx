import { useEffect, useState } from "react";
import { formatTime } from "../lib/timeline.ts";
import {
	LoopIcon,
	PauseIcon,
	PlayIcon,
	RestartIcon,
	TrashIcon,
} from "./Icons.tsx";

export interface TransportBarProps {
	recordedCount: number;
	isPlayingAll: boolean;
	isBusy: boolean;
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
	onDismissError: () => void;
}

/** Bottom transport deck for synchronized Play All, Restart, Looping, timeline scrubbing, and Clear All. */
export function TransportBar({
	recordedCount,
	isPlayingAll,
	isBusy,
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
	onDismissError,
}: TransportBarProps) {
	const [confirmClear, setConfirmClear] = useState(false);
	const disabled = recordedCount === 0 || isBusy;

	useEffect(() => {
		if (!confirmClear) return;
		if (disabled) {
			setConfirmClear(false);
			return;
		}
		const timer = setTimeout(() => setConfirmClear(false), 3000);
		return () => clearTimeout(timer);
	}, [confirmClear, disabled]);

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
						className={`play-all-btn ${isPlayingAll ? "is-playing" : ""}`}
						onClick={onTogglePlayAll}
						disabled={disabled}
					>
						{isPlayingAll ? <PauseIcon /> : <PlayIcon />}
						<span>{isPlayingAll ? "Pause All" : "Play All"}</span>
					</button>

					<button
						type="button"
						className="ghost-btn"
						onClick={onRestart}
						disabled={disabled}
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
					<div className="status-pill">{statusText}</div>
					<button
						type="button"
						className={`ghost-btn ${confirmClear ? "is-danger" : ""}`}
						onClick={handleClearClick}
						disabled={disabled}
						title="Remove all recorded tracks"
					>
						<TrashIcon />
						<span>{confirmClear ? "Confirm Clear?" : "Clear All"}</span>
					</button>
				</div>
			</div>

			<p className="transport-verse">
				“The people whom I formed for myself that they might declare my praise.”{" "}
				<span className="transport-verse-ref">— Isaiah 43:21 ESV</span>
			</p>
		</footer>
	);
}
