import {
	type CSSProperties,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import {
	findFxPresetId,
	FX_PRESETS,
	hasActiveEq,
	hasActiveFx,
	MAX_ECHO_MS,
	MAX_EQ_DB,
	mergeEffectsScope,
	MIN_ECHO_MS,
	MIN_EQ_DB,
	TONE_PRESETS,
	type TrackEffects,
	type VocalTonePreset,
} from "../lib/effects.ts";
import { seekVideoSafely } from "../lib/media.ts";
import {
	clampSyncOffsetMs,
	clampTrimEnd,
	formatTime,
	getInitialTrackTime,
	getTrackStartSec,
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
	SlidersIcon,
	SparklesIcon,
	StopIcon,
	TrashIcon,
	VolumeIcon,
} from "./Icons.tsx";
import { useDismissablePopover } from "./overlays.tsx";

interface TrackTileProps {
	slot: SlotIndex;
	track: TrackItem | null;
	recordingPhase: "idle" | "preparing" | "count-in" | "recording";
	countInRemaining: number;
	recordingElapsedSec: number;
	referenceDurationSec: number;
	isSoloPlaying: boolean;
	isPlayAllActive: boolean;
	currentTimeSec: number;
	mirrorPreview: boolean;
	disableActions: boolean;
	canApplyEffectsToAll: boolean;
	canApplyEqToAll: boolean;
	onStartRecord: (slot: SlotIndex) => void;
	onStopRecord: () => void;
	onCancelCountIn: () => void;
	onToggleSolo: (slot: SlotIndex) => void;
	onSeekTrack?: (slot: SlotIndex, timeSec: number) => void;
	onScrubStart?: (slot: SlotIndex) => void;
	onScrubEnd?: (slot: SlotIndex) => void;
	onDelete: (slot: SlotIndex) => void;
	onDownload: (slot: SlotIndex) => void;
	onPatchTrack: (slot: SlotIndex, patch: TrackPatch) => void;
	onApplyEffectsToAll: (slot: SlotIndex) => void;
	onApplyEqToAll: (slot: SlotIndex) => void;
	setRecordedVideoRef: (
		slot: SlotIndex,
		element: HTMLVideoElement | null,
	) => void;
	setLivePreviewRef: (element: HTMLVideoElement | null) => void;
}

type ActiveDrawer = "none" | "trim" | "fx" | "eq";

interface TrackVolumePopoverProps {
	slotLabel: string;
	volume: number;
	muted: boolean;
	disabled: boolean;
	onChangeVolume: (volume: number) => void;
	onToggleMute: () => void;
}

/** Floating volume slider and mute toggle anchored above the track volume button. */
export function TrackVolumePopover({
	slotLabel,
	volume,
	muted,
	disabled,
	onChangeVolume,
	onToggleMute,
}: TrackVolumePopoverProps) {
	return (
		<div
			className="volume-popover"
			role="group"
			aria-label={`${slotLabel} volume controls`}
		>
			<button
				type="button"
				className={`mute-btn ${muted ? "is-muted" : ""}`}
				onClick={onToggleMute}
				disabled={disabled}
				aria-pressed={muted}
				title={muted ? "Unmute track" : "Mute track"}
				aria-label={muted ? `Unmute ${slotLabel}` : `Mute ${slotLabel}`}
			>
				{muted ? <MutedIcon /> : <VolumeIcon />}
			</button>
			<input
				type="range"
				className={`volume-slider ${muted ? "is-muted" : ""}`}
				min={0}
				max={1}
				step={0.02}
				value={volume}
				disabled={disabled}
				aria-label={`${slotLabel} volume`}
				onChange={(event) => onChangeVolume(Number(event.target.value))}
			/>
			<span className={`volume-readout ${muted ? "is-muted" : ""}`}>
				{muted ? "Muted" : `${Math.round(volume * 100)}%`}
			</span>
		</div>
	);
}

interface TrackFxDrawerProps {
	slotLabel: string;
	effects: TrackEffects;
	disabled: boolean;
	canApplyToAll: boolean;
	onChangeEffects: (effects: TrackEffects) => void;
	onApplyToAll: () => void;
}

const EQ_BANDS: readonly {
	key: "eqHighDb" | "eqMidDb" | "eqBassDb";
	label: string;
	hint: string;
}[] = [
	{ key: "eqHighDb", label: "High", hint: "High shelf (5 kHz)" },
	{ key: "eqMidDb", label: "Mid", hint: "Mid peak (1.2 kHz)" },
	{ key: "eqBassDb", label: "Bass", hint: "Low shelf (200 Hz)" },
];

function formatEqDb(db: number): string {
	const rounded = Math.round(db) || 0;
	return rounded > 0 ? `+${rounded} dB` : `${rounded} dB`;
}

/** Per-track 3-band vocal equalizer drawer with High, Mid, and Bass sliders. */
export function TrackEqDrawer({
	slotLabel,
	effects,
	disabled,
	canApplyToAll,
	onChangeEffects,
	onApplyToAll,
}: TrackFxDrawerProps) {
	const isEqEdited = hasActiveEq(effects);

	return (
		<div className="tile-editor-drawer">
			<div className="eq-drawer-header">
				<span className="eq-drawer-title">3-Band EQ</span>
				<div className="eq-drawer-actions">
					<button
						type="button"
						className="mini-btn"
						disabled={disabled || !isEqEdited}
						onClick={() =>
							onChangeEffects({
								...effects,
								eqBassDb: 0,
								eqMidDb: 0,
								eqHighDb: 0,
							})
						}
						title="Reset High, Mid, and Bass EQ to 0 dB"
					>
						Reset
					</button>
					<button
						type="button"
						className="mini-btn fx-apply-all-btn"
						disabled={disabled || !canApplyToAll}
						onClick={onApplyToAll}
						title="Apply this track's EQ to all recorded tracks"
					>
						Add to All
					</button>
				</div>
			</div>

			{EQ_BANDS.map((band) => {
				const value = effects[band.key];
				return (
					<div key={band.key} className="editor-row">
						<div className="editor-label">
							<span>{band.label}</span>
							<strong>{formatEqDb(value)}</strong>
						</div>
						<div className="editor-controls">
							<input
								type="range"
								min={MIN_EQ_DB}
								max={MAX_EQ_DB}
								step={1}
								value={value}
								disabled={disabled}
								aria-label={`${slotLabel} ${band.label.toLowerCase()} EQ`}
								title={band.hint}
								onChange={(event) =>
									onChangeEffects({
										...effects,
										[band.key]: Number(event.target.value),
									})
								}
							/>
						</div>
					</div>
				);
			})}
		</div>
	);
}

/** Per-track vocal FX drawer combining preset selection and fine-tuning controls. */
export function TrackFxDrawer({
	slotLabel,
	effects,
	disabled,
	canApplyToAll,
	onChangeEffects,
	onApplyToAll,
}: TrackFxDrawerProps) {
	const selectedPresetId = findFxPresetId(effects) ?? "custom";
	const updateEffects = (patch: Partial<TrackEffects>) => {
		onChangeEffects({ ...effects, ...patch });
	};

	return (
		<div className="tile-editor-drawer">
			<div className="fx-preset-row">
				<label className="fx-preset-label">
					<span>Effect</span>
					<select
						className={`fx-tone-select fx-preset-select ${selectedPresetId !== "dry" ? "is-selected" : ""}`}
						value={selectedPresetId}
						disabled={disabled}
						aria-label={`${slotLabel} sound effects`}
						onChange={(event) => {
							const preset = FX_PRESETS.find(
								(item) => item.id === event.target.value,
							);
							if (preset) {
								onChangeEffects(
									mergeEffectsScope(effects, preset.effects, "fx"),
								);
							}
						}}
					>
						{FX_PRESETS.map((preset) => (
							<option key={preset.id} value={preset.id}>
								{preset.label}
							</option>
						))}
						{selectedPresetId === "custom" && (
							<option value="custom" disabled>
								Custom
							</option>
						)}
					</select>
				</label>

				<button
					type="button"
					className="mini-btn fx-apply-all-btn"
					disabled={disabled || !canApplyToAll}
					onClick={onApplyToAll}
					title="Apply this track's sound effects to all recorded tracks"
				>
					Add to All
				</button>
			</div>

			<div className="editor-row">
				<div className="editor-label">
					<span>Reverb</span>
					<strong>{Math.round(effects.reverb * 100)}%</strong>
				</div>
				<div className="editor-controls">
					<input
						type="range"
						min={0}
						max={1}
						step={0.02}
						value={effects.reverb}
						disabled={disabled}
						aria-label={`${slotLabel} reverb`}
						onChange={(event) =>
							updateEffects({ reverb: Number(event.target.value) })
						}
					/>
				</div>
			</div>

			<div className="editor-row">
				<div className="editor-label">
					<span>Echo</span>
					<strong>
						{Math.round(effects.echo * 100)}% · {effects.echoTimeMs}ms
					</strong>
				</div>
				<div className="editor-controls">
					<input
						type="range"
						min={0}
						max={1}
						step={0.02}
						value={effects.echo}
						disabled={disabled}
						aria-label={`${slotLabel} echo mix`}
						onChange={(event) =>
							updateEffects({ echo: Number(event.target.value) })
						}
					/>
					<input
						type="range"
						min={MIN_ECHO_MS}
						max={MAX_ECHO_MS}
						step={10}
						value={effects.echoTimeMs}
						disabled={disabled || effects.echo <= 0.01}
						aria-label={`${slotLabel} echo delay time`}
						title="Echo delay spacing (ms)"
						onChange={(event) =>
							updateEffects({
								echoTimeMs: Number(event.target.value),
							})
						}
					/>
				</div>
			</div>

			<div className="fx-bottom-row">
				<label className="fx-tone-label">
					<span>Tone</span>
					<select
						className="fx-tone-select"
						value={effects.tone}
						disabled={disabled}
						aria-label={`${slotLabel} vocal tone`}
						onChange={(event) =>
							updateEffects({
								tone: event.target.value as VocalTonePreset,
							})
						}
					>
						{TONE_PRESETS.map((tone) => (
							<option key={tone.value} value={tone.value}>
								{tone.label}
							</option>
						))}
					</select>
				</label>

				<button
					type="button"
					className={`mini-btn ${effects.compressor ? "is-selected" : ""}`}
					disabled={disabled}
					onClick={() => updateEffects({ compressor: !effects.compressor })}
					aria-pressed={effects.compressor}
					title="Gentle vocal compression to even out loud and quiet phrases"
				>
					Leveler {effects.compressor ? "On" : "Off"}
				</button>
			</div>
		</div>
	);
}

/** Single SATB stage slot in the 2x2 grid supporting recording, solo play, mix, trim, sync, EQ, and vocal FX. */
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
	canApplyEffectsToAll,
	canApplyEqToAll,
	onStartRecord,
	onStopRecord,
	onCancelCountIn,
	onToggleSolo,
	onSeekTrack,
	onScrubStart,
	onScrubEnd,
	onDelete,
	onDownload,
	onPatchTrack,
	onApplyEffectsToAll,
	onApplyEqToAll,
	setRecordedVideoRef,
	setLivePreviewRef,
}: TrackTileProps) {
	const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>("none");
	const [volumeOpen, setVolumeOpen] = useState(false);
	const [isScrubbing, setIsScrubbing] = useState(false);
	const volumeAnchorRef = useRef<HTMLDivElement>(null);
	const volumeBtnRef = useRef<HTMLButtonElement>(null);
	const scrubCleanupRef = useRef<(() => void) | null>(null);
	const trackUrl = track?.url ?? null;
	const accent = SLOT_ACCENTS[slot];
	const isActiveCapture = recordingPhase !== "idle";
	const hasControls = track !== null && !isActiveCapture;
	const controlsDisabled = !hasControls || disableActions;
	const showVolumePopover = Boolean(
		track && !isActiveCapture && !disableActions && volumeOpen,
	);
	const volumePercent = Math.round((track?.volume ?? 1) * 100);
	const isSilent = Boolean(track && (track.muted || track.volume === 0));

	const clearScrubListeners = useCallback(() => {
		scrubCleanupRef.current?.();
		scrubCleanupRef.current = null;
	}, []);

	useEffect(() => {
		if (!trackUrl || isActiveCapture) {
			setActiveDrawer("none");
		}
		if (!trackUrl || isActiveCapture || disableActions) {
			setVolumeOpen(false);
			clearScrubListeners();
			setIsScrubbing(false);
		}
	}, [trackUrl, isActiveCapture, disableActions, clearScrubListeners]);

	useEffect(() => clearScrubListeners, [clearScrubListeners]);

	const handleScrubPointerDown = useCallback(
		(event: ReactPointerEvent<HTMLInputElement>) => {
			if (disableActions) return;
			if (event.pointerType === "mouse" && event.button !== 0) return;
			clearScrubListeners();
			setIsScrubbing(true);
			onScrubStart?.(slot);
			const finish = () => {
				clearScrubListeners();
				setIsScrubbing(false);
				onScrubEnd?.(slot);
			};
			window.addEventListener("pointerup", finish);
			window.addEventListener("pointercancel", finish);
			scrubCleanupRef.current = () => {
				window.removeEventListener("pointerup", finish);
				window.removeEventListener("pointercancel", finish);
			};
		},
		[clearScrubListeners, disableActions, onScrubEnd, onScrubStart, slot],
	);

	const closeVolumePopover = useCallback(() => {
		setVolumeOpen(false);
	}, []);

	useDismissablePopover(
		showVolumePopover,
		volumeAnchorRef,
		closeVolumePopover,
		volumeBtnRef,
	);

	const trimStartSec = track ? getTrackStartSec(track) : 0;
	const playableMaxSec = track
		? Math.max(0.1, track.durationSec - trimStartSec)
		: 0;
	const playableTrimSec = track
		? Math.max(0, track.trimEndSec - trimStartSec)
		: 0;
	const isTrimmed =
		track !== null && track.trimEndSec < track.durationSec - 0.05;
	const hasTrimOrSync =
		track !== null && (isTrimmed || track.syncOffsetMs !== 0);
	const hasFx = track !== null && hasActiveFx(track.effects);
	const hasEq = track !== null && hasActiveEq(track.effects);

	const trimFraction =
		track && playableMaxSec > 0
			? Math.min(1, playableTrimSec / playableMaxSec)
			: 1;
	const playFraction =
		track && playableMaxSec > 0
			? Math.min(
					1,
					Math.max(0, (currentTimeSec - trimStartSec) / playableMaxSec),
				)
			: 0;
	const recRefFraction =
		referenceDurationSec > 0
			? Math.min(1, recordingElapsedSec / referenceDurationSec)
			: 0;

	const tileStyle = {
		"--part-accent": accent.color,
		"--part-glow": accent.glow,
	} as CSSProperties;

	const toggleDrawer = (drawer: Exclude<ActiveDrawer, "none">) => {
		setActiveDrawer((prev) => (prev === drawer ? "none" : drawer));
	};

	const handleRecordedVideoRef = useCallback(
		(element: HTMLVideoElement | null) => {
			setRecordedVideoRef(slot, element);
		},
		[setRecordedVideoRef, slot],
	);

	return (
		<article
			className={`track-tile ${track ? "has-track" : ""} ${isActiveCapture ? "is-capturing" : ""} ${isSoloPlaying ? "is-playing" : ""} ${showVolumePopover ? "is-volume-open" : ""}`}
			style={tileStyle}
		>
			<div className="tile-stage">
				{isActiveCapture ? (
					<>
						<video
							key="live"
							ref={setLivePreviewRef}
							className={`tile-video ${mirrorPreview ? "is-mirrored" : ""}`}
							autoPlay
							muted
							playsInline
						/>

						{recordingPhase === "preparing" && (
							<div className="count-in-overlay">
								<span className="count-in-label">Starting camera…</span>
								<button
									type="button"
									className="ghost-btn compact"
									onClick={onCancelCountIn}
								>
									Cancel
								</button>
							</div>
						)}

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
							key="recorded"
							ref={handleRecordedVideoRef}
							src={track.url}
							className={`tile-video ${track.mirrored ? "is-mirrored" : ""}`}
							playsInline
							preload="auto"
							onLoadedMetadata={(event) => {
								const video = event.currentTarget;
								if (!isPlayAllActive && !isSoloPlaying && video.paused) {
									seekVideoSafely(
										video,
										currentTimeSec > trimStartSec
											? Math.min(track.trimEndSec, currentTimeSec)
											: getInitialTrackTime(track),
										0.02,
									);
								}
							}}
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

						<div
							className={`tile-progress-scrubber ${isScrubbing ? "is-scrubbing" : ""} ${disableActions ? "is-disabled" : ""}`}
						>
							<input
								type="range"
								className="tile-progress-input"
								min={trimStartSec}
								max={trimStartSec + playableMaxSec}
								step="any"
								value={Math.min(
									trimStartSec + playableMaxSec,
									Math.max(trimStartSec, currentTimeSec),
								)}
								disabled={disableActions}
								aria-label={`${accent.label} playback slider`}
								aria-valuetext={`${formatTime(Math.max(0, Math.min(playableTrimSec, currentTimeSec - trimStartSec)), true)} of ${formatTime(playableTrimSec, true)}`}
								title="Click or drag to seek playback"
								onPointerDown={handleScrubPointerDown}
								onChange={(event) =>
									onSeekTrack?.(slot, Number(event.target.value))
								}
							/>
							<div className="tile-progress-track" aria-hidden="true">
								<div
									className="tile-trimmed-region"
									style={{ left: `${trimFraction * 100}%` }}
								/>
								<div
									className="tile-progress-fill"
									style={{ width: `${playFraction * 100}%` }}
								/>
								<span
									className="tile-progress-thumb"
									style={{
										left: `clamp(4px, ${playFraction * 100}%, calc(100% - 4px))`,
									}}
								/>
							</div>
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
					<span>{accent.label}</span>
					{track && !isActiveCapture && (
						<span className="slot-duration">
							{formatTime(playableTrimSec, true)}
							{isTrimmed ? ` / ${formatTime(playableMaxSec, true)}` : ""}
						</span>
					)}
				</div>
			</div>

			<div className="tile-controls">
				<div className="tile-mix-row">
					<button
						type="button"
						className={`solo-btn ${hasControls && isSoloPlaying ? "is-active" : ""}`}
						onClick={() => onToggleSolo(slot)}
						disabled={controlsDisabled}
						aria-pressed={hasControls && isSoloPlaying}
						aria-label={
							hasControls && isSoloPlaying
								? "Pause solo"
								: "Play this track solo"
						}
						title={
							hasControls && isSoloPlaying
								? "Pause solo"
								: "Play this track solo"
						}
					>
						{hasControls && isSoloPlaying ? <PauseIcon /> : <PlayIcon />}
						<span>{hasControls && isSoloPlaying ? "Pause" : "Solo"}</span>
					</button>

					<div className="volume-anchor" ref={volumeAnchorRef}>
						<button
							ref={volumeBtnRef}
							type="button"
							className={`mute-btn ${track?.muted ? "is-muted" : ""} ${showVolumePopover ? "is-open" : ""}`}
							onClick={() => setVolumeOpen((prev) => !prev)}
							disabled={controlsDisabled}
							aria-expanded={showVolumePopover}
							aria-label={track?.muted ? "Volume (muted)" : "Volume"}
							title={
								track?.muted
									? "Adjust volume or unmute (muted)"
									: `Adjust volume (${volumePercent}%)`
							}
						>
							{isSilent ? <MutedIcon /> : <VolumeIcon />}
						</button>

						{showVolumePopover && track && (
							<TrackVolumePopover
								slotLabel={accent.label}
								volume={track.volume}
								muted={track.muted}
								disabled={disableActions}
								onChangeVolume={(nextVolume) =>
									onPatchTrack(slot, {
										volume: nextVolume,
										...(track.muted && nextVolume > 0 ? { muted: false } : {}),
									})
								}
								onToggleMute={() => onPatchTrack(slot, { muted: !track.muted })}
							/>
						)}
					</div>

					<button
						type="button"
						className={`trim-toggle-btn ${hasControls && activeDrawer === "fx" ? "is-open" : ""} ${hasFx ? "has-edits" : ""}`}
						onClick={() => toggleDrawer("fx")}
						disabled={controlsDisabled}
						aria-expanded={hasControls && activeDrawer === "fx"}
						aria-label="Sound effects"
						title="Add vocal sound effects (Reverb, Echo, Tone, Leveler)"
					>
						<SparklesIcon />
						<span>FX</span>
					</button>

					<button
						type="button"
						className={`trim-toggle-btn ${hasControls && activeDrawer === "eq" ? "is-open" : ""} ${hasEq ? "has-edits" : ""}`}
						onClick={() => toggleDrawer("eq")}
						disabled={controlsDisabled}
						aria-expanded={hasControls && activeDrawer === "eq"}
						aria-label="Equalizer"
						title="Adjust High, Mid, and Bass EQ"
					>
						<SlidersIcon />
						<span>EQ</span>
					</button>

					<button
						type="button"
						className={`trim-toggle-btn ${hasControls && activeDrawer === "trim" ? "is-open" : ""} ${hasTrimOrSync ? "has-edits" : ""}`}
						onClick={() => toggleDrawer("trim")}
						disabled={controlsDisabled}
						aria-expanded={hasControls && activeDrawer === "trim"}
						aria-label="Trim and sync"
						title="Trim end of clip & adjust latency sync"
					>
						<ScissorsIcon />
						<span>Trim</span>
					</button>
				</div>

				{track && !isActiveCapture && activeDrawer === "fx" && (
					<TrackFxDrawer
						slotLabel={accent.label}
						effects={track.effects}
						disabled={disableActions}
						canApplyToAll={canApplyEffectsToAll}
						onChangeEffects={(effects) => onPatchTrack(slot, { effects })}
						onApplyToAll={() => onApplyEffectsToAll(slot)}
					/>
				)}

				{track && !isActiveCapture && activeDrawer === "eq" && (
					<TrackEqDrawer
						slotLabel={accent.label}
						effects={track.effects}
						disabled={disableActions}
						canApplyToAll={canApplyEqToAll}
						onChangeEffects={(effects) => onPatchTrack(slot, { effects })}
						onApplyToAll={() => onApplyEqToAll(slot)}
					/>
				)}

				{track && !isActiveCapture && activeDrawer === "trim" && (
					<div className="tile-editor-drawer">
						<div className="editor-row">
							<div className="editor-label">
								<span>Trim End</span>
								<strong>
									{formatTime(playableTrimSec, true)} /{" "}
									{formatTime(playableMaxSec, true)}
								</strong>
							</div>
							<div className="editor-controls">
								<input
									type="range"
									min={Math.min(track.durationSec, trimStartSec + MIN_TRIM_SEC)}
									max={track.durationSec}
									step={0.05}
									value={track.trimEndSec}
									disabled={disableActions}
									aria-label={`${accent.label} trim end`}
									onChange={(event) =>
										onPatchTrack(slot, {
											trimEndSec: clampTrimEnd(
												Number(event.target.value),
												track.durationSec,
												trimStartSec,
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
												trimStartSec,
											),
										})
									}
									disabled={
										disableActions ||
										currentTimeSec < trimStartSec + MIN_TRIM_SEC
									}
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
									disabled={disableActions || !isTrimmed}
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
									disabled={
										disableActions ||
										track.syncOffsetMs <= -SYNC_OFFSET_LIMIT_MS
									}
									onClick={() =>
										onPatchTrack(slot, {
											syncOffsetMs: clampSyncOffsetMs(track.syncOffsetMs - 10),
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
									disabled={disableActions}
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
									disabled={
										disableActions || track.syncOffsetMs >= SYNC_OFFSET_LIMIT_MS
									}
									onClick={() =>
										onPatchTrack(slot, {
											syncOffsetMs: clampSyncOffsetMs(track.syncOffsetMs + 10),
										})
									}
								>
									+10ms
								</button>
								<button
									type="button"
									className="mini-btn"
									onClick={() => onPatchTrack(slot, { syncOffsetMs: 0 })}
									disabled={disableActions || track.syncOffsetMs === 0}
								>
									0ms
								</button>
							</div>
						</div>
					</div>
				)}
			</div>
		</article>
	);
}
