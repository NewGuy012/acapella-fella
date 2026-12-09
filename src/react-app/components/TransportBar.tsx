import { formatTime } from "../lib/timeline.ts";
import { LoopIcon, PauseIcon, PlayIcon, RestartIcon } from "./Icons.tsx";

export interface TransportBarProps {
	recordedCount: number;
	isPlayingAll: boolean;
	isBusyRecording: boolean;
	masterTime: number;
	masterDuration: number;
	loopPlayback: boolean;
	statusText: string;
	errorMessage: string | null;
	onTogglePlayAll: () => void;
	onRestart: () => void;
	onSeek: (timeSec: number) => void;
	onToggleLoop: () => void;
	onDismissError: () => void;
}

/** Bottom transport deck for synchronized Play All, Restart, Looping, and timeline scrubbing. */
export function TransportBar({
	recordedCount,
	isPlayingAll,
	isBusyRecording,
	masterTime,
	masterDuration,
	loopPlayback,
	statusText,
	errorMessage,
	onTogglePlayAll,
	onRestart,
	onSeek,
	onToggleLoop,
	onDismissError,
}: TransportBarProps) {
	const disabled = recordedCount === 0 || isBusyRecording;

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

				<div className="status-pill">{statusText}</div>
			</div>
		</footer>
	);
}
