import {
	type CSSProperties,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import "./App.css";
import { HeaderBar } from "./components/HeaderBar.tsx";
import { TrackTile } from "./components/TrackTile.tsx";
import { TransportBar } from "./components/TransportBar.tsx";
import {
	type BoundMediaSource,
	type BoundSlotFx,
	clampEffects,
	createTrackFxChain,
	DEFAULT_EFFECTS,
	syncMediaElementFx,
	type TrackFxNodeGraph,
} from "./lib/effects.ts";
import {
	computeTrackAudioWindow,
	type ExportKind,
	exportGridAudio,
	exportGridVideo,
} from "./lib/exporter.ts";
import {
	buildMediaConstraints,
	downloadBlob,
	extensionForMimeType,
	getReportedAudioLatencyMs,
	listMediaDevices,
	needsPlaybackPreparation,
	PLAYBACK_READY_TIMEOUT_MS,
	type PlaybackVideoTarget,
	pickRecorderMimeType,
	raceWithTimeout,
	resolveBlobDuration,
	runSyncCalibration,
	seekVideoSafely,
	syncVideoPlayback,
	waitForPlaybackReady,
} from "./lib/media.ts";
import { type BeatEvent, MetronomeEngine } from "./lib/metronome.ts";
import {
	clearTracks,
	deleteTrack,
	loadStudio,
	saveSettings,
	saveTrack,
} from "./lib/storage.ts";
import {
	calculateTapTempoBpm,
	clampBpm,
	clampGridZoom,
	clampRecordingLatencyMs,
	clampSyncOffsetMs,
	clampTrimEnd,
	clampTrimStart,
	getBeatsPerBar,
	getInitialTrackTime,
	getMasterDuration,
	getTrackStartSec,
	getTrackVideoTime,
} from "./lib/timeline.ts";
import {
	DEFAULT_SETTINGS,
	normalizeHexColor,
	SLOT_ACCENTS,
	SLOT_INDICES,
	TIME_SIGNATURES,
	TRACK_OUTLINE_MODES,
	type SlotIndex,
	type StudioSettings,
	type TrackItem,
	type TrackPatch,
	type TrackRecord,
	VIDEO_ASPECT_RATIOS,
	VIDEO_RESOLUTIONS,
} from "./lib/types.ts";

type TrackSlots = [
	TrackItem | null,
	TrackItem | null,
	TrackItem | null,
	TrackItem | null,
];

type PlayheadTuple = [number, number, number, number];

interface CaptureState {
	slot: SlotIndex | null;
	phase: "idle" | "preparing" | "count-in" | "recording";
	countInRemaining: number;
	elapsedSec: number;
}

interface ActiveBufferPlayback {
	slot: SlotIndex;
	track: TrackItem;
	source: AudioBufferSourceNode;
	fx: TrackFxNodeGraph;
}

interface PlaybackClock {
	mode: "all" | "solo";
	audioCtx: AudioContext | null;
	anchorAudioTime: number;
}

const EMPTY_TRACKS: TrackSlots = [null, null, null, null];
const ZERO_PLAYHEADS: PlayheadTuple = [0, 0, 0, 0];
const IDLE_CAPTURE: CaptureState = {
	slot: null,
	phase: "idle",
	countInRemaining: 0,
	elapsedSec: 0,
};

function revokeTrackUrls(slots: readonly (TrackItem | null)[]): void {
	for (const track of slots) {
		if (track) URL.revokeObjectURL(track.url);
	}
}

function stopMediaStream(stream: MediaStream | null): void {
	if (!stream) return;
	for (const mediaTrack of stream.getTracks()) {
		mediaTrack.stop();
	}
}

function clampVolume(volume: number): number {
	return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
}

function disposeBufferPlayback(active: ActiveBufferPlayback): void {
	try {
		active.source.stop(0);
	} catch {
		// Ignore sources that already stopped or never started.
	}
	active.source.disconnect();
	active.fx.dispose();
}

function stopRecorderQuietly(recorder: MediaRecorder | null): void {
	if (!recorder || recorder.state === "inactive") return;
	recorder.ondataavailable = null;
	recorder.onstart = null;
	recorder.onstop = null;
	recorder.onerror = null;
	try {
		recorder.stop();
	} catch {
		// Ignore recorder state errors while tearing down an aborted session.
	}
}

function toFriendlyMediaError(error: unknown): string {
	if (error instanceof DOMException) {
		if (
			error.name === "NotAllowedError" ||
			error.name === "PermissionDeniedError"
		) {
			return "Camera or microphone permission was denied. Allow access in your browser settings and try again.";
		}
		if (
			error.name === "NotFoundError" ||
			error.name === "DevicesNotFoundError"
		) {
			return "No camera or microphone was detected. Connect a device or check Settings.";
		}
		if (error.name === "NotReadableError" || error.name === "TrackStartError") {
			return "Your camera or microphone is already in use by another app.";
		}
		if (
			error.name === "OverconstrainedError" ||
			error.name === "ConstraintNotSatisfiedError"
		) {
			return "The selected camera or microphone is unavailable. Check Settings.";
		}
	}
	return error instanceof Error
		? error.message
		: "Something went wrong accessing media devices.";
}

function App() {
	const [tracks, setTracks] = useState<TrackSlots>(EMPTY_TRACKS);
	const [settings, setSettings] = useState<StudioSettings>(DEFAULT_SETTINGS);
	const [hydrated, setHydrated] = useState(false);

	const [capture, setCapture] = useState<CaptureState>(IDLE_CAPTURE);
	const [soloSlot, setSoloSlot] = useState<SlotIndex | null>(null);
	const [isPlayingAll, setIsPlayingAll] = useState(false);
	const [isPreparingPlayback, setIsPreparingPlayback] = useState(false);
	const [playAllNonce, setPlayAllNonce] = useState(0);
	const [masterTime, setMasterTime] = useState(0);
	const [playheads, setPlayheads] = useState<PlayheadTuple>(ZERO_PLAYHEADS);

	const [activeBeat, setActiveBeat] = useState<{
		beatInBar: number;
		isCountIn: boolean;
	} | null>(null);
	const [practiceClickActive, setPracticeClickActive] = useState(false);

	const [exportState, setExportState] = useState<{
		kind: ExportKind;
		progress: number;
	} | null>(null);
	const exportProgress = exportState?.progress ?? null;
	const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
	const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
	const [isCalibrating, setIsCalibrating] = useState(false);
	const [calibrationError, setCalibrationError] = useState<string | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const isBusyRecording = capture.phase !== "idle";
	const isStudioBusy =
		isBusyRecording || exportProgress !== null || isCalibrating;

	const tracksRef = useRef<TrackSlots>(EMPTY_TRACKS);
	const settingsRef = useRef<StudioSettings>(DEFAULT_SETTINGS);
	const videoRefs = useRef<Map<SlotIndex, HTMLVideoElement>>(new Map());
	const lastVideoSeekMsRef = useRef<Map<SlotIndex, number>>(new Map());
	const playbackAudioCtxRef = useRef<AudioContext | null>(null);
	const audioBuffersRef = useRef<WeakMap<Blob, AudioBuffer>>(new WeakMap());
	const audioBufferPromisesRef = useRef<
		WeakMap<Blob, Promise<AudioBuffer | null>>
	>(new WeakMap());
	const activeBufferPlaybacksRef = useRef<Map<SlotIndex, ActiveBufferPlayback>>(
		new Map(),
	);
	const videoSourceMapRef = useRef<WeakMap<HTMLMediaElement, BoundMediaSource>>(
		new WeakMap(),
	);
	const slotFxMapRef = useRef<Map<SlotIndex, BoundSlotFx>>(new Map());
	const liveVideoElRef = useRef<HTMLVideoElement | null>(null);
	const liveStreamRef = useRef<MediaStream | null>(null);
	const recorderRef = useRef<MediaRecorder | null>(null);
	const captureSessionRef = useRef(0);
	const metronomeRef = useRef<MetronomeEngine | null>(null);
	const beatFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const tapTimestampsRef = useRef<number[]>([]);
	const masterTimeRef = useRef(0);
	const playAnchorMsRef = useRef(0);
	const playbackClockRef = useRef<PlaybackClock | null>(null);
	const exportAbortRef = useRef<AbortController | null>(null);
	const calibrationAbortRef = useRef<AbortController | null>(null);
	const prevUrlsRef = useRef<(string | null)[]>([null, null, null, null]);
	const pendingSaveSlotsRef = useRef<Set<SlotIndex>>(new Set());
	const pendingSaveRecordsRef = useRef<Map<SlotIndex, TrackRecord>>(new Map());
	const saveTimersRef = useRef<Map<SlotIndex, ReturnType<typeof setTimeout>>>(
		new Map(),
	);

	const cancelPendingSave = useCallback((slot?: SlotIndex) => {
		if (slot === undefined) {
			pendingSaveSlotsRef.current.clear();
			pendingSaveRecordsRef.current.clear();
			for (const timer of saveTimersRef.current.values()) {
				clearTimeout(timer);
			}
			saveTimersRef.current.clear();
			return;
		}
		pendingSaveSlotsRef.current.delete(slot);
		pendingSaveRecordsRef.current.delete(slot);
		const timer = saveTimersRef.current.get(slot);
		if (timer !== undefined) {
			clearTimeout(timer);
			saveTimersRef.current.delete(slot);
		}
	}, []);

	useEffect(() => {
		tracksRef.current = tracks;
	}, [tracks]);

	useEffect(() => {
		const prevUrls = prevUrlsRef.current;
		for (const slot of SLOT_INDICES) {
			const track = tracks[slot];
			const nextUrl = track?.url ?? null;
			const prevUrl = prevUrls[slot];
			if (prevUrl && prevUrl !== nextUrl) {
				URL.revokeObjectURL(prevUrl);
			}
			prevUrls[slot] = nextUrl;

			if (track && prevUrl !== nextUrl) {
				const video = videoRefs.current.get(slot);
				if (video) {
					const initialLocal = getInitialTrackTime(track);
					if (
						Number.isFinite(initialLocal) &&
						Math.abs(video.currentTime - initialLocal) > 0.02
					) {
						video.currentTime = initialLocal;
					}
				}
			}

			if (pendingSaveSlotsRef.current.has(slot)) {
				pendingSaveSlotsRef.current.delete(slot);
				if (track) {
					const { url: _unusedUrl, ...recordOnly } = track;
					pendingSaveRecordsRef.current.set(slot, recordOnly);
					const existingTimer = saveTimersRef.current.get(slot);
					if (existingTimer !== undefined) clearTimeout(existingTimer);
					const timer = setTimeout(() => {
						saveTimersRef.current.delete(slot);
						const record = pendingSaveRecordsRef.current.get(slot);
						pendingSaveRecordsRef.current.delete(slot);
						if (record) void saveTrack(record).catch(() => undefined);
					}, 250);
					saveTimersRef.current.set(slot, timer);
				}
			}
		}
	}, [tracks]);

	useEffect(() => {
		settingsRef.current = settings;
	}, [settings]);

	const ensurePlaybackAudioContext = useCallback((): AudioContext | null => {
		if (typeof AudioContext === "undefined") return null;
		if (
			!playbackAudioCtxRef.current ||
			playbackAudioCtxRef.current.state === "closed"
		) {
			try {
				playbackAudioCtxRef.current = new AudioContext();
			} catch {
				return null;
			}
		}
		return playbackAudioCtxRef.current;
	}, []);

	const resumePlaybackAudio = useCallback(() => {
		const ctx = ensurePlaybackAudioContext();
		if (ctx && ctx.state === "suspended") {
			void ctx.resume().catch(() => undefined);
		}
	}, [ensurePlaybackAudioContext]);

	const decodeTrackBlob = useCallback(
		(blob: Blob): Promise<AudioBuffer | null> => {
			const cached = audioBuffersRef.current.get(blob);
			if (cached) return Promise.resolve(cached);
			const inflight = audioBufferPromisesRef.current.get(blob);
			if (inflight) return inflight;
			const ctx = ensurePlaybackAudioContext();
			if (!ctx) return Promise.resolve(null);

			const promise = blob
				.arrayBuffer()
				.then((bytes) => ctx.decodeAudioData(bytes))
				.then((decoded) => {
					audioBuffersRef.current.set(blob, decoded);
					return decoded;
				})
				.catch(() => null);
			audioBufferPromisesRef.current.set(blob, promise);
			return promise;
		},
		[ensurePlaybackAudioContext],
	);

	const ensureTracksDecoded = useCallback(
		async (
			slots: readonly (TrackItem | null)[],
			excludeSlot: SlotIndex | null = null,
		): Promise<Map<SlotIndex, AudioBuffer>> => {
			const result = new Map<SlotIndex, AudioBuffer>();
			await Promise.all(
				SLOT_INDICES.map(async (slot) => {
					const track = slots[slot];
					if (!track || slot === excludeSlot) return;
					const decoded = await decodeTrackBlob(track.blob);
					if (decoded) result.set(slot, decoded);
				}),
			);
			return result;
		},
		[decodeTrackBlob],
	);

	const stopSlotBufferPlayback = useCallback((slot: SlotIndex) => {
		const active = activeBufferPlaybacksRef.current.get(slot);
		if (!active) return;
		activeBufferPlaybacksRef.current.delete(slot);
		disposeBufferPlayback(active);
	}, []);

	const stopBufferPlayback = useCallback(() => {
		for (const slot of [...activeBufferPlaybacksRef.current.keys()]) {
			stopSlotBufferPlayback(slot);
		}
	}, [stopSlotBufferPlayback]);

	const scheduleSlotBufferPlayback = useCallback(
		(options: {
			audioCtx: AudioContext;
			slot: SlotIndex;
			track: TrackItem;
			buffer: AudioBuffer;
			anchorAudioTime: number;
			startMasterSec: number;
			timelineTrack?: {
				trimStartSec?: number;
				trimEndSec: number;
				syncOffsetMs: number;
			};
		}) => {
			const {
				audioCtx,
				slot,
				track,
				buffer,
				anchorAudioTime,
				startMasterSec,
				timelineTrack,
			} = options;
			stopSlotBufferPlayback(slot);

			const window = computeTrackAudioWindow(
				timelineTrack ?? track,
				buffer.duration,
				startMasterSec,
			);
			if (!window) return;

			const source = audioCtx.createBufferSource();
			source.buffer = buffer;
			const targetLevel = track.muted
				? 0
				: Math.min(1, Math.max(0, track.volume));
			const startAt = anchorAudioTime + startMasterSec + window.when;
			const fx = createTrackFxChain(
				audioCtx,
				source,
				audioCtx.destination,
				track.effects,
				window.when <= 0.005 ? targetLevel : 0,
			);
			if (window.when > 0.005) {
				fx.setLevel(targetLevel, 0, startAt);
			}
			fx.setLevel(0, 0.015, startAt + window.duration);
			source.start(startAt, window.offset, window.duration);

			activeBufferPlaybacksRef.current.set(slot, {
				slot,
				track,
				source,
				fx,
			});

			const video = videoRefs.current.get(slot);
			if (video) {
				video.muted = true;
			}
		},
		[stopSlotBufferPlayback],
	);

	// Hydrate persisted recordings & studio settings from IndexedDB.
	useEffect(() => {
		let cancelled = false;
		void loadStudio()
			.then(({ tracks: savedTracks, settings: savedSettings }) => {
				if (cancelled) return;
				const nextSlots: TrackSlots = [null, null, null, null];
				const initialPlayheads: PlayheadTuple = [...ZERO_PLAYHEADS];
				for (const rec of savedTracks) {
					if (
						Number.isInteger(rec.id) &&
						rec.id >= 0 &&
						rec.id <= 3 &&
						rec.blob instanceof Blob
					) {
						const safeDuration =
							Number.isFinite(rec.durationSec) && rec.durationSec > 0
								? Math.max(0.1, rec.durationSec)
								: 0.1;
						const trimStartSec = clampTrimStart(
							rec.trimStartSec ?? 0,
							safeDuration,
						);
						const normalized: TrackItem = {
							...rec,
							durationSec: safeDuration,
							trimStartSec,
							trimEndSec: clampTrimEnd(
								rec.trimEndSec,
								safeDuration,
								trimStartSec,
							),
							volume: clampVolume(rec.volume ?? 1),
							muted: Boolean(rec.muted),
							syncOffsetMs: clampSyncOffsetMs(rec.syncOffsetMs ?? 0),
							mirrored: Boolean(rec.mirrored),
							effects: clampEffects(rec.effects),
							url: URL.createObjectURL(rec.blob),
						};
						nextSlots[rec.id] = normalized;
						initialPlayheads[rec.id] = getInitialTrackTime(normalized);
						void decodeTrackBlob(normalized.blob);
					}
				}
				setTracks(nextSlots);
				setPlayheads(initialPlayheads);
				setSettings((prev) => ({
					...prev,
					...savedSettings,
					bpm:
						typeof savedSettings.bpm === "number"
							? clampBpm(savedSettings.bpm)
							: prev.bpm,
					timeSignature:
						savedSettings.timeSignature &&
						TIME_SIGNATURES.includes(savedSettings.timeSignature)
							? savedSettings.timeSignature
							: prev.timeSignature,
					metronomeSync:
						typeof savedSettings.metronomeSync === "boolean"
							? savedSettings.metronomeSync
							: prev.metronomeSync,
					recordingLatencyMs:
						typeof savedSettings.recordingLatencyMs === "number"
							? clampRecordingLatencyMs(savedSettings.recordingLatencyMs)
							: prev.recordingLatencyMs,
					gridZoom:
						typeof savedSettings.gridZoom === "number"
							? clampGridZoom(savedSettings.gridZoom)
							: prev.gridZoom,
					videoAspectRatio:
						savedSettings.videoAspectRatio &&
						VIDEO_ASPECT_RATIOS.some(
							(item) => item.value === savedSettings.videoAspectRatio,
						)
							? savedSettings.videoAspectRatio
							: prev.videoAspectRatio,
					videoResolution:
						savedSettings.videoResolution &&
						VIDEO_RESOLUTIONS.includes(savedSettings.videoResolution)
							? savedSettings.videoResolution
							: prev.videoResolution,
					trackOutlineMode:
						savedSettings.trackOutlineMode &&
						TRACK_OUTLINE_MODES.some(
							(mode) => mode.value === savedSettings.trackOutlineMode,
						)
							? savedSettings.trackOutlineMode
							: prev.trackOutlineMode,
					trackOutlineColor: normalizeHexColor(
						savedSettings.trackOutlineColor,
						prev.trackOutlineColor,
					),
				}));
				setHydrated(true);
			})
			.catch(() => {
				if (!cancelled) setHydrated(true);
			});

		return () => {
			cancelled = true;
		};
	}, [decodeTrackBlob]);

	// Persist studio settings after initial hydration (debounced for smooth slider drags).
	useEffect(() => {
		if (!hydrated) return;
		const timer = setTimeout(() => {
			void saveSettings(settings).catch(() => undefined);
		}, 150);
		return () => clearTimeout(timer);
	}, [hydrated, settings]);

	// Keep active AudioBufferSourceNodes and fallback <video> elements synced with track mix/FX/timing edits.
	useEffect(() => {
		const clock = playbackClockRef.current;
		for (const slot of SLOT_INDICES) {
			const track = tracks[slot];
			const video = videoRefs.current.get(slot);
			const activeBuffer = activeBufferPlaybacksRef.current.get(slot);
			const slotFx = slotFxMapRef.current.get(slot);

			if (!track) {
				if (activeBuffer) stopSlotBufferPlayback(slot);
				continue;
			}

			if (activeBuffer) {
				if (
					clock?.mode === "all" &&
					clock.audioCtx &&
					(activeBuffer.track.syncOffsetMs !== track.syncOffsetMs ||
						activeBuffer.track.trimEndSec !== track.trimEndSec)
				) {
					const decoded = audioBuffersRef.current.get(track.blob);
					if (decoded) {
						const nowMaster =
							Math.max(0, clock.audioCtx.currentTime - clock.anchorAudioTime) +
							0.01;
						scheduleSlotBufferPlayback({
							audioCtx: clock.audioCtx,
							slot,
							track,
							buffer: decoded,
							anchorAudioTime: clock.anchorAudioTime,
							startMasterSec: nowMaster,
						});
						continue;
					}
				} else if (
					clock?.mode === "solo" &&
					clock.audioCtx &&
					activeBuffer.track.trimEndSec !== track.trimEndSec
				) {
					const decoded = audioBuffersRef.current.get(track.blob);
					if (decoded) {
						const startSec = getTrackStartSec(track);
						const startAt = Math.max(
							clock.audioCtx.currentTime + 0.01,
							clock.anchorAudioTime,
						);
						const nowLocal = startSec + (startAt - clock.anchorAudioTime);
						scheduleSlotBufferPlayback({
							audioCtx: clock.audioCtx,
							slot,
							track,
							buffer: decoded,
							anchorAudioTime: startAt,
							startMasterSec: 0,
							timelineTrack: {
								trimStartSec: nowLocal,
								trimEndSec: track.trimEndSec,
								syncOffsetMs: 0,
							},
						});
						continue;
					}
				}
				activeBuffer.track = track;
				activeBuffer.fx.updateEffects(track.effects);
				activeBuffer.fx.setLevel(track.muted ? 0 : track.volume);
				if (video) {
					video.muted = true;
				}
			} else if (slotFx) {
				slotFx.fx.updateEffects(track.effects);
				slotFx.fx.setLevel(track.muted ? 0 : track.volume);
				if (video) {
					video.volume = 1;
					video.muted = false;
				}
			} else if (video) {
				const isDecoded = audioBuffersRef.current.has(track.blob);
				if (isDecoded) {
					video.muted = true;
				} else {
					video.volume = track.volume;
					video.muted = track.muted;
				}
			}
		}
	}, [tracks, scheduleSlotBufferPlayback, stopSlotBufferPlayback]);

	// Refresh available media devices on mount and when hardware changes.
	const refreshDevices = useCallback(() => {
		void listMediaDevices()
			.then(({ cameras: cams, microphones: mics }) => {
				setCameras(cams);
				setMicrophones(mics);
			})
			.catch(() => undefined);
	}, []);

	useEffect(() => {
		refreshDevices();
		const mediaDevices = navigator.mediaDevices;
		if (!mediaDevices?.addEventListener) return;
		mediaDevices.addEventListener("devicechange", refreshDevices);
		return () =>
			mediaDevices.removeEventListener("devicechange", refreshDevices);
	}, [refreshDevices]);

	// Global cleanup on unmount.
	useEffect(() => {
		const sessionRef = captureSessionRef;
		const slotFxMap = slotFxMapRef.current;
		const activeBuffers = activeBufferPlaybacksRef.current;
		const saveTimers = saveTimersRef.current;
		const pendingRecords = pendingSaveRecordsRef.current;
		return () => {
			sessionRef.current++;
			exportAbortRef.current?.abort();
			calibrationAbortRef.current?.abort();
			if (beatFlashTimerRef.current !== null) {
				clearTimeout(beatFlashTimerRef.current);
			}
			for (const timer of saveTimers.values()) {
				clearTimeout(timer);
			}
			saveTimers.clear();
			for (const record of pendingRecords.values()) {
				void saveTrack(record).catch(() => undefined);
			}
			pendingRecords.clear();
			stopRecorderQuietly(recorderRef.current);
			recorderRef.current = null;
			stopMediaStream(liveStreamRef.current);
			metronomeRef.current?.dispose();
			for (const activeBuf of activeBuffers.values()) {
				disposeBufferPlayback(activeBuf);
			}
			activeBuffers.clear();
			for (const slotFx of slotFxMap.values()) {
				slotFx.fx.dispose();
			}
			slotFxMap.clear();
			if (playbackAudioCtxRef.current) {
				void playbackAudioCtxRef.current.close().catch(() => undefined);
				playbackAudioCtxRef.current = null;
			}
			revokeTrackUrls(tracksRef.current);
		};
	}, []);

	const getMetronome = useCallback(() => {
		if (!metronomeRef.current) {
			metronomeRef.current = new MetronomeEngine();
		}
		return metronomeRef.current;
	}, []);

	const flashBeatLed = useCallback((event: BeatEvent) => {
		setActiveBeat({
			beatInBar: event.beatInBar,
			isCountIn: event.isCountIn,
		});
		if (beatFlashTimerRef.current !== null) {
			clearTimeout(beatFlashTimerRef.current);
		}
		beatFlashTimerRef.current = setTimeout(() => {
			setActiveBeat(null);
		}, 140);
	}, []);

	const recordedTracks = useMemo(
		() => tracks.filter((track): track is TrackItem => track !== null),
		[tracks],
	);
	const masterDuration = useMemo(() => getMasterDuration(tracks), [tracks]);

	useEffect(() => {
		if (masterTimeRef.current > masterDuration) {
			masterTimeRef.current = masterDuration;
			setMasterTime(masterDuration);
		}
	}, [masterDuration]);

	const bindFallbackVideoAudio = useCallback(
		(slot: SlotIndex, track: TrackItem, video: HTMLVideoElement) => {
			syncMediaElementFx({
				slot,
				element: video,
				audioCtx: ensurePlaybackAudioContext(),
				sources: videoSourceMapRef.current,
				slotFx: slotFxMapRef.current,
				effects: track.effects,
				volume: track.volume,
				muted: track.muted,
			});
		},
		[ensurePlaybackAudioContext],
	);

	const scheduleTracksAudio = useCallback(
		(options: {
			audioCtx: AudioContext | null;
			anchorAudioTime: number;
			startMasterSec: number;
			excludeSlot?: SlotIndex | null;
			decodedMap?: ReadonlyMap<SlotIndex, AudioBuffer>;
			bindFallback?: boolean;
		}) => {
			const {
				audioCtx,
				anchorAudioTime,
				startMasterSec,
				excludeSlot = null,
				decodedMap,
				bindFallback = false,
			} = options;
			for (const slot of SLOT_INDICES) {
				if (slot === excludeSlot) continue;
				const track = tracksRef.current[slot];
				if (!track) continue;
				const buf = audioCtx
					? (decodedMap?.get(slot) ?? audioBuffersRef.current.get(track.blob))
					: undefined;
				if (audioCtx && buf) {
					scheduleSlotBufferPlayback({
						audioCtx,
						slot,
						track,
						buffer: buf,
						anchorAudioTime,
						startMasterSec,
					});
				} else if (bindFallback) {
					const video = videoRefs.current.get(slot);
					if (video) bindFallbackVideoAudio(slot, track, video);
				}
			}
		},
		[bindFallbackVideoAudio, scheduleSlotBufferPlayback],
	);

	// Sync a single or all recorded <video> elements to a target master timeline position.
	const syncVideosToMaster = useCallback(
		(
			targetMasterSec: number,
			shouldPlay: boolean,
			excludeSlot: SlotIndex | null = null,
			updatePlayheads = true,
			mutedVisuals = false,
			forceSeek = false,
		) => {
			const nowMs = performance.now();
			const nextPlayheads: PlayheadTuple | null = updatePlayheads
				? [...ZERO_PLAYHEADS]
				: null;
			for (const slot of SLOT_INDICES) {
				const track = tracksRef.current[slot];
				const video = videoRefs.current.get(slot);
				if (!track || !video || slot === excludeSlot) continue;

				const trimStartSec = getTrackStartSec(track);
				const localTime = getTrackVideoTime(
					targetMasterSec,
					track.syncOffsetMs,
					trimStartSec,
				);
				const usesBufferAudio =
					mutedVisuals && activeBufferPlaybacksRef.current.has(slot);

				if (usesBufferAudio) {
					video.muted = true;
				}

				if (localTime < trimStartSec) {
					if (!video.paused) video.pause();
					if (video.playbackRate !== 1) video.playbackRate = 1;
					seekVideoSafely(video, trimStartSec, 0.02, forceSeek);
					if (nextPlayheads) nextPlayheads[slot] = trimStartSec;
				} else if (localTime >= track.trimEndSec) {
					if (!video.paused) video.pause();
					if (video.playbackRate !== 1) video.playbackRate = 1;
					seekVideoSafely(video, track.trimEndSec, 0.05, forceSeek);
					if (nextPlayheads) nextPlayheads[slot] = track.trimEndSec;
				} else {
					if (shouldPlay) {
						if (forceSeek) {
							if (video.playbackRate !== 1) video.playbackRate = 1;
							const didSeek = seekVideoSafely(video, localTime, 0.02, true);
							if (video.paused) {
								void Promise.resolve(video.play()).catch(() => undefined);
							}
							if (didSeek) lastVideoSeekMsRef.current.set(slot, nowMs);
						} else {
							const nextSeekMs = syncVideoPlayback(video, localTime, {
								allowRateAdjust: usesBufferAudio,
								lastSeekAtMs:
									lastVideoSeekMsRef.current.get(slot) ??
									Number.NEGATIVE_INFINITY,
								nowMs,
							});
							lastVideoSeekMsRef.current.set(slot, nextSeekMs);
						}
					} else {
						if (!video.paused) video.pause();
						if (video.playbackRate !== 1) video.playbackRate = 1;
						seekVideoSafely(video, localTime, 0.03, forceSeek);
					}
					if (nextPlayheads) nextPlayheads[slot] = localTime;
				}
			}
			if (nextPlayheads) setPlayheads(nextPlayheads);
		},
		[],
	);

	const pauseAllVideos = useCallback(() => {
		lastVideoSeekMsRef.current.clear();
		for (const video of videoRefs.current.values()) {
			if (!video.paused) video.pause();
			if (video.playbackRate !== 1) video.playbackRate = 1;
		}
	}, []);

	const stopAllTransport = useCallback(() => {
		setIsPlayingAll(false);
		setSoloSlot(null);
		setIsPreparingPlayback(false);
		setPracticeClickActive(false);
		playbackClockRef.current = null;
		metronomeRef.current?.stop();
		stopBufferPlayback();
		pauseAllVideos();
	}, [pauseAllVideos, stopBufferPlayback]);

	const startPlaybackMetronome = useCallback(
		(
			audioCtx: AudioContext | null,
			anchorAudioTime: number,
			startTimelineSec: number,
		) => {
			getMetronome().start({
				bpm: settingsRef.current.bpm,
				timeSignature: settingsRef.current.timeSignature,
				audible: true,
				audioCtx: audioCtx ?? undefined,
				countInBars: 0,
				...(settingsRef.current.metronomeSync && audioCtx
					? { anchorAudioTime, startTimelineSec }
					: {}),
				onBeat: flashBeatLed,
			});
		},
		[flashBeatLed, getMetronome],
	);

	// Master Play All animation & sample-accurate AudioBuffer loop.
	useEffect(() => {
		void playAllNonce;
		if (!isPlayingAll) return;

		const totalDuration = getMasterDuration(tracksRef.current);
		if (totalDuration <= 0) {
			setIsPlayingAll(false);
			return;
		}

		let startCursor = masterTimeRef.current;
		if (startCursor >= totalDuration - 0.02) {
			startCursor = 0;
			masterTimeRef.current = 0;
			setMasterTime(0);
		}

		const targets: PlaybackVideoTarget[] = [];
		let hasUndecodedTracks = false;
		for (const slot of SLOT_INDICES) {
			const track = tracksRef.current[slot];
			if (!track) continue;
			if (!audioBuffersRef.current.has(track.blob)) {
				hasUndecodedTracks = true;
			}
			const video = videoRefs.current.get(slot);
			if (!video) continue;
			const trimStartSec = getTrackStartSec(track);
			const localTime = getTrackVideoTime(
				startCursor,
				track.syncOffsetMs,
				trimStartSec,
			);
			if (localTime < track.trimEndSec) {
				targets.push({
					video,
					targetTimeSec: Math.max(trimStartSec, localTime),
				});
			}
		}

		const audioCtx = ensurePlaybackAudioContext();
		if (hasUndecodedTracks || needsPlaybackPreparation(audioCtx, targets)) {
			setIsPreparingPlayback(true);
		}

		const abortController = new AbortController();
		let cancelled = false;
		let rafId = 0;
		let lastUiMs = 0;

		void (async () => {
			const emptyDecoded = new Map<SlotIndex, AudioBuffer>();
			const decodedMap = new Map<SlotIndex, AudioBuffer>();
			try {
				const [decoded] = await Promise.all([
					raceWithTimeout(
						ensureTracksDecoded(tracksRef.current),
						PLAYBACK_READY_TIMEOUT_MS,
						emptyDecoded,
						abortController.signal,
					),
					waitForPlaybackReady({
						audioCtx,
						targets,
						timeoutMs: PLAYBACK_READY_TIMEOUT_MS,
						signal: abortController.signal,
					}),
				]);
				for (const slot of SLOT_INDICES) {
					const track = tracksRef.current[slot];
					if (!track) continue;
					const buf =
						decoded.get(slot) ?? audioBuffersRef.current.get(track.blob);
					if (buf) decodedMap.set(slot, buf);
				}
			} catch (err) {
				if (
					cancelled ||
					(err instanceof DOMException && err.name === "AbortError")
				) {
					return;
				}
			}
			if (cancelled) return;
			setIsPreparingPlayback(false);

			const useAudioClock = Boolean(audioCtx && decodedMap.size > 0);
			let anchorAudioTime = 0;
			if (audioCtx && useAudioClock) {
				const startAudioTime = audioCtx.currentTime + 0.04;
				anchorAudioTime = startAudioTime - startCursor;
				scheduleTracksAudio({
					audioCtx,
					anchorAudioTime,
					startMasterSec: startCursor,
					decodedMap,
					bindFallback: true,
				});
			} else {
				playAnchorMsRef.current = performance.now() - startCursor * 1000;
				scheduleTracksAudio({
					audioCtx: null,
					anchorAudioTime: 0,
					startMasterSec: startCursor,
					bindFallback: true,
				});
			}

			playbackClockRef.current = {
				mode: "all",
				audioCtx: useAudioClock ? audioCtx : null,
				anchorAudioTime,
			};

			if (settingsRef.current.metronomeDuringPlayback) {
				startPlaybackMetronome(
					useAudioClock ? audioCtx : null,
					anchorAudioTime,
					startCursor,
				);
			}

			syncVideosToMaster(startCursor, true, null, true, useAudioClock);

			const tick = (nowMs: number) => {
				if (cancelled) return;
				const currentDuration = getMasterDuration(tracksRef.current);
				if (currentDuration <= 0) {
					stopBufferPlayback();
					pauseAllVideos();
					playbackClockRef.current = null;
					metronomeRef.current?.stop();
					setIsPlayingAll(false);
					return;
				}

				const currentAnchor =
					playbackClockRef.current?.anchorAudioTime ?? anchorAudioTime;
				const elapsed =
					useAudioClock && audioCtx
						? Math.max(0, audioCtx.currentTime - currentAnchor)
						: (nowMs - playAnchorMsRef.current) / 1000;

				if (elapsed >= currentDuration) {
					if (settingsRef.current.loopPlayback) {
						if (useAudioClock && audioCtx) {
							const nextAnchor = Math.max(
								audioCtx.currentTime + 0.02,
								currentAnchor + currentDuration,
							);
							playbackClockRef.current = {
								mode: "all",
								audioCtx,
								anchorAudioTime: nextAnchor,
							};
							scheduleTracksAudio({
								audioCtx,
								anchorAudioTime: nextAnchor,
								startMasterSec: 0,
								decodedMap,
							});
							if (settingsRef.current.metronomeSync) {
								metronomeRef.current?.reanchor(nextAnchor, 0);
							}
						} else {
							playAnchorMsRef.current = nowMs;
						}
						masterTimeRef.current = 0;
						setMasterTime(0);
						lastVideoSeekMsRef.current.clear();
						syncVideosToMaster(0, true, null, true, useAudioClock, true);
					} else {
						masterTimeRef.current = currentDuration;
						setMasterTime(currentDuration);
						stopBufferPlayback();
						syncVideosToMaster(
							currentDuration,
							false,
							null,
							true,
							useAudioClock,
						);
						playbackClockRef.current = null;
						metronomeRef.current?.stop();
						setIsPlayingAll(false);
						return;
					}
				} else {
					masterTimeRef.current = elapsed;
					const updateUi = nowMs - lastUiMs > 30;
					if (updateUi) {
						lastUiMs = nowMs;
						setMasterTime(elapsed);
					}
					syncVideosToMaster(elapsed, true, null, updateUi, useAudioClock);
				}

				rafId = requestAnimationFrame(tick);
			};

			rafId = requestAnimationFrame(tick);
		})();

		return () => {
			cancelled = true;
			abortController.abort();
			cancelAnimationFrame(rafId);
			setIsPreparingPlayback(false);
			playbackClockRef.current = null;
			stopBufferPlayback();
			pauseAllVideos();
			metronomeRef.current?.stop();
		};
	}, [
		ensurePlaybackAudioContext,
		ensureTracksDecoded,
		isPlayingAll,
		pauseAllVideos,
		playAllNonce,
		scheduleTracksAudio,
		startPlaybackMetronome,
		stopBufferPlayback,
		syncVideosToMaster,
	]);

	// Individual Solo Playback loop enforcing start/end trim & loop setting.
	useEffect(() => {
		if (soloSlot === null) return;

		const video = videoRefs.current.get(soloSlot);
		const track = tracksRef.current[soloSlot];
		if (!video || !track) {
			setSoloSlot(null);
			return;
		}

		const trimStartSec = getTrackStartSec(track);
		let startLocal = video.currentTime;
		if (startLocal < trimStartSec || startLocal >= track.trimEndSec - 0.02) {
			startLocal = trimStartSec;
		}
		const soloTimelineStart = Math.max(0, startLocal - trimStartSec);

		const audioCtx = ensurePlaybackAudioContext();
		const targets: PlaybackVideoTarget[] = [
			{ video, targetTimeSec: startLocal },
		];
		if (
			!audioBuffersRef.current.has(track.blob) ||
			needsPlaybackPreparation(audioCtx, targets)
		) {
			setIsPreparingPlayback(true);
		}

		const abortController = new AbortController();
		let cancelled = false;
		let rafId = 0;
		let lastUiMs = 0;

		void (async () => {
			let decoded: AudioBuffer | null = null;
			try {
				const [decodedResult] = await Promise.all([
					raceWithTimeout(
						decodeTrackBlob(track.blob),
						PLAYBACK_READY_TIMEOUT_MS,
						null,
						abortController.signal,
					),
					waitForPlaybackReady({
						audioCtx,
						targets,
						timeoutMs: PLAYBACK_READY_TIMEOUT_MS,
						signal: abortController.signal,
					}),
				]);
				decoded =
					decodedResult ?? audioBuffersRef.current.get(track.blob) ?? null;
			} catch (err) {
				if (
					cancelled ||
					(err instanceof DOMException && err.name === "AbortError")
				) {
					return;
				}
			}
			if (cancelled) return;
			setIsPreparingPlayback(false);

			const useAudioClock = Boolean(audioCtx && decoded);
			let soloAnchorAudioTime = 0;

			if (audioCtx && decoded) {
				const startAudioTime = audioCtx.currentTime + 0.04;
				soloAnchorAudioTime = startAudioTime - soloTimelineStart;
				video.muted = true;
				scheduleSlotBufferPlayback({
					audioCtx,
					slot: soloSlot,
					track,
					buffer: decoded,
					anchorAudioTime: startAudioTime,
					startMasterSec: 0,
					timelineTrack: {
						trimStartSec: startLocal,
						trimEndSec: track.trimEndSec,
						syncOffsetMs: 0,
					},
				});
			} else {
				bindFallbackVideoAudio(soloSlot, track, video);
			}

			playbackClockRef.current = {
				mode: "solo",
				audioCtx: useAudioClock ? audioCtx : null,
				anchorAudioTime: soloAnchorAudioTime,
			};

			if (settingsRef.current.metronomeDuringPlayback) {
				startPlaybackMetronome(
					useAudioClock ? audioCtx : null,
					soloAnchorAudioTime,
					soloTimelineStart,
				);
			}

			video.playbackRate = 1;
			void video.play().catch(() => undefined);

			const tick = (nowMs: number) => {
				if (cancelled) return;
				const latestTrack = tracksRef.current[soloSlot];
				if (!latestTrack) {
					stopSlotBufferPlayback(soloSlot);
					playbackClockRef.current = null;
					setSoloSlot(null);
					return;
				}

				const latestStart = getTrackStartSec(latestTrack);
				const current =
					useAudioClock && audioCtx
						? latestStart +
							Math.max(0, audioCtx.currentTime - soloAnchorAudioTime)
						: video.currentTime;

				if (
					(useAudioClock || !video.seeking) &&
					current >= latestTrack.trimEndSec
				) {
					if (settingsRef.current.loopPlayback) {
						if (useAudioClock && audioCtx && decoded) {
							const nextAnchor = Math.max(
								audioCtx.currentTime + 0.02,
								soloAnchorAudioTime + (latestTrack.trimEndSec - latestStart),
							);
							soloAnchorAudioTime = nextAnchor;
							playbackClockRef.current = {
								mode: "solo",
								audioCtx,
								anchorAudioTime: nextAnchor,
							};
							scheduleSlotBufferPlayback({
								audioCtx,
								slot: soloSlot,
								track: latestTrack,
								buffer: decoded,
								anchorAudioTime: nextAnchor,
								startMasterSec: 0,
								timelineTrack: {
									trimStartSec: latestStart,
									trimEndSec: latestTrack.trimEndSec,
									syncOffsetMs: 0,
								},
							});
							if (settingsRef.current.metronomeSync) {
								metronomeRef.current?.reanchor(nextAnchor, 0);
							}
						}
						lastVideoSeekMsRef.current.delete(soloSlot);
						seekVideoSafely(video, latestStart, 0.02, true);
						video.playbackRate = 1;
						void video.play().catch(() => undefined);
						setPlayheads((prev) => {
							const next: PlayheadTuple = [...prev];
							next[soloSlot] = latestStart;
							return next;
						});
					} else {
						stopSlotBufferPlayback(soloSlot);
						video.pause();
						video.playbackRate = 1;
						video.currentTime = latestTrack.trimEndSec;
						setPlayheads((prev) => {
							const next: PlayheadTuple = [...prev];
							next[soloSlot] = latestTrack.trimEndSec;
							return next;
						});
						playbackClockRef.current = null;
						metronomeRef.current?.stop();
						setSoloSlot(null);
						return;
					}
				} else {
					if (useAudioClock && !video.paused) {
						const nextSeekMs = syncVideoPlayback(video, current, {
							allowRateAdjust: true,
							lastSeekAtMs:
								lastVideoSeekMsRef.current.get(soloSlot) ??
								Number.NEGATIVE_INFINITY,
							nowMs,
						});
						lastVideoSeekMsRef.current.set(soloSlot, nextSeekMs);
					}
					if (nowMs - lastUiMs > 30) {
						lastUiMs = nowMs;
						setPlayheads((prev) => {
							const next: PlayheadTuple = [...prev];
							next[soloSlot] = current;
							return next;
						});
					}
				}

				rafId = requestAnimationFrame(tick);
			};

			rafId = requestAnimationFrame(tick);
		})();

		return () => {
			cancelled = true;
			abortController.abort();
			cancelAnimationFrame(rafId);
			setIsPreparingPlayback(false);
			playbackClockRef.current = null;
			stopSlotBufferPlayback(soloSlot);
			video.pause();
			video.playbackRate = 1;
			metronomeRef.current?.stop();
		};
	}, [
		bindFallbackVideoAudio,
		decodeTrackBlob,
		ensurePlaybackAudioContext,
		scheduleSlotBufferPlayback,
		soloSlot,
		startPlaybackMetronome,
		stopSlotBufferPlayback,
	]);

	// Keep live metronome engine updated when BPM, time signature, or click audibility change.
	useEffect(() => {
		const isRecordingOrCountIn = capture.phase !== "idle";
		const isPlayback = isPlayingAll || soloSlot !== null;
		const audible = isRecordingOrCountIn
			? settings.metronomeEnabled
			: isPlayback
				? settings.metronomeDuringPlayback
				: true;

		metronomeRef.current?.update({
			bpm: settings.bpm,
			timeSignature: settings.timeSignature,
			audible,
		});
	}, [
		settings.bpm,
		settings.timeSignature,
		settings.metronomeEnabled,
		settings.metronomeDuringPlayback,
		capture.phase,
		isPlayingAll,
		soloSlot,
	]);

	// Start, stop, or re-sync playback click when toggling Play Click or Metronome Sync mid-playback.
	useEffect(() => {
		if (capture.phase !== "idle" || practiceClickActive) return;
		const clock = playbackClockRef.current;
		if (!clock) return;

		if (settings.metronomeDuringPlayback) {
			const timelinePos = clock.audioCtx
				? Math.max(0, clock.audioCtx.currentTime - clock.anchorAudioTime)
				: masterTimeRef.current;
			startPlaybackMetronome(
				clock.audioCtx,
				clock.anchorAudioTime,
				timelinePos,
			);
		} else {
			metronomeRef.current?.stop();
		}
	}, [
		capture.phase,
		practiceClickActive,
		settings.metronomeDuringPlayback,
		settings.metronomeSync,
		startPlaybackMetronome,
	]);

	const handleUpdateSettings = useCallback((patch: Partial<StudioSettings>) => {
		setSettings((prev) => ({ ...prev, ...patch }));
	}, []);

	const handleTapTempo = useCallback(() => {
		if (
			isBusyRecording ||
			isCalibrating ||
			(settingsRef.current.metronomeSync && tracksRef.current.some(Boolean))
		) {
			return;
		}
		const now = performance.now();
		const recent = tapTimestampsRef.current.slice(-7);
		recent.push(now);
		tapTimestampsRef.current = recent;

		const bpm = calculateTapTempoBpm(recent);
		if (bpm !== null) {
			setSettings((prev) => ({ ...prev, bpm }));
		}
	}, [isBusyRecording, isCalibrating]);

	const handleTogglePracticeClick = useCallback(() => {
		if (isStudioBusy) return;
		if (practiceClickActive) {
			setPracticeClickActive(false);
			metronomeRef.current?.stop();
			return;
		}
		stopAllTransport();
		setPracticeClickActive(true);
		getMetronome().start({
			bpm: settingsRef.current.bpm,
			timeSignature: settingsRef.current.timeSignature,
			audible: true,
			audioCtx: ensurePlaybackAudioContext() ?? undefined,
			countInBars: 0,
			onBeat: flashBeatLed,
		});
	}, [
		ensurePlaybackAudioContext,
		flashBeatLed,
		getMetronome,
		isStudioBusy,
		practiceClickActive,
		stopAllTransport,
	]);

	const setRecordedVideoRef = useCallback(
		(slot: SlotIndex, element: HTMLVideoElement | null) => {
			if (element) {
				videoRefs.current.set(slot, element);
				element.muted = true;
				const track = tracksRef.current[slot];
				if (track && element.getAttribute("src") === track.url) {
					const initialLocal = getInitialTrackTime(track);
					if (
						Number.isFinite(initialLocal) &&
						Math.abs(element.currentTime - initialLocal) > 0.02
					) {
						element.currentTime = initialLocal;
					}
				}
			} else {
				videoRefs.current.delete(slot);
				syncMediaElementFx({
					slot,
					element: null,
					audioCtx: null,
					sources: videoSourceMapRef.current,
					slotFx: slotFxMapRef.current,
					effects: DEFAULT_EFFECTS,
					volume: 1,
					muted: false,
				});
			}
		},
		[],
	);

	const setLivePreviewRef = useCallback((element: HTMLVideoElement | null) => {
		liveVideoElRef.current = element;
		if (element && liveStreamRef.current) {
			if (element.srcObject !== liveStreamRef.current) {
				element.srcObject = liveStreamRef.current;
			}
			void element.play().catch(() => undefined);
		}
	}, []);

	const abortCapture = useCallback(() => {
		captureSessionRef.current++;
		metronomeRef.current?.stop();
		stopBufferPlayback();
		stopRecorderQuietly(recorderRef.current);
		recorderRef.current = null;
		stopMediaStream(liveStreamRef.current);
		liveStreamRef.current = null;
		if (liveVideoElRef.current) {
			liveVideoElRef.current.srcObject = null;
		}
		pauseAllVideos();
		setCapture(IDLE_CAPTURE);
	}, [pauseAllVideos, stopBufferPlayback]);

	const failCapture = useCallback(
		(sessionId: number, error: unknown) => {
			if (captureSessionRef.current !== sessionId) return;
			abortCapture();
			setErrorMessage(toFriendlyMediaError(error));
		},
		[abortCapture],
	);

	const handleStartRecord = useCallback(
		(slot: SlotIndex) => {
			if (isStudioBusy) return;
			setErrorMessage(null);
			stopAllTransport();
			resumePlaybackAudio();

			const sessionId = ++captureSessionRef.current;
			const syncLocked = settingsRef.current.metronomeSync;
			setCapture({
				slot,
				phase: "preparing",
				countInRemaining: 0,
				elapsedSec: 0,
			});

			void (async () => {
				try {
					if (!navigator.mediaDevices?.getUserMedia) {
						throw new Error(
							"Media recording is not supported in this browser.",
						);
					}

					const audioCtx = ensurePlaybackAudioContext();
					if (audioCtx && audioCtx.state === "suspended") {
						await audioCtx.resume().catch(() => undefined);
					}

					const stream = await navigator.mediaDevices.getUserMedia(
						buildMediaConstraints({
							videoDeviceId: settingsRef.current.videoDeviceId,
							audioDeviceId: settingsRef.current.audioDeviceId,
							rawVocalMode: settingsRef.current.rawVocalMode,
							videoAspectRatio: settingsRef.current.videoAspectRatio,
							videoResolution: settingsRef.current.videoResolution,
						}),
					);

					if (captureSessionRef.current !== sessionId) {
						stopMediaStream(stream);
						return;
					}

					liveStreamRef.current = stream;
					if (liveVideoElRef.current) {
						liveVideoElRef.current.srcObject = stream;
						void liveVideoElRef.current.play().catch(() => undefined);
					}
					refreshDevices();

					const overdubBuffers = settingsRef.current.overdubEnabled
						? await ensureTracksDecoded(tracksRef.current, slot)
						: new Map<SlotIndex, AudioBuffer>();

					if (captureSessionRef.current !== sessionId) {
						stopMediaStream(stream);
						return;
					}

					if (settingsRef.current.overdubEnabled) {
						syncVideosToMaster(0, false, slot, false, overdubBuffers.size > 0);
					}

					const mimeChoice = pickRecorderMimeType();
					const recorder = mimeChoice.mimeType
						? new MediaRecorder(stream, { mimeType: mimeChoice.mimeType })
						: new MediaRecorder(stream);
					const chunks: BlobPart[] = [];
					let recordStartMs = 0;
					let recorderStartMs = 0;
					let downbeatAudioTime = 0;
					let recStartAudioTime: number | null = null;
					let recorderStarted = false;
					let overdubBufferMode = false;
					let overdubRaf = 0;

					recorder.onstart = () => {
						recorderStartMs = performance.now();
						recStartAudioTime = audioCtx ? audioCtx.currentTime : null;
					};

					recorder.ondataavailable = (event) => {
						if (event.data.size > 0) chunks.push(event.data);
					};

					recorder.onerror = () => {
						cancelAnimationFrame(overdubRaf);
						failCapture(
							sessionId,
							new Error("Recording failed unexpectedly. Please try again."),
						);
					};

					recorder.onstop = () => {
						cancelAnimationFrame(overdubRaf);
						metronomeRef.current?.stop();
						stopBufferPlayback();
						pauseAllVideos();
						syncVideosToMaster(0, false);
						stopMediaStream(liveStreamRef.current);
						liveStreamRef.current = null;
						if (liveVideoElRef.current) {
							liveVideoElRef.current.srcObject = null;
						}
						recorderRef.current = null;

						if (captureSessionRef.current !== sessionId) return;

						const measuredSec =
							recStartAudioTime !== null && audioCtx
								? Math.max(0.2, audioCtx.currentTime - recStartAudioTime)
								: recorderStartMs > 0
									? Math.max(0.2, (performance.now() - recorderStartMs) / 1000)
									: recordStartMs > 0
										? Math.max(0.2, (performance.now() - recordStartMs) / 1000)
										: 0.2;
						const blobType =
							recorder.mimeType || mimeChoice.mimeType || "video/webm";
						const blob = new Blob(chunks, { type: blobType });
						if (blob.size === 0) {
							setCapture(IDLE_CAPTURE);
							setErrorMessage(
								"Recording captured no media data. Please try again.",
							);
							return;
						}

						void Promise.all([
							resolveBlobDuration(blob, measuredSec),
							decodeTrackBlob(blob),
						]).then(([resolvedDuration, decodedAudio]) => {
							if (captureSessionRef.current !== sessionId) return;
							const durationSec =
								decodedAudio &&
								Number.isFinite(decodedAudio.duration) &&
								decodedAudio.duration > 0.1
									? decodedAudio.duration
									: resolvedDuration;

							let trimStartSec = 0;
							let syncOffsetMs = 0;
							if (syncLocked) {
								let lateStartMs = 0;
								if (recStartAudioTime !== null && downbeatAudioTime > 0) {
									if (downbeatAudioTime >= recStartAudioTime) {
										trimStartSec = clampTrimStart(
											downbeatAudioTime - recStartAudioTime,
											durationSec,
										);
									} else {
										lateStartMs = Math.round(
											(recStartAudioTime - downbeatAudioTime) * 1000,
										);
									}
								}
								const effectiveLatencyMs =
									settingsRef.current.recordingLatencyMs > 0
										? settingsRef.current.recordingLatencyMs
										: getReportedAudioLatencyMs(audioCtx);
								syncOffsetMs = clampSyncOffsetMs(
									lateStartMs - effectiveLatencyMs,
								);
							}

							const record: TrackRecord = {
								id: slot,
								blob,
								mimeType: blobType,
								durationSec,
								trimStartSec,
								trimEndSec: clampTrimEnd(
									durationSec,
									durationSec,
									trimStartSec,
								),
								volume: 1,
								muted: false,
								syncOffsetMs,
								mirrored: settingsRef.current.mirrorPreview,
								effects: { ...DEFAULT_EFFECTS },
							};

							const nextItem: TrackItem = {
								...record,
								url: URL.createObjectURL(blob),
							};

							cancelPendingSave(slot);
							setTracks((prev) => {
								const next: TrackSlots = [...prev];
								next[slot] = nextItem;
								return next;
							});

							masterTimeRef.current = 0;
							setMasterTime(0);
							setPlayheads((prev) => {
								const next: PlayheadTuple = [...prev];
								for (const idx of SLOT_INDICES) {
									const item = idx === slot ? nextItem : tracksRef.current[idx];
									next[idx] = item ? getInitialTrackTime(item) : 0;
								}
								return next;
							});
							setCapture(IDLE_CAPTURE);

							void saveTrack(record).catch(() => {
								setErrorMessage(
									"Recorded video could not be saved to browser storage (quota may be full).",
								);
							});
						});
					};

					const beginRecorder = () => {
						if (recorderStarted) return;
						recorderStarted = true;
						if (stream.getTracks().every((t) => t.readyState === "ended")) {
							throw new Error(
								"Camera or microphone disconnected before recording started.",
							);
						}
						recorder.start(250);
					};

					const scheduleOverdub = (anchorAudioTime: number) => {
						if (!settingsRef.current.overdubEnabled) return;
						overdubBufferMode = Boolean(audioCtx && overdubBuffers.size > 0);
						scheduleTracksAudio({
							audioCtx: overdubBufferMode ? audioCtx : null,
							anchorAudioTime,
							startMasterSec: 0,
							excludeSlot: slot,
							decodedMap: overdubBuffers,
							bindFallback: true,
						});
					};

					recorderRef.current = recorder;

					setCapture({
						slot,
						phase: "count-in",
						countInRemaining: getBeatsPerBar(settingsRef.current.timeSignature),
						elapsedSec: 0,
					});

					getMetronome().start({
						bpm: settingsRef.current.bpm,
						timeSignature: settingsRef.current.timeSignature,
						audible: settingsRef.current.metronomeEnabled,
						audioCtx: audioCtx ?? undefined,
						countInBars: 1,
						...(syncLocked
							? {
									preRollLeadSec: 0.5,
									onPreRoll: (downbeatAt) => {
										if (captureSessionRef.current !== sessionId) return;
										downbeatAudioTime = downbeatAt;
										try {
											beginRecorder();
											scheduleOverdub(downbeatAt);
										} catch (err) {
											failCapture(sessionId, err);
										}
									},
								}
							: {}),
						onBeat: (event) => {
							if (captureSessionRef.current !== sessionId) return;
							flashBeatLed(event);
							if (event.isCountIn) {
								setCapture((prev) =>
									prev.phase === "count-in"
										? { ...prev, countInRemaining: event.countInRemaining }
										: prev,
								);
							}
						},
						onCountInComplete: (downbeatAt) => {
							if (captureSessionRef.current !== sessionId) return;
							downbeatAudioTime = downbeatAt;
							try {
								if (!recorderStarted) {
									beginRecorder();
									scheduleOverdub(
										syncLocked && audioCtx
											? downbeatAt
											: (audioCtx?.currentTime ?? 0),
									);
								}
							} catch (err) {
								failCapture(sessionId, err);
								return;
							}
							recordStartMs = performance.now();
							setCapture({
								slot,
								phase: "recording",
								countInRemaining: 0,
								elapsedSec: 0,
							});

							const shouldOverdub = settingsRef.current.overdubEnabled;
							if (shouldOverdub) {
								syncVideosToMaster(0, true, slot, true, overdubBufferMode);
							}

							let lastUiMs = 0;
							const tickRecording = (nowMs: number) => {
								if (
									captureSessionRef.current !== sessionId ||
									recorder.state !== "recording"
								) {
									return;
								}
								const elapsed =
									syncLocked && audioCtx
										? Math.max(0, audioCtx.currentTime - downbeatAudioTime)
										: (nowMs - recordStartMs) / 1000;
								const updateUi = nowMs - lastUiMs > 40;
								if (updateUi) {
									lastUiMs = nowMs;
									setCapture((prev) =>
										prev.phase === "recording"
											? { ...prev, elapsedSec: elapsed }
											: prev,
									);
								}
								if (shouldOverdub) {
									syncVideosToMaster(
										elapsed,
										true,
										slot,
										updateUi,
										overdubBufferMode,
									);
								}
								overdubRaf = requestAnimationFrame(tickRecording);
							};

							overdubRaf = requestAnimationFrame(tickRecording);
						},
					});
				} catch (err) {
					failCapture(sessionId, err);
				}
			})();
		},
		[
			cancelPendingSave,
			decodeTrackBlob,
			ensurePlaybackAudioContext,
			ensureTracksDecoded,
			failCapture,
			flashBeatLed,
			getMetronome,
			isStudioBusy,
			pauseAllVideos,
			refreshDevices,
			resumePlaybackAudio,
			scheduleTracksAudio,
			stopAllTransport,
			stopBufferPlayback,
			syncVideosToMaster,
		],
	);

	const handleStopRecord = useCallback(() => {
		const recorder = recorderRef.current;
		if (recorder && recorder.state === "recording") {
			recorder.stop();
		}
	}, []);

	const handleToggleSolo = useCallback(
		(slot: SlotIndex) => {
			if (isStudioBusy) return;
			if (!tracksRef.current[slot]) return;
			resumePlaybackAudio();
			setPracticeClickActive(false);
			setIsPlayingAll(false);
			setSoloSlot((prev) => (prev === slot ? null : slot));
		},
		[isStudioBusy, resumePlaybackAudio],
	);

	const handleTogglePlayAll = useCallback(() => {
		if (isStudioBusy) return;
		if (recordedTracks.length === 0) return;
		resumePlaybackAudio();
		setPracticeClickActive(false);
		setSoloSlot(null);
		setIsPlayingAll((prev) => !prev);
	}, [isStudioBusy, recordedTracks.length, resumePlaybackAudio]);

	const handleRestart = useCallback(() => {
		if (isStudioBusy) return;
		lastVideoSeekMsRef.current.clear();
		setSoloSlot(null);
		masterTimeRef.current = 0;
		setMasterTime(0);

		const clock = playbackClockRef.current;
		if (isPlayingAll && !clock) {
			setPlayAllNonce((n) => n + 1);
			return;
		}
		if (isPlayingAll && clock?.mode === "all" && clock.audioCtx) {
			const nextAnchor = clock.audioCtx.currentTime + 0.04;
			playbackClockRef.current = {
				mode: "all",
				audioCtx: clock.audioCtx,
				anchorAudioTime: nextAnchor,
			};
			scheduleTracksAudio({
				audioCtx: clock.audioCtx,
				anchorAudioTime: nextAnchor,
				startMasterSec: 0,
			});
			if (
				settingsRef.current.metronomeDuringPlayback &&
				settingsRef.current.metronomeSync
			) {
				metronomeRef.current?.reanchor(nextAnchor, 0);
			}
			syncVideosToMaster(0, true, null, true, true, true);
			return;
		}

		playAnchorMsRef.current = performance.now();
		syncVideosToMaster(0, isPlayingAll, null, true, false, isPlayingAll);
	}, [isPlayingAll, isStudioBusy, scheduleTracksAudio, syncVideosToMaster]);

	const handleSeek = useCallback(
		(timeSec: number) => {
			if (isStudioBusy) return;
			const clamped = Math.min(masterDuration, Math.max(0, timeSec));
			lastVideoSeekMsRef.current.clear();
			masterTimeRef.current = clamped;
			setMasterTime(clamped);
			if (isPlayingAll) {
				// Pause Play All on scrub so the timeline stays at the scrubbed position.
				setIsPlayingAll(false);
			}
			setSoloSlot(null);
			syncVideosToMaster(clamped, false);
		},
		[isPlayingAll, isStudioBusy, masterDuration, syncVideosToMaster],
	);

	const handleCalibrateSync = useCallback(() => {
		if (isStudioBusy) return;
		const audioCtx = ensurePlaybackAudioContext();
		if (!audioCtx) {
			setCalibrationError("Web Audio API is unavailable for sync calibration.");
			return;
		}
		stopAllTransport();
		setCalibrationError(null);
		setIsCalibrating(true);
		const controller = new AbortController();
		calibrationAbortRef.current = controller;

		void runSyncCalibration({
			audioCtx,
			audioDeviceId: settingsRef.current.audioDeviceId,
			rawVocalMode: settingsRef.current.rawVocalMode,
			signal: controller.signal,
		})
			.then((latencyMs) => {
				setSettings((prev) => ({
					...prev,
					recordingLatencyMs: clampRecordingLatencyMs(latencyMs),
				}));
			})
			.catch((err) => {
				if (err instanceof DOMException && err.name === "AbortError") return;
				setCalibrationError(toFriendlyMediaError(err));
			})
			.finally(() => {
				calibrationAbortRef.current = null;
				setIsCalibrating(false);
			});
	}, [ensurePlaybackAudioContext, isStudioBusy, stopAllTransport]);

	const handlePatchTrack = useCallback((slot: SlotIndex, patch: TrackPatch) => {
		pendingSaveSlotsRef.current.add(slot);
		setTracks((prev) => {
			const existing = prev[slot];
			if (!existing) return prev;
			const next: TrackSlots = [...prev];
			next[slot] = {
				...existing,
				...patch,
				volume:
					patch.volume !== undefined
						? clampVolume(patch.volume)
						: existing.volume,
				effects: patch.effects ? clampEffects(patch.effects) : existing.effects,
			};
			return next;
		});
	}, []);

	const handleDeleteSlot = useCallback(
		(slot: SlotIndex) => {
			if (isStudioBusy) return;
			if (soloSlot === slot) setSoloSlot(null);
			stopSlotBufferPlayback(slot);
			cancelPendingSave(slot);
			setTracks((prev) => {
				if (!prev[slot]) return prev;
				const next: TrackSlots = [...prev];
				next[slot] = null;
				return next;
			});
			setPlayheads((prev) => {
				const next: PlayheadTuple = [...prev];
				next[slot] = 0;
				return next;
			});
			void deleteTrack(slot).catch(() => undefined);
		},
		[cancelPendingSave, isStudioBusy, soloSlot, stopSlotBufferPlayback],
	);

	const handleDownloadSlot = useCallback((slot: SlotIndex) => {
		const track = tracksRef.current[slot];
		if (!track) return;
		const ext = extensionForMimeType(track.mimeType);
		const partName = SLOT_ACCENTS[slot].label.toLowerCase();
		downloadBlob(track.blob, `acapella-fella-${partName}.${ext}`);
	}, []);

	const handleClearAll = useCallback(() => {
		if (isStudioBusy) return;
		stopAllTransport();
		cancelPendingSave();
		setTracks(EMPTY_TRACKS);
		masterTimeRef.current = 0;
		setMasterTime(0);
		setPlayheads(ZERO_PLAYHEADS);
		void clearTracks().catch(() => undefined);
	}, [cancelPendingSave, isStudioBusy, stopAllTransport]);

	const startExport = useCallback(
		(kind: ExportKind) => {
			if (isStudioBusy) return;
			if (recordedTracks.length === 0) return;

			stopAllTransport();
			setErrorMessage(null);
			const controller = new AbortController();
			exportAbortRef.current = controller;
			setExportState({ kind, progress: 0 });

			const runExport = kind === "audio" ? exportGridAudio : exportGridVideo;
			const filenamePrefix =
				kind === "audio" ? "acapella-fella-mix" : "acapella-fella-grid";
			const fallbackError =
				kind === "audio"
					? "Failed to export audio mix."
					: "Failed to export 2x2 video.";

			void runExport({
				tracks: tracksRef.current,
				videoAspectRatio: settingsRef.current.videoAspectRatio,
				videoResolution: settingsRef.current.videoResolution,
				trackOutlineMode: settingsRef.current.trackOutlineMode,
				trackOutlineColor: settingsRef.current.trackOutlineColor,
				signal: controller.signal,
				onProgress: (progress) => setExportState({ kind, progress }),
			})
				.then(({ blob, extension }) => {
					downloadBlob(blob, `${filenamePrefix}.${extension}`);
				})
				.catch((err) => {
					if (err instanceof DOMException && err.name === "AbortError") return;
					setErrorMessage(err instanceof Error ? err.message : fallbackError);
				})
				.finally(() => {
					exportAbortRef.current = null;
					setExportState(null);
				});
		},
		[isStudioBusy, recordedTracks.length, stopAllTransport],
	);

	const handleExportVideo = useCallback(
		() => startExport("video"),
		[startExport],
	);

	const handleExportAudio = useCallback(
		() => startExport("audio"),
		[startExport],
	);

	const handleCancelExport = useCallback(() => {
		exportAbortRef.current?.abort();
	}, []);

	const referenceDurationSec = useMemo(() => {
		if (capture.slot === null) return 0;
		const otherTracks = tracks.filter(
			(track): track is TrackItem =>
				track !== null && track.id !== capture.slot,
		);
		return getMasterDuration(otherTracks);
	}, [capture.slot, tracks]);

	const statusText = useMemo(() => {
		if (isCalibrating) {
			return "Calibrating audio sync...";
		}
		if (exportState !== null) {
			const pct = Math.round(exportState.progress * 100);
			return exportState.kind === "audio"
				? `Rendering audio mix (${pct}%)...`
				: `Rendering 2x2 video (${pct}%) — keep tab visible`;
		}
		if (capture.phase === "preparing") {
			return "Starting camera & mic...";
		}
		if (capture.phase === "count-in") {
			return `Count-in: ${SLOT_ACCENTS[capture.slot ?? 0].label}...`;
		}
		if (capture.phase === "recording") {
			return `Recording ${SLOT_ACCENTS[capture.slot ?? 0].label}${settings.overdubEnabled && referenceDurationSec > 0 ? " + Overdub" : ""}`;
		}
		if ((isPlayingAll || soloSlot !== null) && isPreparingPlayback) {
			return "Preparing playback...";
		}
		if (isPlayingAll) {
			return `Playing all (${recordedTracks.length}/4)`;
		}
		if (soloSlot !== null) {
			return `Solo: ${SLOT_ACCENTS[soloSlot].label}`;
		}
		return `${recordedTracks.length}/4 tracks ready`;
	}, [
		isCalibrating,
		exportState,
		capture.phase,
		capture.slot,
		settings.overdubEnabled,
		referenceDurationSec,
		isPreparingPlayback,
		isPlayingAll,
		soloSlot,
		recordedTracks.length,
	]);

	const aspectEntry =
		VIDEO_ASPECT_RATIOS.find(
			(item) => item.value === settings.videoAspectRatio,
		) ?? VIDEO_ASPECT_RATIOS[0];

	return (
		<div className="studio-shell">
			<HeaderBar
				settings={settings}
				onUpdateSettings={handleUpdateSettings}
				onTapTempo={handleTapTempo}
				activeBeat={activeBeat}
				practiceClickActive={practiceClickActive}
				onTogglePracticeClick={handleTogglePracticeClick}
				hasTracks={recordedTracks.length > 0}
				isBusyRecording={isBusyRecording}
				exportProgress={exportProgress}
				isCalibrating={isCalibrating}
				calibrationError={calibrationError}
				onCalibrateSync={handleCalibrateSync}
				onExportVideo={handleExportVideo}
				onExportAudio={handleExportAudio}
				onCancelExport={handleCancelExport}
				cameras={cameras}
				microphones={microphones}
				onRefreshDevices={refreshDevices}
			/>

			<main className="stage-main">
				<div
					className="video-grid"
					data-outline-mode={settings.trackOutlineMode}
					style={
						{
							"--grid-zoom": settings.gridZoom,
							"--tile-aspect": aspectEntry.cssAspect,
							"--tile-aspect-ratio": aspectEntry.ratio,
							...(settings.trackOutlineMode === "custom"
								? { "--tile-outline": settings.trackOutlineColor }
								: {}),
						} as CSSProperties
					}
				>
					{SLOT_INDICES.map((slot) => (
						<TrackTile
							key={slot}
							slot={slot}
							track={tracks[slot]}
							recordingPhase={capture.slot === slot ? capture.phase : "idle"}
							countInRemaining={
								capture.slot === slot ? capture.countInRemaining : 0
							}
							recordingElapsedSec={
								capture.slot === slot ? capture.elapsedSec : 0
							}
							referenceDurationSec={referenceDurationSec}
							isSoloPlaying={soloSlot === slot}
							isPlayAllActive={isPlayingAll}
							currentTimeSec={playheads[slot]}
							mirrorPreview={settings.mirrorPreview}
							disableActions={isStudioBusy}
							onStartRecord={handleStartRecord}
							onStopRecord={handleStopRecord}
							onCancelCountIn={abortCapture}
							onToggleSolo={handleToggleSolo}
							onDelete={handleDeleteSlot}
							onDownload={handleDownloadSlot}
							onPatchTrack={handlePatchTrack}
							setRecordedVideoRef={setRecordedVideoRef}
							setLivePreviewRef={setLivePreviewRef}
						/>
					))}
				</div>
			</main>

			<TransportBar
				recordedCount={recordedTracks.length}
				isPlayingAll={isPlayingAll}
				isBusy={isStudioBusy}
				masterTime={masterTime}
				masterDuration={masterDuration}
				loopPlayback={settings.loopPlayback}
				statusText={statusText}
				errorMessage={errorMessage}
				onTogglePlayAll={handleTogglePlayAll}
				onRestart={handleRestart}
				onSeek={handleSeek}
				onToggleLoop={() =>
					handleUpdateSettings({ loopPlayback: !settings.loopPlayback })
				}
				onClearAll={handleClearAll}
				onDismissError={() => setErrorMessage(null)}
			/>
		</div>
	);
}

export default App;
