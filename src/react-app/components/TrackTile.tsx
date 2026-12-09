import { type CSSProperties, useState } from "react";
import {
	clampSyncOffsetMs,
	clampTrimEnd,
	formatTime,
} from "../lib/timeline.ts";
import {
	MIN_TRIM_SEC,
	SLOT_ACCENTS,
	SYNC_OFFSET_LIMIT_MS,
	type SlotIndex,
	type TrackItem,
	type TrackPatch,
} from "../lib/types.ts";
import {
	DownloadIcon,
	MutedIcon,
	PauseIcon,
	PlayIcon,
	RecordIcon,
	RefreshIcon,
	ScissorsIcon,
	StopIcon,
	TrashIcon,
	VolumeIcon,
} from "./Icons.tsx";

export interface TrackTileProps {
	slot: SlotIndex;
	track: TrackItem | null;
	recordingPhase: "idle" | "count-in" | "recording";
	countInRemaining: number;
	recordingElapsedSec: number;
	referenceDurationSec: number;
	isSoloPlaying: boolean;
	isPlayAllActive: boolean;
	currentTimeSec: number;
	mirrorPreview: boolean;
	disableActions: boolean;
	onStartRecord: (slot: SlotIndex) => void;
	onStopRecord: () => void;
	onCancelCountIn: () => void;
	onToggleSolo: (slot: SlotIndex) => void;
	onDelete: (slot: SlotIndex) => void;
	onDownload: (slot: SlotIndex) => void;
	onPatchTrack: (slot: SlotIndex, patch: TrackPatch) => void;
	setRecordedVideoRef: (
		slot: SlotIndex,
		element: HTMLVideoElement | null,
	) => void;
	setLivePreviewRef: (element: HTMLVideoElement | null) => void;
}

/** Single stage slot in the 2x2 grid supporting recording, count-in, solo play, mix, trim, and sync. */
export function TrackTile({
	slot,
	track,
	recordingPhase,
	countInRemaining,
	recordingElapsedSec,
	referenceDurationSec,
	isSoloPlaying,
	isPlayAllActive,
	currentTimeSec,
	mirrorPreview,
	disableActions,
	onStartRecord,
	onStopRecord,
	onCancelCountIn,
	onToggleSolo,
	onDelete,
	onDownload,
	onPatchTrack,
	setRecordedVideoRef,
	setLivePreviewRef,
}: TrackTileProps) {
	const [editorOpen, setEditorOpen] = useState(false);
	const accent = SLOT_ACCENTS[slot];
	const isActiveCapture = recordingPhase !== "idle";

	const isTrimmed =
		track !== null && track.trimEndSec < track.durationSec - 0.05;
	const hasAdjustments =
		track !== null && (isTrimmed || track.syncOffsetMs !== 0);

	const trimFraction =
		track && track.durationSec > 0
			? Math.min(1, track.trimEndSec / track.durationSec)
			: 1;
	const playFraction =
		track && track.durationSec > 0
			? Math.min(1, Math.max(0, currentTimeSec / track.durationSec))
			: 0;
	const recRefFraction =
		referenceDurationSec > 0
			? Math.min(1, recordingElapsedSec / referenceDurationSec)
			: 0;

	const tileStyle = {
		"--slot-accent": accent.color,
		"--slot-glow": accent.glow,
	} as CSSProperties;

	return (
		<article
			className={`track-tile ${track ? "has-track" : "is-empty"} ${isActiveCapture ? "is-capturing" : ""} ${isSoloPlaying ? "is-playing" : ""}`}
			style={tileStyle}
		>
			<div className="tile-stage">
				{isActiveCapture ? (
					<>
						<video
							ref={setLivePreviewRef}
							className={`tile-video ${mirrorPreview ? "is-mirrored" : ""}`}
							autoPlay
							muted
							playsInline
						/>

						{recordingPhase === "count-in" && (
							<div className="count-in-overlay">
								<span className="count-in-number">{countInRemaining}</span>
								<span className="count-in-label">Get Ready</span>
								<button
									type="button"
									className="ghost-btn compact"
									onClick={onCancelCountIn}
								>
									Cancel
								</button>
							</div>
						)}

						{recordingPhase === "recording" && (
							<div className="recording-hud">
								<span className="rec-badge">
									<span className="rec-dot" />
									REC {formatTime(recordingElapsedSec, true)}
								</span>
								<button
									type="button"
									className="stop-rec-btn"
									onClick={onStopRecord}
								>
									<StopIcon />
									<span>Stop</span>
								</button>
							</div>
						)}

						{recordingPhase === "recording" && referenceDurationSec > 0 && (
							<div
								className="rec-guide-bar"
								title={`Existing tracks length: ${formatTime(referenceDurationSec, true)}`}
							>
								<div
									className="rec-guide-fill"
									style={{ width: `${recRefFraction * 100}%` }}
								/>
							</div>
						)}
					</>
				) : track ? (
					<>
						<video
							ref={(el) => setRecordedVideoRef(slot, el)}
							src={track.url}
							className={`tile-video ${track.mirrored ? "is-mirrored" : ""}`}
							playsInline
							preload="auto"
							onClick={() => {
								if (!isPlayAllActive && !disableActions) onToggleSolo(slot);
							}}
						/>

						<div className="tile-overlay-actions">
							<button
								type="button"
								className="tile-icon-btn"
								onClick={() => onStartRecord(slot)}
								disabled={disableActions}
								title={`Retake ${accent.label}`}
								aria-label={`Retake ${accent.label}`}
							>
								<RefreshIcon />
							</button>
							<button
								type="button"
								className="tile-icon-btn"
								onClick={() => onDownload(slot)}
								disabled={disableActions}
								title={`Download ${accent.label}`}
								aria-label={`Download ${accent.label}`}
							>
								<DownloadIcon />
							</button>
							<button
								type="button"
								className="tile-icon-btn is-danger"
								onClick={() => onDelete(slot)}
								disabled={disableActions}
								title={`Delete ${accent.label}`}
								aria-label={`Delete ${accent.label}`}
							>
								<TrashIcon />
							</button>
						</div>

						<div className="tile-progress-track" aria-hidden="true">
							<div
								className="tile-trimmed-region"
								style={{ left: `${trimFraction * 100}%` }}
							/>
							<div
								className="tile-progress-fill"
								style={{ width: `${playFraction * 100}%` }}
							/>
						</div>
					</>
				) : (
					<div className="empty-stage">
						<span className="empty-part">{accent.partHint}</span>
						<button
							type="button"
							className="record-slot-btn"
							onClick={() => onStartRecord(slot)}
							disabled={disableActions}
						>
							<RecordIcon />
							<span>Record {accent.label}</span>
						</button>
					</div>
				)}

				<div className="tile-top-badge">
					<span className="slot-dot" />
					<span className="slot-name">{accent.label}</span>
					{track && !isActiveCapture && (
						<span className="slot-duration">
							{formatTime(track.trimEndSec, true)}
							{isTrimmed ? ` / ${formatTime(track.durationSec, true)}` : ""}
						</span>
					)}
				</div>
			</div>

			{track && !isActiveCapture && (
				<div className="tile-controls">
					<div className="tile-mix-row">
						<button
							type="button"
							className={`solo-btn ${isSoloPlaying ? "is-active" : ""}`}
							onClick={() => onToggleSolo(slot)}
							disabled={disableActions}
							aria-pressed={isSoloPlaying}
							title={isSoloPlaying ? "Pause solo" : "Play this track solo"}
						>
							{isSoloPlaying ? <PauseIcon /> : <PlayIcon />}
							<span>{isSoloPlaying ? "Pause" : "Solo"}</span>
						</button>

						<button
							type="button"
							className={`mute-btn ${track.muted ? "is-muted" : ""}`}
							onClick={() => onPatchTrack(slot, { muted: !track.muted })}
							aria-pressed={track.muted}
							title={track.muted ? "Unmute track" : "Mute track"}
							aria-label={track.muted ? "Unmute track" : "Mute track"}
						>
							{track.muted ? <MutedIcon /> : <VolumeIcon />}
						</button>

						<input
							type="range"
							className="volume-slider"
							min={0}
							max={1}
							step={0.02}
							value={track.volume}
							aria-label={`${accent.label} volume`}
							onChange={(event) =>
								onPatchTrack(slot, { volume: Number(event.target.value) })
							}
						/>

						<button
							type="button"
							className={`trim-toggle-btn ${editorOpen ? "is-open" : ""} ${hasAdjustments ? "has-edits" : ""}`}
							onClick={() => setEditorOpen((open) => !open)}
							aria-expanded={editorOpen}
							title="Trim end of clip & adjust latency sync"
						>
							<ScissorsIcon />
							<span>Trim &amp; Sync</span>
						</button>
					</div>

					{editorOpen && (
						<div className="tile-editor-drawer">
							<div className="editor-row">
								<div className="editor-label">
									<span>Trim End</span>
									<strong>
										{formatTime(track.trimEndSec, true)} /{" "}
										{formatTime(track.durationSec, true)}
									</strong>
								</div>
								<div className="editor-controls">
									<input
										type="range"
										min={Math.min(MIN_TRIM_SEC, track.durationSec)}
										max={track.durationSec}
										step={0.05}
										value={track.trimEndSec}
										aria-label={`${accent.label} trim end`}
										onChange={(event) =>
											onPatchTrack(slot, {
												trimEndSec: clampTrimEnd(
													Number(event.target.value),
													track.durationSec,
												),
											})
										}
									/>
									<button
										type="button"
										className="mini-btn"
										onClick={() =>
											onPatchTrack(slot, {
												trimEndSec: clampTrimEnd(
													currentTimeSec,
													track.durationSec,
												),
											})
										}
										disabled={currentTimeSec < MIN_TRIM_SEC}
										title="Set end trim to this track's current playback position"
									>
										Here
									</button>
									<button
										type="button"
										className="mini-btn"
										onClick={() =>
											onPatchTrack(slot, { trimEndSec: track.durationSec })
										}
										disabled={!isTrimmed}
									>
										Reset
									</button>
								</div>
							</div>

							<div className="editor-row">
								<div className="editor-label">
									<span>Sync Nudge</span>
									<strong>
										{track.syncOffsetMs > 0
											? `+${track.syncOffsetMs}ms`
											: `${track.syncOffsetMs}ms`}
									</strong>
								</div>
								<div className="editor-controls">
									<button
										type="button"
										className="mini-btn"
										onClick={() =>
											onPatchTrack(slot, {
												syncOffsetMs: clampSyncOffsetMs(
													track.syncOffsetMs - 10,
												),
											})
										}
									>
										-10ms
									</button>
									<input
										type="range"
										min={-SYNC_OFFSET_LIMIT_MS}
										max={SYNC_OFFSET_LIMIT_MS}
										step={10}
										value={track.syncOffsetMs}
										aria-label={`${accent.label} sync offset milliseconds`}
										onChange={(event) =>
											onPatchTrack(slot, {
												syncOffsetMs: clampSyncOffsetMs(
													Number(event.target.value),
												),
											})
										}
									/>
									<button
										type="button"
										className="mini-btn"
										onClick={() =>
											onPatchTrack(slot, {
												syncOffsetMs: clampSyncOffsetMs(
													track.syncOffsetMs + 10,
												),
											})
										}
									>
										+10ms
									</button>
									<button
										type="button"
										className="mini-btn"
										onClick={() => onPatchTrack(slot, { syncOffsetMs: 0 })}
										disabled={track.syncOffsetMs === 0}
									>
										0ms
									</button>
								</div>
							</div>
						</div>
					)}
				</div>
			)}
		</article>
	);
}
