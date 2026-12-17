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
import {
	SaveProjectModal,
	UnsavedChangesModal,
} from "./components/ProjectDialogs.tsx";
import { ProjectsSidebar } from "./components/ProjectsSidebar.tsx";
import { TrackTile } from "./components/TrackTile.tsx";
import { TransportBar } from "./components/TransportBar.tsx";
import {
	areEqSettingsEqual,
	areFxSettingsEqual,
	type BoundMediaSource,
	type BoundSlotFx,
	clampEffects,
	clampUnit,
	createTrackFxChain,
	DEFAULT_EFFECTS,
	mergeEffectsScope,
	syncMediaElementFx,
	type TrackEffectsScope,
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
	EAGER_PLAYBACK_READY_TIMEOUT_MS,
	extensionForMimeType,
	getEstimatedRecordingLatencyMs,
	getReportedAudioLatencyMs,
	getReportedInputLatencyMs,
	isAbortError,
	listMediaDevices,
	needsPlaybackPreparation,
	PLAYBACK_READY_TIMEOUT_MS,
	type PlaybackVideoTarget,
	pickRecorderMimeType,
	raceWithTimeout,
	resolveBlobDuration,
	runSyncCalibration,
	seekVideoSafely,
	stopMediaStream,
	syncVideoPlayback,
	waitForPlaybackReady,
} from "./lib/media.ts";
import { type BeatEvent, MetronomeEngine } from "./lib/metronome.ts";
import { exportProjectZip, importProjectZip } from "./lib/projectZip.ts";
import {
	cleanupOrphanedProjectBlobs,
	deleteProject,
	duplicateProject,
	getStorageEstimate,
	listProjects,
	loadProject,
	loadSettings,
	renameProject,
	type StorageEstimate,
	saveProject,
	saveSettings,
} from "./lib/storage.ts";
import {
	calculateTapTempoBpm,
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
	pickProjectSettings,
	sanitizeSettings,
	splitSettingsPatch,
} from "./lib/timeline.ts";
import {
	DEFAULT_GRID_ZOOM,
	DEFAULT_SETTINGS,
	getVideoDimensions,
	MAX_GRID_ZOOM,
	MAX_TRACK_DURATION_SEC,
	MIN_GRID_ZOOM,
	type ProjectRecord,
	SLOT_ACCENTS,
	SLOT_INDICES,
	type SlotIndex,
	type StudioSettings,
	type TrackItem,
	type TrackPatch,
	VIDEO_ASPECT_RATIOS,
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
	track: TrackItem;
	source: AudioBufferSourceNode;
	fx: TrackFxNodeGraph;
	endAt: number;
}

interface PlaybackClock {
	mode: "all" | "solo";
	slot?: SlotIndex;
	audioCtx: AudioContext | null;
	anchorAudioTime: number;
	originSec?: number;
}

type PendingWorkspaceAction =
	{ kind: "load"; projectId: string } | { kind: "new" };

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

function getSoloOriginSec(track: TrackItem): number {
	const origin = getInitialTrackTime(track);
	return origin < track.trimEndSec - 0.02 ? origin : getTrackStartSec(track);
}

function hasDifferingSlotEffects(
	slots: readonly (TrackItem | null)[],
	sourceSlot: SlotIndex,
	scope: TrackEffectsScope,
): boolean {
	const source = slots[sourceSlot];
	if (!source) return false;
	const isSame = scope === "eq" ? areEqSettingsEqual : areFxSettingsEqual;
	return slots.some(
		(other, index) =>
			other !== null &&
			index !== sourceSlot &&
			!isSame(other.effects, source.effects),
	);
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
	if (!recorder) return;
	recorder.ondataavailable = null;
	recorder.onstart = null;
	recorder.onstop = null;
	recorder.onerror = null;
	if (recorder.state === "inactive") return;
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
	const [globalSettings, setGlobalSettings] =
		useState<StudioSettings>(DEFAULT_SETTINGS);
	const [hydrated, setHydrated] = useState(false);

	const [projects, setProjects] = useState<ProjectRecord[]>([]);
	const [sidebarOpen, setSidebarOpen] = useState(false);
	const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
	const [activeProjectName, setActiveProjectName] = useState("");
	const [isDirty, setIsDirty] = useState(false);
	const [isProjectBusy, setIsProjectBusy] = useState(false);
	const [storageEstimate, setStorageEstimate] =
		useState<StorageEstimate | null>(null);
	const [saveModalMode, setSaveModalMode] = useState<"save" | "save-as" | null>(
		null,
	);
	const [pendingAction, setPendingAction] =
		useState<PendingWorkspaceAction | null>(null);

	const [capture, setCapture] = useState<CaptureState>(IDLE_CAPTURE);
	const [soloSlot, setSoloSlot] = useState<SlotIndex | null>(null);
	const [soloNonce, setSoloNonce] = useState(0);
	const [isPlayingAll, setIsPlayingAll] = useState(false);
	const [isPreparingPlayback, setIsPreparingPlayback] = useState(false);
	const [isEagerPreparingPlayAll, setIsEagerPreparingPlayAll] = useState(false);
	const [playAllPrepTick, setPlayAllPrepTick] = useState(0);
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
	const isExporting = exportProgress !== null;
	const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
	const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
	const [isCalibrating, setIsCalibrating] = useState(false);
	const [calibrationError, setCalibrationError] = useState<string | null>(null);
	const [reportedLatencySample, setReportedLatencySample] = useState<{
		outputMs: number;
		inputMs: number;
	}>({ outputMs: 0, inputMs: 0 });
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const isBusyRecording = capture.phase !== "idle";
	const isStudioBusy =
		isBusyRecording || isExporting || isCalibrating || isProjectBusy;
	const isPlayAllPreparing =
		isEagerPreparingPlayAll || (isPlayingAll && isPreparingPlayback);
	const isAnyPlaybackPreparing =
		isPlayAllPreparing || (soloSlot !== null && isPreparingPlayback);

	const tracksRef = useRef<TrackSlots>(EMPTY_TRACKS);
	const settingsRef = useRef<StudioSettings>(DEFAULT_SETTINGS);
	const globalSettingsRef = useRef<StudioSettings>(DEFAULT_SETTINGS);
	const activeProjectIdRef = useRef<string | null>(null);
	const activeProjectNameRef = useRef("");
	const isDirtyRef = useRef(false);
	const projectBusyRef = useRef(false);
	const mountedRef = useRef(true);
	const editVersionRef = useRef(0);
	const videoRefs = useRef<Map<SlotIndex, HTMLVideoElement>>(new Map());
	const lastVideoSeekMsRef = useRef<Map<SlotIndex, number>>(new Map());
	const playbackAudioCtxRef = useRef<AudioContext | null>(null);
	const audioBuffersRef = useRef<WeakMap<Blob, AudioBuffer>>(new WeakMap());
	const audioDecodeSettledRef = useRef<WeakSet<Blob>>(new WeakSet());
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
	const maxDurationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
		null,
	);
	const metronomeRef = useRef<MetronomeEngine | null>(null);
	const beatFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const tapTimestampsRef = useRef<number[]>([]);
	const masterTimeRef = useRef(0);
	const playAnchorMsRef = useRef(0);
	const playbackClockRef = useRef<PlaybackClock | null>(null);
	const scrubSessionRef = useRef<{
		slot: SlotIndex;
		resumeMode: "solo" | "all" | null;
		lastLocalSec: number | null;
	} | null>(null);
	const exportAbortRef = useRef<AbortController | null>(null);
	const calibrationAbortRef = useRef<AbortController | null>(null);
	const prevUrlsRef = useRef<(string | null)[]>([null, null, null, null]);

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
				if (video) seekVideoSafely(video, getInitialTrackTime(track), 0.02);
			}
		}
	}, [tracks]);

	useEffect(() => {
		settingsRef.current = settings;
	}, [settings]);

	useEffect(() => {
		globalSettingsRef.current = globalSettings;
	}, [globalSettings]);

	useEffect(() => {
		activeProjectIdRef.current = activeProjectId;
		activeProjectNameRef.current = activeProjectName;
		isDirtyRef.current = isDirty;
	}, [activeProjectId, activeProjectName, isDirty]);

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

	const recordLatencySample = useCallback(
		(
			audioCtx: Pick<AudioContext, "baseLatency" | "outputLatency"> | null,
			audioTrack?: MediaStreamTrack | null,
		) => {
			const nextOut = getReportedAudioLatencyMs(audioCtx);
			const nextIn = audioTrack ? getReportedInputLatencyMs(audioTrack) : null;
			setReportedLatencySample((prev) => {
				const outputMs = audioCtx ? nextOut : prev.outputMs;
				const inputMs = nextIn !== null ? nextIn : prev.inputMs;
				if (prev.outputMs === outputMs && prev.inputMs === inputMs) {
					return prev;
				}
				return { outputMs, inputMs };
			});
		},
		[],
	);

	const resumePlaybackAudio = useCallback(() => {
		const ctx = ensurePlaybackAudioContext();
		if (!ctx) return;
		recordLatencySample(ctx);
		if (ctx.state === "suspended") {
			void ctx.resume().then(
				() => recordLatencySample(ctx),
				() => undefined,
			);
		}
	}, [ensurePlaybackAudioContext, recordLatencySample]);

	const bumpPlayAllPrep = useCallback(() => {
		setPlayAllPrepTick((n) => n + 1);
	}, []);

	const decodeTrackBlob = useCallback(
		(blob: Blob): Promise<AudioBuffer | null> => {
			const cached = audioBuffersRef.current.get(blob);
			if (cached) {
				audioDecodeSettledRef.current.add(blob);
				return Promise.resolve(cached);
			}
			const inflight = audioBufferPromisesRef.current.get(blob);
			if (inflight) return inflight;
			const ctx = ensurePlaybackAudioContext();
			if (!ctx) {
				audioDecodeSettledRef.current.add(blob);
				return Promise.resolve(null);
			}

			const promise = blob
				.arrayBuffer()
				.then((bytes) => ctx.decodeAudioData(bytes))
				.then((decoded) => {
					audioBuffersRef.current.set(blob, decoded);
					audioDecodeSettledRef.current.add(blob);
					return decoded;
				})
				.catch(() => {
					audioDecodeSettledRef.current.add(blob);
					return null;
				})
				.finally(() => {
					if (audioBufferPromisesRef.current.get(blob) === promise) {
						audioBufferPromisesRef.current.delete(blob);
					}
				});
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

	const disposeSlotFallbackFx = useCallback((slot: SlotIndex) => {
		const fallbackFx = slotFxMapRef.current.get(slot);
		if (!fallbackFx) return;
		fallbackFx.fx.dispose();
		slotFxMapRef.current.delete(slot);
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
			disposeSlotFallbackFx(slot);

			const window = computeTrackAudioWindow(
				timelineTrack ?? track,
				buffer.duration,
				startMasterSec,
			);
			if (!window) return;

			const source = audioCtx.createBufferSource();
			source.buffer = buffer;
			const targetLevel = track.muted ? 0 : clampUnit(track.volume, 1);
			const startAt = anchorAudioTime + startMasterSec + window.when;
			const endAt = startAt + window.duration;
			const fx = createTrackFxChain(
				audioCtx,
				source,
				audioCtx.destination,
				track.effects,
				targetLevel,
			);
			fx.setLevel(0, 0.015, endAt);
			source.start(startAt, window.offset, window.duration);

			activeBufferPlaybacksRef.current.set(slot, {
				track,
				source,
				fx,
				endAt,
			});

			const video = videoRefs.current.get(slot);
			if (video) {
				video.muted = true;
			}
		},
		[disposeSlotFallbackFx, stopSlotBufferPlayback],
	);

	const refreshProjectsLibrary = useCallback(async () => {
		try {
			const [nextProjects, estimate] = await Promise.all([
				listProjects(),
				getStorageEstimate(),
			]);
			if (!mountedRef.current) return;
			setProjects(nextProjects);
			setStorageEstimate(estimate);
		} catch {
			// Best-effort refresh; keep studio usable even if storage APIs are restricted.
		}
	}, []);

	// Hydrate global studio settings and saved project list from IndexedDB (live scratchpad takes stay in memory).
	useEffect(() => {
		let cancelled = false;
		void loadSettings()
			.then((savedSettings) => {
				if (cancelled) return;
				const nextGlobal = sanitizeSettings(savedSettings, DEFAULT_SETTINGS);
				globalSettingsRef.current = nextGlobal;
				setGlobalSettings(nextGlobal);
				if (activeProjectIdRef.current === null) {
					setSettings(nextGlobal);
				} else {
					setSettings((prev) => ({
						...nextGlobal,
						...pickProjectSettings(prev),
					}));
				}
				setHydrated(true);
			})
			.catch(() => {
				if (!cancelled) setHydrated(true);
			});

		void cleanupOrphanedProjectBlobs()
			.then(() => {
				if (!cancelled) return refreshProjectsLibrary();
			})
			.catch(() => undefined);

		return () => {
			cancelled = true;
		};
	}, [refreshProjectsLibrary]);

	// Persist global studio settings after initial hydration (debounced for smooth slider drags).
	useEffect(() => {
		if (!hydrated) return;
		const timer = setTimeout(() => {
			void saveSettings(globalSettings).catch(() => undefined);
		}, 150);
		return () => clearTimeout(timer);
	}, [hydrated, globalSettings]);

	useEffect(() => {
		if (sidebarOpen) {
			void refreshProjectsLibrary();
		}
	}, [sidebarOpen, refreshProjectsLibrary]);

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
						const soloOrigin = clock.originSec ?? getSoloOriginSec(track);
						const startAt = Math.max(
							clock.audioCtx.currentTime + 0.01,
							clock.anchorAudioTime,
						);
						const nowLocal = soloOrigin + (startAt - clock.anchorAudioTime);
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
				const activeCtx = playbackAudioCtxRef.current;
				if (!activeCtx || activeCtx.currentTime < activeBuffer.endAt) {
					activeBuffer.fx.setLevel(
						track.muted ? 0 : clampUnit(track.volume, 1),
					);
				}
				if (video) {
					video.muted = true;
				}
			} else if (slotFx) {
				slotFx.fx.updateEffects(track.effects);
				slotFx.fx.setLevel(track.muted ? 0 : clampUnit(track.volume, 1));
				if (video) {
					video.volume = 1;
					video.muted = false;
				}
			} else if (video) {
				const isDecoded = audioBuffersRef.current.has(track.blob);
				if (isDecoded) {
					video.muted = true;
				} else {
					video.volume = clampUnit(track.volume, 1);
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
		mountedRef.current = true;
		const sessionRef = captureSessionRef;
		const slotFxMap = slotFxMapRef.current;
		const activeBuffers = activeBufferPlaybacksRef.current;
		return () => {
			mountedRef.current = false;
			sessionRef.current++;
			exportAbortRef.current?.abort();
			calibrationAbortRef.current?.abort();
			if (beatFlashTimerRef.current !== null) {
				clearTimeout(beatFlashTimerRef.current);
			}
			if (maxDurationTimerRef.current !== null) {
				clearTimeout(maxDurationTimerRef.current);
				maxDurationTimerRef.current = null;
			}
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
	const hasUnsavedSession =
		isDirty || isBusyRecording || exportProgress !== null;

	// Prompt before closing or refreshing while recorded tracks or active capture/export live in memory.
	useEffect(() => {
		if (!hasUnsavedSession) return;
		const onBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [hasUnsavedSession]);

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
		scrubSessionRef.current = null;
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
			if (
				!audioBuffersRef.current.has(track.blob) &&
				!audioDecodeSettledRef.current.has(track.blob)
			) {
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
				if (cancelled || isAbortError(err)) {
					return;
				}
			}
			if (cancelled) return;
			setIsPreparingPlayback(false);

			const useAudioClock = Boolean(
				audioCtx && audioCtx.state === "running" && decodedMap.size > 0,
			);
			let anchorAudioTime = 0;
			if (useAudioClock && audioCtx) {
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
				if (cancelled || scrubSessionRef.current !== null) return;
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

	const playAllMediaSignature = useMemo(
		() =>
			tracks
				.map((track) =>
					track
						? `${track.id}:${track.url}:${track.trimStartSec}:${track.trimEndSec}:${track.syncOffsetMs}`
						: "-",
				)
				.join("|"),
		[tracks],
	);

	// Eagerly decode audio and wait for buffered/seeked videos so Play All stays disabled until ready.
	useEffect(() => {
		void playAllMediaSignature;
		void playAllPrepTick;
		if (
			isPlayingAll ||
			soloSlot !== null ||
			capture.phase !== "idle" ||
			isProjectBusy ||
			isCalibrating ||
			isExporting
		) {
			setIsEagerPreparingPlayAll(false);
			return;
		}

		const activeTracks = tracksRef.current.filter(
			(track): track is TrackItem => track !== null,
		);
		if (activeTracks.length === 0) {
			setIsEagerPreparingPlayAll(false);
			return;
		}

		const targets: PlaybackVideoTarget[] = [];
		let missingVideoRef = false;
		for (const track of activeTracks) {
			const video = videoRefs.current.get(track.id);
			if (!video) {
				missingVideoRef = true;
				continue;
			}
			targets.push({ video });
		}

		const hasUnsettledAudio =
			typeof AudioContext !== "undefined" &&
			activeTracks.some(
				(track) =>
					!audioBuffersRef.current.has(track.blob) &&
					!audioDecodeSettledRef.current.has(track.blob),
			);
		const hasUnreadyVideo =
			missingVideoRef || needsPlaybackPreparation(null, targets);

		if (!hasUnsettledAudio && !hasUnreadyVideo) {
			setIsEagerPreparingPlayAll(false);
			return;
		}

		setIsEagerPreparingPlayAll(true);
		const abortController = new AbortController();
		let cancelled = false;

		void (async () => {
			try {
				await Promise.all([
					raceWithTimeout(
						ensureTracksDecoded(tracksRef.current),
						EAGER_PLAYBACK_READY_TIMEOUT_MS,
						new Map<SlotIndex, AudioBuffer>(),
						abortController.signal,
					),
					waitForPlaybackReady({
						audioCtx: null,
						targets,
						timeoutMs: EAGER_PLAYBACK_READY_TIMEOUT_MS,
						signal: abortController.signal,
					}),
				]);
			} catch (err) {
				if (cancelled || isAbortError(err)) return;
			}
			if (!cancelled) {
				setIsEagerPreparingPlayAll(false);
			}
		})();

		return () => {
			cancelled = true;
			abortController.abort();
		};
	}, [
		capture.phase,
		ensureTracksDecoded,
		isCalibrating,
		isExporting,
		isPlayingAll,
		isProjectBusy,
		playAllMediaSignature,
		playAllPrepTick,
		soloSlot,
	]);

	// Individual Solo Playback loop enforcing start/end trim & loop setting.
	useEffect(() => {
		void soloNonce;
		if (soloSlot === null) return;

		const video = videoRefs.current.get(soloSlot);
		const track = tracksRef.current[soloSlot];
		if (!video || !track) {
			setSoloSlot(null);
			return;
		}

		const soloOrigin = getSoloOriginSec(track);
		let startLocal = video.currentTime;
		if (startLocal < soloOrigin || startLocal >= track.trimEndSec - 0.02) {
			startLocal = soloOrigin;
		}
		const soloTimelineStart = Math.max(0, startLocal - soloOrigin);

		const audioCtx = ensurePlaybackAudioContext();
		const targets: PlaybackVideoTarget[] = [
			{ video, targetTimeSec: startLocal },
		];
		if (
			(!audioBuffersRef.current.has(track.blob) &&
				!audioDecodeSettledRef.current.has(track.blob)) ||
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
				if (cancelled || isAbortError(err)) {
					return;
				}
			}
			if (cancelled) return;
			setIsPreparingPlayback(false);

			const useAudioClock = Boolean(
				audioCtx && audioCtx.state === "running" && decoded,
			);
			let passOrigin = soloOrigin;
			let soloAnchorAudioTime = 0;

			if (useAudioClock && audioCtx && decoded) {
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
				slot: soloSlot,
				audioCtx: useAudioClock ? audioCtx : null,
				anchorAudioTime: soloAnchorAudioTime,
				originSec: passOrigin,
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
				if (cancelled || scrubSessionRef.current?.slot === soloSlot) return;
				const latestTrack = tracksRef.current[soloSlot];
				if (!latestTrack) {
					stopSlotBufferPlayback(soloSlot);
					playbackClockRef.current = null;
					setSoloSlot(null);
					return;
				}

				const current =
					useAudioClock && audioCtx
						? passOrigin +
							Math.max(0, audioCtx.currentTime - soloAnchorAudioTime)
						: video.currentTime;

				if (
					(useAudioClock || !video.seeking) &&
					(current >= latestTrack.trimEndSec || (!useAudioClock && video.ended))
				) {
					if (settingsRef.current.loopPlayback) {
						const nextOrigin = getSoloOriginSec(latestTrack);
						if (useAudioClock && audioCtx && decoded) {
							const nextAnchor = Math.max(
								audioCtx.currentTime + 0.02,
								soloAnchorAudioTime + (latestTrack.trimEndSec - passOrigin),
							);
							soloAnchorAudioTime = nextAnchor;
							playbackClockRef.current = {
								mode: "solo",
								slot: soloSlot,
								audioCtx,
								anchorAudioTime: nextAnchor,
								originSec: nextOrigin,
							};
							scheduleSlotBufferPlayback({
								audioCtx,
								slot: soloSlot,
								track: latestTrack,
								buffer: decoded,
								anchorAudioTime: nextAnchor,
								startMasterSec: 0,
								timelineTrack: {
									trimStartSec: nextOrigin,
									trimEndSec: latestTrack.trimEndSec,
									syncOffsetMs: 0,
								},
							});
							if (settingsRef.current.metronomeSync) {
								metronomeRef.current?.reanchor(nextAnchor, 0);
							}
						} else if (playbackClockRef.current) {
							playbackClockRef.current = {
								...playbackClockRef.current,
								originSec: nextOrigin,
							};
						}
						passOrigin = nextOrigin;
						lastVideoSeekMsRef.current.delete(soloSlot);
						seekVideoSafely(video, nextOrigin, 0.02, true);
						video.playbackRate = 1;
						void video.play().catch(() => undefined);
						setPlayheads((prev) => {
							const next: PlayheadTuple = [...prev];
							next[soloSlot] = nextOrigin;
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
		soloNonce,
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
			let timelinePos = masterTimeRef.current;
			if (clock.audioCtx) {
				timelinePos = Math.max(
					0,
					clock.audioCtx.currentTime - clock.anchorAudioTime,
				);
			} else if (clock.mode === "solo" && clock.slot !== undefined) {
				const soloTrack = tracksRef.current[clock.slot];
				const soloVideo = videoRefs.current.get(clock.slot);
				if (soloTrack && soloVideo) {
					timelinePos = Math.max(
						0,
						soloVideo.currentTime -
							(clock.originSec ?? getSoloOriginSec(soloTrack)),
					);
				}
			}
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

	const markDirty = useCallback((dirty: boolean) => {
		isDirtyRef.current = dirty;
		setIsDirty(dirty);
	}, []);

	const setActiveProject = useCallback(
		(id: string | null, name: string, dirty: boolean) => {
			activeProjectIdRef.current = id;
			activeProjectNameRef.current = name;
			setActiveProjectId(id);
			setActiveProjectName(name);
			markDirty(dirty);
		},
		[markDirty],
	);

	const handleUpdateSettings = useCallback(
		(patch: Partial<StudioSettings>) => {
			const micChanged =
				patch.audioDeviceId !== undefined &&
				patch.audioDeviceId !== settingsRef.current.audioDeviceId;
			const rawVocalChanged =
				patch.rawVocalMode !== undefined &&
				patch.rawVocalMode !== settingsRef.current.rawVocalMode;
			const resetStaleCalibration =
				patch.recordingLatencyMs === undefined &&
				(micChanged || rawVocalChanged);
			const nextPatch: Partial<StudioSettings> =
				resetStaleCalibration && settingsRef.current.recordingLatencyMs > 0
					? { ...patch, recordingLatencyMs: 0 }
					: patch;
			if (micChanged) {
				setReportedLatencySample((prev) =>
					prev.inputMs === 0 ? prev : { ...prev, inputMs: 0 },
				);
			}
			setSettings((prev) => ({ ...prev, ...nextPatch }));
			if (activeProjectIdRef.current === null) {
				setGlobalSettings((prev) => ({ ...prev, ...nextPatch }));
				return;
			}
			const { globalPatch, projectPatch } = splitSettingsPatch(nextPatch);
			if (Object.keys(globalPatch).length > 0) {
				setGlobalSettings((prev) => ({ ...prev, ...globalPatch }));
			}
			if (Object.keys(projectPatch).length > 0) {
				editVersionRef.current++;
				markDirty(true);
			}
		},
		[markDirty],
	);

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
			handleUpdateSettings({ bpm });
		}
	}, [handleUpdateSettings, isBusyRecording, isCalibrating]);

	const handleTogglePracticeClick = useCallback(() => {
		if (isStudioBusy) return;
		if (practiceClickActive) {
			setPracticeClickActive(false);
			metronomeRef.current?.stop();
			return;
		}
		stopAllTransport();
		const started = getMetronome().start({
			bpm: settingsRef.current.bpm,
			timeSignature: settingsRef.current.timeSignature,
			audible: true,
			audioCtx: ensurePlaybackAudioContext() ?? undefined,
			countInBars: 0,
			onBeat: flashBeatLed,
		});
		if (!started) {
			setErrorMessage("Web Audio API is unavailable for the metronome.");
			return;
		}
		setPracticeClickActive(true);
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
					seekVideoSafely(element, getInitialTrackTime(track), 0.02);
				}
				bumpPlayAllPrep();
			} else {
				videoRefs.current.delete(slot);
				disposeSlotFallbackFx(slot);
			}
		},
		[bumpPlayAllPrep, disposeSlotFallbackFx],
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

	const releaseLiveCapture = useCallback(() => {
		if (maxDurationTimerRef.current !== null) {
			clearTimeout(maxDurationTimerRef.current);
			maxDurationTimerRef.current = null;
		}
		metronomeRef.current?.stop();
		stopBufferPlayback();
		pauseAllVideos();
		stopMediaStream(liveStreamRef.current);
		liveStreamRef.current = null;
		if (liveVideoElRef.current) {
			liveVideoElRef.current.srcObject = null;
		}
		recorderRef.current = null;
	}, [pauseAllVideos, stopBufferPlayback]);

	const abortCapture = useCallback(() => {
		captureSessionRef.current++;
		stopRecorderQuietly(recorderRef.current);
		releaseLiveCapture();
		setCapture(IDLE_CAPTURE);
	}, [releaseLiveCapture]);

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
					if (typeof MediaRecorder === "undefined") {
						throw new Error("MediaRecorder is not supported in this browser.");
					}

					const audioCtx = ensurePlaybackAudioContext();
					if (!audioCtx) {
						throw new Error("Web Audio API is unavailable for count-in.");
					}
					if (audioCtx.state === "suspended") {
						await raceWithTimeout(
							audioCtx.resume().catch(() => undefined),
							PLAYBACK_READY_TIMEOUT_MS,
							undefined,
						);
					}
					if (captureSessionRef.current !== sessionId) return;
					if (audioCtx.state !== "running") {
						throw new Error(
							"Audio engine could not start for recording. Click Record again while this tab is active.",
						);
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

					const audioTrack = stream.getAudioTracks?.()[0] ?? null;
					const reportedOutputMs = getReportedAudioLatencyMs(audioCtx);
					const reportedInputMs = getReportedInputLatencyMs(audioTrack);
					recordLatencySample(audioCtx, audioTrack);

					const hasOverdubTargets =
						settingsRef.current.overdubEnabled &&
						tracksRef.current.some(
							(item, idx) => item !== null && idx !== slot,
						);
					const alignCapture = syncLocked || hasOverdubTargets;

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

					const stopAtDurationLimit = () => {
						if (
							captureSessionRef.current !== sessionId ||
							recorder.state !== "recording"
						) {
							return;
						}
						setErrorMessage(
							`Recording automatically stopped at the ${Math.round(MAX_TRACK_DURATION_SEC / 60)}-minute track limit.`,
						);
						try {
							recorder.stop();
						} catch (err) {
							failCapture(sessionId, err);
						}
					};

					recorder.onstart = () => {
						recorderStartMs = performance.now();
						recStartAudioTime = audioCtx ? audioCtx.currentTime : null;
						if (maxDurationTimerRef.current !== null) {
							clearTimeout(maxDurationTimerRef.current);
						}
						maxDurationTimerRef.current = setTimeout(
							stopAtDurationLimit,
							Math.max(1000, (MAX_TRACK_DURATION_SEC - 0.5) * 1000),
						);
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
						if (captureSessionRef.current !== sessionId) return;
						releaseLiveCapture();
						syncVideosToMaster(0, false);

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
						])
							.then(([resolvedDuration, decodedAudio]) => {
								if (captureSessionRef.current !== sessionId) return;
								const rawDurationSec =
									decodedAudio &&
									Number.isFinite(decodedAudio.duration) &&
									decodedAudio.duration > 0.1
										? decodedAudio.duration
										: resolvedDuration;
								const durationSec = Math.min(
									MAX_TRACK_DURATION_SEC,
									rawDurationSec,
								);

								let trimStartSec = 0;
								let syncOffsetMs = 0;
								if (alignCapture) {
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
											: getEstimatedRecordingLatencyMs({
													reportedOutputMs,
													reportedInputMs,
													rawVocalMode: settingsRef.current.rawVocalMode,
												});
									syncOffsetMs = clampSyncOffsetMs(
										lateStartMs - effectiveLatencyMs,
									);
								}

								const nextItem: TrackItem = {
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
									url: URL.createObjectURL(blob),
								};

								editVersionRef.current++;
								setTracks((prev) => {
									const next: TrackSlots = [...prev];
									next[slot] = nextItem;
									return next;
								});
								markDirty(true);

								masterTimeRef.current = 0;
								setMasterTime(0);
								setPlayheads((prev) => {
									const next: PlayheadTuple = [...prev];
									for (const idx of SLOT_INDICES) {
										const item =
											idx === slot ? nextItem : tracksRef.current[idx];
										next[idx] = item ? getInitialTrackTime(item) : 0;
									}
									return next;
								});
								setCapture(IDLE_CAPTURE);
							})
							.catch((err) => {
								failCapture(sessionId, err);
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

					const metronomeStarted = getMetronome().start({
						bpm: settingsRef.current.bpm,
						timeSignature: settingsRef.current.timeSignature,
						audible: settingsRef.current.metronomeEnabled,
						audioCtx: audioCtx ?? undefined,
						countInBars: 1,
						...(alignCapture
							? {
									preRollLeadSec: 0.5,
									onPreRoll: (downbeatAt) => {
										if (
											captureSessionRef.current !== sessionId ||
											recorderStarted
										) {
											return;
										}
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
							if (!recorderStarted) {
								downbeatAudioTime = downbeatAt;
							}
							try {
								if (!recorderStarted) {
									beginRecorder();
									scheduleOverdub(
										alignCapture && audioCtx
											? downbeatAt
											: (audioCtx?.currentTime ?? 0),
									);
								}
							} catch (err) {
								failCapture(sessionId, err);
								return;
							}
							const initialElapsed =
								alignCapture && audioCtx
									? Math.max(0, audioCtx.currentTime - downbeatAudioTime)
									: 0;
							recordStartMs = performance.now() - initialElapsed * 1000;
							setCapture({
								slot,
								phase: "recording",
								countInRemaining: 0,
								elapsedSec: initialElapsed,
							});

							const shouldOverdub = settingsRef.current.overdubEnabled;
							if (shouldOverdub) {
								syncVideosToMaster(
									initialElapsed,
									true,
									slot,
									true,
									overdubBufferMode,
								);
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
									alignCapture && audioCtx
										? Math.max(0, audioCtx.currentTime - downbeatAudioTime)
										: (nowMs - recordStartMs) / 1000;
								const recordedElapsed =
									recStartAudioTime !== null && audioCtx
										? Math.max(
												elapsed,
												audioCtx.currentTime - recStartAudioTime,
											)
										: recorderStartMs > 0
											? Math.max(elapsed, (nowMs - recorderStartMs) / 1000)
											: elapsed;
								if (recordedElapsed >= MAX_TRACK_DURATION_SEC - 0.5) {
									stopAtDurationLimit();
									return;
								}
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
					if (!metronomeStarted) {
						throw new Error("Web Audio API is unavailable for count-in.");
					}

					setCapture({
						slot,
						phase: "count-in",
						countInRemaining: getBeatsPerBar(settingsRef.current.timeSignature),
						elapsedSec: 0,
					});
				} catch (err) {
					failCapture(sessionId, err);
				}
			})();
		},
		[
			decodeTrackBlob,
			ensurePlaybackAudioContext,
			ensureTracksDecoded,
			failCapture,
			flashBeatLed,
			getMetronome,
			isStudioBusy,
			markDirty,
			recordLatencySample,
			refreshDevices,
			releaseLiveCapture,
			resumePlaybackAudio,
			scheduleTracksAudio,
			stopAllTransport,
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
			scrubSessionRef.current = null;
			resumePlaybackAudio();
			setPracticeClickActive(false);
			metronomeRef.current?.stop();
			setIsPlayingAll(false);
			setSoloSlot((prev) => (prev === slot ? null : slot));
		},
		[isStudioBusy, resumePlaybackAudio],
	);

	const handleTogglePlayAll = useCallback(() => {
		if (isStudioBusy || isPlayAllPreparing) return;
		if (recordedTracks.length === 0) return;
		scrubSessionRef.current = null;
		resumePlaybackAudio();
		setPracticeClickActive(false);
		metronomeRef.current?.stop();
		setSoloSlot(null);
		setIsPlayingAll((prev) => !prev);
	}, [
		isPlayAllPreparing,
		isStudioBusy,
		recordedTracks.length,
		resumePlaybackAudio,
	]);

	const handleRestart = useCallback(() => {
		if (isStudioBusy || (isPlayingAll && isPreparingPlayback)) return;
		scrubSessionRef.current = null;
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
		if (!isPlayingAll) bumpPlayAllPrep();
	}, [
		bumpPlayAllPrep,
		isPlayingAll,
		isPreparingPlayback,
		isStudioBusy,
		scheduleTracksAudio,
		syncVideosToMaster,
	]);

	const handleSeek = useCallback(
		(timeSec: number) => {
			if (isStudioBusy || !Number.isFinite(timeSec)) return;
			scrubSessionRef.current = null;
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
			bumpPlayAllPrep();
		},
		[
			bumpPlayAllPrep,
			isPlayingAll,
			isStudioBusy,
			masterDuration,
			syncVideosToMaster,
		],
	);

	useEffect(() => {
		if (isStudioBusy) {
			scrubSessionRef.current = null;
		}
	}, [isStudioBusy]);

	const handleTrackScrubStart = useCallback(
		(slot: SlotIndex) => {
			if (isStudioBusy || !tracksRef.current[slot]) return;
			if (soloSlot === slot) {
				scrubSessionRef.current = {
					slot,
					resumeMode: "solo",
					lastLocalSec: null,
				};
				stopSlotBufferPlayback(slot);
				const video = videoRefs.current.get(slot);
				if (video && !video.paused) video.pause();
				metronomeRef.current?.stop();
				setSoloSlot(null);
			} else if (isPlayingAll) {
				scrubSessionRef.current = {
					slot,
					resumeMode: "all",
					lastLocalSec: null,
				};
				stopBufferPlayback();
				pauseAllVideos();
				metronomeRef.current?.stop();
				setIsPlayingAll(false);
			} else {
				scrubSessionRef.current = {
					slot,
					resumeMode: null,
					lastLocalSec: null,
				};
			}
		},
		[
			isPlayingAll,
			isStudioBusy,
			pauseAllVideos,
			soloSlot,
			stopBufferPlayback,
			stopSlotBufferPlayback,
		],
	);

	const handleSeekTrack = useCallback(
		(slot: SlotIndex, timeSec: number) => {
			if (isStudioBusy || !Number.isFinite(timeSec)) return;
			const track = tracksRef.current[slot];
			if (!track) return;

			const trimStartSec = getTrackStartSec(track);
			const clampedLocal = Math.min(
				track.trimEndSec,
				Math.max(trimStartSec, timeSec),
			);
			const masterCursor = Math.min(
				masterDuration,
				Math.max(0, clampedLocal - trimStartSec + track.syncOffsetMs / 1000),
			);

			const activeScrub = scrubSessionRef.current;
			const isScrubbingThisSlot = activeScrub?.slot === slot;
			if (isScrubbingThisSlot) {
				activeScrub.lastLocalSec = clampedLocal;
			}

			const syncMaster =
				recordedTracks.length === 1 ||
				isPlayingAll ||
				(isScrubbingThisSlot && activeScrub.resumeMode === "all");

			if (syncMaster) {
				lastVideoSeekMsRef.current.clear();
				masterTimeRef.current = masterCursor;
				setMasterTime(masterCursor);
				syncVideosToMaster(masterCursor, false);
			}

			const video = videoRefs.current.get(slot);
			if (video) {
				seekVideoSafely(video, clampedLocal, 0.01, true);
			}
			lastVideoSeekMsRef.current.delete(slot);
			setPlayheads((prev) => {
				const next: PlayheadTuple = [...prev];
				next[slot] = clampedLocal;
				return next;
			});

			if (!isPlayingAll && soloSlot === null) {
				bumpPlayAllPrep();
			}

			if (!isScrubbingThisSlot) {
				if (isPlayingAll) {
					if (
						masterCursor >= masterDuration - 0.02 &&
						!settingsRef.current.loopPlayback
					) {
						setIsPlayingAll(false);
					} else {
						setPlayAllNonce((n) => n + 1);
					}
				} else if (soloSlot === slot) {
					if (
						clampedLocal >= track.trimEndSec - 0.02 &&
						!settingsRef.current.loopPlayback
					) {
						setSoloSlot(null);
					} else {
						setSoloNonce((n) => n + 1);
					}
				}
			}
		},
		[
			bumpPlayAllPrep,
			isPlayingAll,
			isStudioBusy,
			masterDuration,
			recordedTracks.length,
			soloSlot,
			syncVideosToMaster,
		],
	);

	const handleTrackScrubEnd = useCallback(
		(slot: SlotIndex) => {
			const session = scrubSessionRef.current;
			if (!session || session.slot !== slot) return;
			scrubSessionRef.current = null;
			const track = tracksRef.current[slot];
			if (!track || isStudioBusy) return;

			if (session.resumeMode === "solo") {
				const video = videoRefs.current.get(slot);
				const pos =
					session.lastLocalSec ?? video?.currentTime ?? getSoloOriginSec(track);
				if (pos < track.trimEndSec - 0.02 || settingsRef.current.loopPlayback) {
					resumePlaybackAudio();
					setSoloSlot(slot);
					setSoloNonce((n) => n + 1);
				}
			} else if (session.resumeMode === "all") {
				if (
					masterTimeRef.current < masterDuration - 0.02 ||
					settingsRef.current.loopPlayback
				) {
					resumePlaybackAudio();
					setIsPlayingAll(true);
					setPlayAllNonce((n) => n + 1);
				}
			} else {
				bumpPlayAllPrep();
			}
		},
		[bumpPlayAllPrep, isStudioBusy, masterDuration, resumePlaybackAudio],
	);

	const handleCalibrateSync = useCallback(() => {
		if (isStudioBusy || calibrationAbortRef.current) return;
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
			videoDeviceId: settingsRef.current.videoDeviceId,
			audioDeviceId: settingsRef.current.audioDeviceId,
			rawVocalMode: settingsRef.current.rawVocalMode,
			videoAspectRatio: settingsRef.current.videoAspectRatio,
			videoResolution: settingsRef.current.videoResolution,
			signal: controller.signal,
		})
			.then((latencyMs) => {
				if (controller.signal.aborted || !mountedRef.current) return;
				recordLatencySample(audioCtx);
				handleUpdateSettings({
					recordingLatencyMs: clampRecordingLatencyMs(latencyMs),
				});
			})
			.catch((err) => {
				if (
					controller.signal.aborted ||
					!mountedRef.current ||
					isAbortError(err)
				) {
					return;
				}
				setCalibrationError(toFriendlyMediaError(err));
			})
			.finally(() => {
				if (calibrationAbortRef.current === controller) {
					calibrationAbortRef.current = null;
				}
				if (mountedRef.current) {
					setIsCalibrating(false);
				}
			});
	}, [
		ensurePlaybackAudioContext,
		handleUpdateSettings,
		isStudioBusy,
		recordLatencySample,
		stopAllTransport,
	]);

	const handlePatchTrack = useCallback(
		(slot: SlotIndex, patch: TrackPatch) => {
			const current = tracksRef.current[slot];
			if (isStudioBusy || !current) return;
			editVersionRef.current++;
			setTracks((prev) => {
				const existing = prev[slot];
				if (!existing) return prev;
				const next: TrackSlots = [...prev];
				next[slot] = {
					...existing,
					...patch,
					trimEndSec:
						patch.trimEndSec !== undefined
							? clampTrimEnd(
									patch.trimEndSec,
									existing.durationSec,
									existing.trimStartSec,
								)
							: existing.trimEndSec,
					syncOffsetMs:
						patch.syncOffsetMs !== undefined
							? clampSyncOffsetMs(patch.syncOffsetMs)
							: existing.syncOffsetMs,
					volume:
						patch.volume !== undefined
							? clampUnit(patch.volume, 1)
							: existing.volume,
					effects: patch.effects
						? clampEffects(patch.effects)
						: existing.effects,
				};
				return next;
			});

			if (
				!isPlayingAll &&
				soloSlot === null &&
				(patch.syncOffsetMs !== undefined || patch.trimEndSec !== undefined)
			) {
				const trimStartSec = getTrackStartSec(current);
				const nextTrimEndSec =
					patch.trimEndSec !== undefined
						? clampTrimEnd(patch.trimEndSec, current.durationSec, trimStartSec)
						: current.trimEndSec;
				const nextSyncOffsetMs =
					patch.syncOffsetMs !== undefined
						? clampSyncOffsetMs(patch.syncOffsetMs)
						: current.syncOffsetMs;
				const video = videoRefs.current.get(slot);
				if (video) {
					let targetLocal: number | null = null;
					if (patch.syncOffsetMs !== undefined) {
						const localTime = getTrackVideoTime(
							masterTimeRef.current,
							nextSyncOffsetMs,
							trimStartSec,
						);
						targetLocal = Math.min(
							nextTrimEndSec,
							Math.max(trimStartSec, localTime),
						);
					} else if (video.currentTime > nextTrimEndSec + 0.02) {
						targetLocal = nextTrimEndSec;
					}
					if (targetLocal !== null) {
						if (seekVideoSafely(video, targetLocal, 0.02, true)) {
							bumpPlayAllPrep();
						}
						setPlayheads((prev) => {
							const nextHeads: PlayheadTuple = [...prev];
							nextHeads[slot] = targetLocal;
							return nextHeads;
						});
					}
				}
			}

			markDirty(true);
		},
		[bumpPlayAllPrep, isPlayingAll, isStudioBusy, markDirty, soloSlot],
	);

	const applyEffectsScopeToAll = useCallback(
		(slot: SlotIndex, scope: TrackEffectsScope) => {
			if (isStudioBusy) return;
			const current = tracksRef.current;
			const source = current[slot];
			if (!source || !hasDifferingSlotEffects(current, slot, scope)) return;
			const sharedEffects = clampEffects(source.effects);
			editVersionRef.current++;
			setTracks(
				(prev) =>
					prev.map((existing) =>
						existing
							? {
									...existing,
									effects: mergeEffectsScope(
										existing.effects,
										sharedEffects,
										scope,
									),
								}
							: null,
					) as TrackSlots,
			);
			markDirty(true);
		},
		[isStudioBusy, markDirty],
	);

	const handleApplyEffectsToAll = useCallback(
		(slot: SlotIndex) => applyEffectsScopeToAll(slot, "fx"),
		[applyEffectsScopeToAll],
	);

	const handleApplyEqToAll = useCallback(
		(slot: SlotIndex) => applyEffectsScopeToAll(slot, "eq"),
		[applyEffectsScopeToAll],
	);

	const handleDeleteSlot = useCallback(
		(slot: SlotIndex) => {
			if (isStudioBusy) return;
			const existing = tracksRef.current[slot];
			if (!existing) return;
			if (soloSlot === slot) setSoloSlot(null);
			if (scrubSessionRef.current?.slot === slot)
				scrubSessionRef.current = null;
			stopSlotBufferPlayback(slot);
			editVersionRef.current++;
			const next: TrackSlots = [...tracksRef.current];
			next[slot] = null;
			setTracks(next);
			setPlayheads((prev) => {
				const nextHeads: PlayheadTuple = [...prev];
				nextHeads[slot] = 0;
				return nextHeads;
			});
			markDirty(activeProjectIdRef.current !== null || next.some(Boolean));
		},
		[isStudioBusy, markDirty, soloSlot, stopSlotBufferPlayback],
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
		editVersionRef.current++;
		setTracks(EMPTY_TRACKS);
		masterTimeRef.current = 0;
		setMasterTime(0);
		setPlayheads(ZERO_PLAYHEADS);
		markDirty(activeProjectIdRef.current !== null);
	}, [isStudioBusy, markDirty, stopAllTransport]);

	const runProjectTask = useCallback(
		async (fallbackMessage: string, task: () => Promise<void>) => {
			if (projectBusyRef.current) return;
			projectBusyRef.current = true;
			setErrorMessage(null);
			setIsProjectBusy(true);
			try {
				await task();
			} catch (err) {
				if (mountedRef.current) {
					setErrorMessage(err instanceof Error ? err.message : fallbackMessage);
				}
			} finally {
				projectBusyRef.current = false;
				if (mountedRef.current) setIsProjectBusy(false);
			}
		},
		[],
	);

	const performSaveProject = useCallback(
		async (rawName: string, asNewProject: boolean): Promise<boolean> => {
			if (projectBusyRef.current) return false;
			if (!tracksRef.current.some(Boolean)) {
				setErrorMessage("Record at least one track before saving a recording.");
				return false;
			}
			projectBusyRef.current = true;
			setErrorMessage(null);
			setIsProjectBusy(true);
			try {
				const saveVersion = editVersionRef.current;
				const savedBlobs = tracksRef.current.map(
					(track) => track?.blob ?? null,
				);
				const targetId = asNewProject
					? undefined
					: (activeProjectIdRef.current ?? undefined);
				const { project, blobKeys } = await saveProject({
					id: targetId,
					name: rawName,
					settings: pickProjectSettings(settingsRef.current),
					tracks: tracksRef.current,
				});
				if (!mountedRef.current) return false;
				setTracks((prev) => {
					const next: TrackSlots = [...prev];
					for (const slot of SLOT_INDICES) {
						const track = next[slot];
						const blobKey = blobKeys[slot];
						if (track && blobKey && track.blob === savedBlobs[slot]) {
							next[slot] = { ...track, persistedBlobKey: blobKey };
						}
					}
					return next;
				});
				setActiveProject(
					project.id,
					project.name,
					editVersionRef.current !== saveVersion,
				);
				await refreshProjectsLibrary();
				return true;
			} catch (err) {
				if (mountedRef.current) {
					setErrorMessage(
						err instanceof Error ? err.message : "Failed to save recording.",
					);
				}
				return false;
			} finally {
				projectBusyRef.current = false;
				if (mountedRef.current) setIsProjectBusy(false);
			}
		},
		[refreshProjectsLibrary, setActiveProject],
	);

	const applyLoadedProject = useCallback(
		async (projectId: string) => {
			stopAllTransport();
			setErrorMessage(null);
			const { project, tracks: loaded } = await loadProject(projectId);
			if (!mountedRef.current) return;
			const nextTracks: TrackSlots = [null, null, null, null];
			const nextPlayheads: PlayheadTuple = [...ZERO_PLAYHEADS];
			for (const slot of SLOT_INDICES) {
				const item = loaded[slot];
				if (!item) continue;
				const trackItem: TrackItem = {
					...item,
					url: URL.createObjectURL(item.blob),
				};
				nextTracks[slot] = trackItem;
				nextPlayheads[slot] = getInitialTrackTime(trackItem);
			}
			editVersionRef.current++;
			masterTimeRef.current = 0;
			setMasterTime(0);
			setTracks(nextTracks);
			setPlayheads(nextPlayheads);
			setSettings({
				...globalSettingsRef.current,
				...project.settings,
			});
			setActiveProject(project.id, project.name, false);
			setSidebarOpen(false);
			await refreshProjectsLibrary();
		},
		[refreshProjectsLibrary, setActiveProject, stopAllTransport],
	);

	const executeLoadProject = useCallback(
		async (projectId: string) => {
			await runProjectTask("Failed to load saved recording.", () =>
				applyLoadedProject(projectId),
			);
		},
		[applyLoadedProject, runProjectTask],
	);

	const executeNewProject = useCallback(() => {
		stopAllTransport();
		setErrorMessage(null);
		editVersionRef.current++;
		setTracks(EMPTY_TRACKS);
		masterTimeRef.current = 0;
		setMasterTime(0);
		setPlayheads(ZERO_PLAYHEADS);
		setSettings(globalSettingsRef.current);
		setActiveProject(null, "", false);
		setSidebarOpen(false);
	}, [setActiveProject, stopAllTransport]);

	const handleSaveClick = useCallback(() => {
		if (isStudioBusy || !tracksRef.current.some(Boolean)) return;
		if (activeProjectIdRef.current !== null) {
			void performSaveProject(activeProjectNameRef.current, false);
			return;
		}
		setSaveModalMode("save");
	}, [isStudioBusy, performSaveProject]);

	const handleSaveAsClick = useCallback(() => {
		if (isStudioBusy || !tracksRef.current.some(Boolean)) return;
		setSaveModalMode("save-as");
	}, [isStudioBusy]);

	const handleConfirmSaveModal = useCallback(
		(name: string) => {
			if (projectBusyRef.current) return;
			const asNew = saveModalMode === "save-as";
			void performSaveProject(name, asNew).then(() => {
				if (mountedRef.current) setSaveModalMode(null);
			});
		},
		[performSaveProject, saveModalMode],
	);

	const handleRequestLoadProject = useCallback(
		(projectId: string) => {
			if (isStudioBusy) return;
			if (projectId === activeProjectIdRef.current && !isDirtyRef.current) {
				setSidebarOpen(false);
				return;
			}
			if (!isDirtyRef.current) {
				void executeLoadProject(projectId);
				return;
			}
			setPendingAction({ kind: "load", projectId });
		},
		[executeLoadProject, isStudioBusy],
	);

	const handleRequestNewProject = useCallback(() => {
		if (isStudioBusy) return;
		if (!isDirtyRef.current) {
			executeNewProject();
			return;
		}
		setPendingAction({ kind: "new" });
	}, [executeNewProject, isStudioBusy]);

	const runPendingAction = useCallback(
		(action: PendingWorkspaceAction) => {
			if (action.kind === "new") {
				executeNewProject();
			} else {
				void executeLoadProject(action.projectId);
			}
		},
		[executeLoadProject, executeNewProject],
	);

	const defaultSongName = `Song ${projects.length + 1}`;

	const handleConfirmUnsavedSave = useCallback(
		(name?: string) => {
			if (projectBusyRef.current) return;
			const action = pendingAction;
			if (!action) return;
			const targetName =
				activeProjectIdRef.current !== null
					? activeProjectNameRef.current
					: (name ?? defaultSongName);
			void performSaveProject(targetName, false).then((ok) => {
				if (!mountedRef.current) return;
				setPendingAction(null);
				if (ok) runPendingAction(action);
			});
		},
		[defaultSongName, pendingAction, performSaveProject, runPendingAction],
	);

	const handleDiscardUnsaved = useCallback(() => {
		const action = pendingAction;
		setPendingAction(null);
		if (action) runPendingAction(action);
	}, [pendingAction, runPendingAction]);

	const handleRenameProject = useCallback(
		(id: string, name: string) => {
			if (isStudioBusy) return;
			void runProjectTask("Failed to rename recording.", async () => {
				const updated = await renameProject(id, name);
				if (!mountedRef.current) return;
				if (id === activeProjectIdRef.current) {
					activeProjectNameRef.current = updated.name;
					setActiveProjectName(updated.name);
				}
				await refreshProjectsLibrary();
			});
		},
		[isStudioBusy, refreshProjectsLibrary, runProjectTask],
	);

	const handleDuplicateProject = useCallback(
		(id: string) => {
			if (isStudioBusy) return;
			void runProjectTask("Failed to duplicate recording.", async () => {
				await duplicateProject(id);
				await refreshProjectsLibrary();
			});
		},
		[isStudioBusy, refreshProjectsLibrary, runProjectTask],
	);

	const handleDeleteProject = useCallback(
		(id: string) => {
			if (isStudioBusy) return;
			void runProjectTask("Failed to delete recording.", async () => {
				await deleteProject(id);
				if (!mountedRef.current) return;
				if (id === activeProjectIdRef.current) {
					editVersionRef.current++;
					setTracks(
						(prev) =>
							prev.map((t) =>
								t ? { ...t, persistedBlobKey: undefined } : null,
							) as TrackSlots,
					);
					setActiveProject(null, "", tracksRef.current.some(Boolean));
				}
				await refreshProjectsLibrary();
			});
		},
		[isStudioBusy, refreshProjectsLibrary, runProjectTask, setActiveProject],
	);

	const handleExportProjectZip = useCallback(
		(id: string) => {
			if (isStudioBusy) return;
			void runProjectTask(
				"Failed to export .acapella.zip backup.",
				async () => {
					const { project, tracks: loaded } = await loadProject(id);
					const { blob, filename } = await exportProjectZip({
						name: project.name,
						settings: project.settings,
						tracks: loaded,
					});
					if (!mountedRef.current) return;
					downloadBlob(blob, filename);
				},
			);
		},
		[isStudioBusy, runProjectTask],
	);

	const handleImportProjectZip = useCallback(
		(file: File) => {
			if (isStudioBusy) return;
			void runProjectTask(
				"Failed to import .acapella.zip archive.",
				async () => {
					const imported = await importProjectZip(file);
					const { project } = await saveProject({
						name: imported.name,
						settings: imported.settings,
						tracks: imported.tracks,
					});
					if (!mountedRef.current) return;
					if (!isDirtyRef.current) {
						await applyLoadedProject(project.id);
					} else {
						await refreshProjectsLibrary();
					}
				},
			);
		},
		[applyLoadedProject, isStudioBusy, refreshProjectsLibrary, runProjectTask],
	);

	const startExport = useCallback(
		(kind: ExportKind) => {
			if (isStudioBusy || exportAbortRef.current) return;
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
				onProgress: (progress) => {
					if (!controller.signal.aborted && mountedRef.current) {
						setExportState({ kind, progress });
					}
				},
			})
				.then(({ blob, extension }) => {
					if (controller.signal.aborted || !mountedRef.current) return;
					downloadBlob(blob, `${filenamePrefix}.${extension}`);
				})
				.catch((err) => {
					if (
						controller.signal.aborted ||
						!mountedRef.current ||
						isAbortError(err)
					) {
						return;
					}
					setErrorMessage(err instanceof Error ? err.message : fallbackError);
				})
				.finally(() => {
					if (exportAbortRef.current === controller) {
						exportAbortRef.current = null;
					}
					if (mountedRef.current) {
						setExportState(null);
					}
				});
		},
		[isStudioBusy, recordedTracks.length, stopAllTransport],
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
		if (isProjectBusy) {
			return "Syncing recording...";
		}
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
		if (isAnyPlaybackPreparing) {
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
		isProjectBusy,
		isCalibrating,
		exportState,
		capture.phase,
		capture.slot,
		settings.overdubEnabled,
		referenceDurationSec,
		isAnyPlaybackPreparing,
		isPlayingAll,
		soloSlot,
		recordedTracks.length,
	]);

	const aspectEntry =
		VIDEO_ASPECT_RATIOS.find(
			(item) => item.value === settings.videoAspectRatio,
		) ?? VIDEO_ASPECT_RATIOS[0];
	const exportDimensions = getVideoDimensions(
		settings.videoAspectRatio,
		settings.videoResolution,
	);
	const zoomPercent = Math.round(settings.gridZoom * 100);
	const isCustomZoom = Math.abs(settings.gridZoom - DEFAULT_GRID_ZOOM) > 0.005;
	const stepZoom = (delta: number) => {
		handleUpdateSettings({
			gridZoom: clampGridZoom(settings.gridZoom + delta),
		});
	};

	const defaultSaveName =
		saveModalMode === "save-as" && activeProjectName
			? `${activeProjectName} (Copy)`
			: defaultSongName;
	const pendingTargetLabel =
		pendingAction?.kind === "new"
			? "start a new blank recording"
			: pendingAction?.kind === "load"
				? (() => {
						const target = projects.find(
							(p) => p.id === pendingAction.projectId,
						);
						return target ? `switch to "${target.name}"` : "switch recordings";
					})()
				: "";

	const estimatedLatencyMs = useMemo(
		() =>
			getEstimatedRecordingLatencyMs({
				reportedOutputMs: reportedLatencySample.outputMs,
				reportedInputMs: reportedLatencySample.inputMs,
				rawVocalMode: settings.rawVocalMode,
			}),
		[
			reportedLatencySample.inputMs,
			reportedLatencySample.outputMs,
			settings.rawVocalMode,
		],
	);

	return (
		<>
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
					isExporting={exportProgress !== null}
					isCalibrating={isCalibrating}
					isProjectBusy={isProjectBusy}
					calibrationError={calibrationError}
					estimatedLatencyMs={estimatedLatencyMs}
					onCalibrateSync={handleCalibrateSync}
					cameras={cameras}
					microphones={microphones}
					onRefreshDevices={refreshDevices}
					activeProjectName={activeProjectId ? activeProjectName : null}
					isDirty={isDirty}
				/>

				<div className="studio-body">
					<ProjectsSidebar
						open={sidebarOpen}
						projects={projects}
						activeProjectId={activeProjectId}
						activeProjectName={activeProjectName}
						isDirty={isDirty}
						recordedCount={recordedTracks.length}
						isBusy={isStudioBusy}
						errorMessage={errorMessage}
						storageEstimate={storageEstimate}
						onToggleOpen={() => setSidebarOpen((prev) => !prev)}
						onClose={() => setSidebarOpen(false)}
						onDismissError={() => setErrorMessage(null)}
						onNewProject={handleRequestNewProject}
						onSaveProject={handleSaveClick}
						onSaveAsProject={handleSaveAsClick}
						onLoadProject={handleRequestLoadProject}
						onRenameProject={handleRenameProject}
						onDuplicateProject={handleDuplicateProject}
						onDeleteProject={handleDeleteProject}
						onExportProjectZip={handleExportProjectZip}
						onImportProjectZip={handleImportProjectZip}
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
							{SLOT_INDICES.map((slot) => {
								const slotTrack = tracks[slot];
								return (
									<TrackTile
										key={slot}
										slot={slot}
										track={slotTrack}
										recordingPhase={
											capture.slot === slot ? capture.phase : "idle"
										}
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
										canApplyEffectsToAll={hasDifferingSlotEffects(
											tracks,
											slot,
											"fx",
										)}
										canApplyEqToAll={hasDifferingSlotEffects(
											tracks,
											slot,
											"eq",
										)}
										onStartRecord={handleStartRecord}
										onStopRecord={handleStopRecord}
										onCancelCountIn={abortCapture}
										onToggleSolo={handleToggleSolo}
										onSeekTrack={handleSeekTrack}
										onScrubStart={handleTrackScrubStart}
										onScrubEnd={handleTrackScrubEnd}
										onDelete={handleDeleteSlot}
										onDownload={handleDownloadSlot}
										onPatchTrack={handlePatchTrack}
										onApplyEffectsToAll={handleApplyEffectsToAll}
										onApplyEqToAll={handleApplyEqToAll}
										setRecordedVideoRef={setRecordedVideoRef}
										setLivePreviewRef={setLivePreviewRef}
										onVideoSeekStarted={bumpPlayAllPrep}
									/>
								);
							})}
						</div>

						<div className="stage-zoom">
							<div className="zoom-control" role="group" aria-label="Grid zoom">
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
								<button
									type="button"
									className={`zoom-reset-btn ${isCustomZoom ? "is-custom" : ""}`}
									onClick={() =>
										handleUpdateSettings({ gridZoom: DEFAULT_GRID_ZOOM })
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
							</div>
						</div>
					</main>
				</div>

				<TransportBar
					recordedCount={recordedTracks.length}
					hasUnsavedChanges={isDirty}
					isPlayingAll={isPlayingAll}
					isPreparingPlayAll={isPlayAllPreparing}
					isBusy={isStudioBusy}
					exportProgress={exportProgress}
					exportDimensions={exportDimensions}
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
					onExport={startExport}
					onCancelExport={handleCancelExport}
					onDismissError={() => setErrorMessage(null)}
				/>
			</div>

			<SaveProjectModal
				mode={saveModalMode}
				initialName={defaultSaveName}
				isBusy={isProjectBusy}
				onConfirm={handleConfirmSaveModal}
				onCancel={() => {
					if (!isProjectBusy) setSaveModalMode(null);
				}}
			/>

			<UnsavedChangesModal
				open={pendingAction !== null}
				targetLabel={pendingTargetLabel}
				needsProjectName={activeProjectId === null}
				defaultName={defaultSongName}
				recordedCount={recordedTracks.length}
				isBusy={isProjectBusy}
				onSaveAndContinue={handleConfirmUnsavedSave}
				onDiscardAndContinue={handleDiscardUnsaved}
				onCancel={() => {
					if (!isProjectBusy) setPendingAction(null);
				}}
			/>
		</>
	);
}

export default App;
