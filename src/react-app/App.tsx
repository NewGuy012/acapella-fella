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
	DEFAULT_EFFECTS,
	syncMediaElementFx,
} from "./lib/effects.ts";
import {
	type ExportKind,
	exportGridAudio,
	exportGridVideo,
} from "./lib/exporter.ts";
import {
	buildMediaConstraints,
	downloadBlob,
	extensionForMimeType,
	listMediaDevices,
	pickRecorderMimeType,
	resolveBlobDuration,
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
	clampSyncOffsetMs,
	clampTrimEnd,
	clampTrimStart,
	getBeatsPerBar,
	getMasterDuration,
	getTrackVideoTime,
} from "./lib/timeline.ts";
import {
	DEFAULT_SETTINGS,
	SLOT_ACCENTS,
	SLOT_INDICES,
	TIME_SIGNATURES,
	type SlotIndex,
	type StudioSettings,
	type TrackItem,
	type TrackPatch,
	type TrackRecord,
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
	phase: "idle" | "count-in" | "recording";
	countInRemaining: number;
	elapsedSec: number;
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
			return "No camera or microphone was detected. Connect a device or check Audio / Cam settings.";
		}
		if (error.name === "NotReadableError" || error.name === "TrackStartError") {
			return "Your camera or microphone is already in use by another app.";
		}
		if (
			error.name === "OverconstrainedError" ||
			error.name === "ConstraintNotSatisfiedError"
		) {
			return "The selected camera or microphone is unavailable. Check Audio / Cam settings.";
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
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	const tracksRef = useRef<TrackSlots>(EMPTY_TRACKS);
	const settingsRef = useRef<StudioSettings>(DEFAULT_SETTINGS);
	const videoRefs = useRef<Map<SlotIndex, HTMLVideoElement>>(new Map());
	const playbackAudioCtxRef = useRef<AudioContext | null>(null);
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
	const exportAbortRef = useRef<AbortController | null>(null);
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

	// Hydrate persisted recordings & studio settings from IndexedDB.
	useEffect(() => {
		let cancelled = false;
		void loadStudio()
			.then(({ tracks: savedTracks, settings: savedSettings }) => {
				if (cancelled) return;
				const nextSlots: TrackSlots = [null, null, null, null];
				for (const rec of savedTracks) {
					if (
						Number.isInteger(rec.id) &&
						rec.id >= 0 &&
						rec.id <= 3 &&
						rec.blob instanceof Blob
					) {
						const safeDuration = Math.max(0.1, rec.durationSec || 0.1);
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
							volume: Math.min(1, Math.max(0, rec.volume ?? 1)),
							muted: Boolean(rec.muted),
							syncOffsetMs: clampSyncOffsetMs(rec.syncOffsetMs ?? 0),
							mirrored: Boolean(rec.mirrored),
							effects: clampEffects(rec.effects),
							url: URL.createObjectURL(rec.blob),
						};
						nextSlots[rec.id] = normalized;
					}
				}
				setTracks(nextSlots);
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
					gridZoom:
						typeof savedSettings.gridZoom === "number"
							? clampGridZoom(savedSettings.gridZoom)
							: prev.gridZoom,
				}));
				setHydrated(true);
			})
			.catch(() => {
				if (!cancelled) setHydrated(true);
			});

		return () => {
			cancelled = true;
		};
	}, []);

	// Persist studio settings after initial hydration (debounced for smooth slider drags).
	useEffect(() => {
		if (!hydrated) return;
		const timer = setTimeout(() => {
			void saveSettings(settings).catch(() => undefined);
		}, 150);
		return () => clearTimeout(timer);
	}, [hydrated, settings]);

	// Keep mounted <video> audio volume, mute flags, and Web Audio FX synchronized with track state.
	useEffect(() => {
		for (const slot of SLOT_INDICES) {
			const track = tracks[slot];
			const video = videoRefs.current.get(slot);
			const slotFx = slotFxMapRef.current.get(slot);
			if (track && slotFx) {
				slotFx.fx.updateEffects(track.effects);
				slotFx.fx.setLevel(track.muted ? 0 : track.volume);
				if (video) {
					video.volume = 1;
					video.muted = false;
				}
			} else if (track && video) {
				video.volume = track.volume;
				video.muted = track.muted;
			}
		}
	}, [tracks]);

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
		const saveTimers = saveTimersRef.current;
		const pendingRecords = pendingSaveRecordsRef.current;
		return () => {
			sessionRef.current++;
			exportAbortRef.current?.abort();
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
			if (recorderRef.current && recorderRef.current.state !== "inactive") {
				recorderRef.current.stop();
			}
			stopMediaStream(liveStreamRef.current);
			metronomeRef.current?.dispose();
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

	// Sync a single or all recorded <video> elements to a target master timeline position.
	const syncVideosToMaster = useCallback(
		(
			targetMasterSec: number,
			shouldPlay: boolean,
			excludeSlot: SlotIndex | null = null,
			updatePlayheads = true,
		) => {
			const nextPlayheads: PlayheadTuple | null = updatePlayheads
				? [...ZERO_PLAYHEADS]
				: null;
			for (const slot of SLOT_INDICES) {
				const track = tracksRef.current[slot];
				const video = videoRefs.current.get(slot);
				if (!track || !video || slot === excludeSlot) continue;

				const localTime = getTrackVideoTime(
					targetMasterSec,
					track.syncOffsetMs,
				);

				if (localTime < 0) {
					if (!video.paused) video.pause();
					if (video.currentTime > 0.02) video.currentTime = 0;
					if (nextPlayheads) nextPlayheads[slot] = 0;
				} else if (localTime >= track.trimEndSec) {
					if (!video.paused) video.pause();
					if (Math.abs(video.currentTime - track.trimEndSec) > 0.05) {
						video.currentTime = track.trimEndSec;
					}
					if (nextPlayheads) nextPlayheads[slot] = track.trimEndSec;
				} else {
					if (shouldPlay) {
						if (video.paused) {
							if (Math.abs(video.currentTime - localTime) > 0.04) {
								video.currentTime = localTime;
							}
							void video.play().catch(() => undefined);
						} else if (Math.abs(video.currentTime - localTime) > 0.12) {
							video.currentTime = localTime;
						}
					} else {
						if (!video.paused) video.pause();
						if (Math.abs(video.currentTime - localTime) > 0.03) {
							video.currentTime = localTime;
						}
					}
					if (nextPlayheads) nextPlayheads[slot] = localTime;
				}
			}
			if (nextPlayheads) setPlayheads(nextPlayheads);
		},
		[],
	);

	const pauseAllVideos = useCallback(() => {
		for (const video of videoRefs.current.values()) {
			if (!video.paused) video.pause();
		}
	}, []);

	const stopAllTransport = useCallback(() => {
		setIsPlayingAll(false);
		setSoloSlot(null);
		setPracticeClickActive(false);
		metronomeRef.current?.stop();
		pauseAllVideos();
	}, [pauseAllVideos]);

	// Master Play All animation & drift-correction loop.
	useEffect(() => {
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

		playAnchorMsRef.current = performance.now() - startCursor * 1000;
		let lastUiMs = 0;
		let rafId = 0;

		const tick = (nowMs: number) => {
			const currentDuration = getMasterDuration(tracksRef.current);
			if (currentDuration <= 0) {
				pauseAllVideos();
				metronomeRef.current?.stop();
				setIsPlayingAll(false);
				return;
			}

			const elapsed = (nowMs - playAnchorMsRef.current) / 1000;
			if (elapsed >= currentDuration) {
				if (settingsRef.current.loopPlayback) {
					playAnchorMsRef.current = nowMs;
					masterTimeRef.current = 0;
					setMasterTime(0);
					syncVideosToMaster(0, true);
				} else {
					masterTimeRef.current = currentDuration;
					setMasterTime(currentDuration);
					syncVideosToMaster(currentDuration, false);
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
				syncVideosToMaster(elapsed, true, null, updateUi);
			}

			rafId = requestAnimationFrame(tick);
		};

		syncVideosToMaster(startCursor, true);
		rafId = requestAnimationFrame(tick);

		return () => {
			cancelAnimationFrame(rafId);
			pauseAllVideos();
			metronomeRef.current?.stop();
		};
	}, [isPlayingAll, pauseAllVideos, syncVideosToMaster]);

	// Individual Solo Playback loop enforcing end-trim & loop setting.
	useEffect(() => {
		if (soloSlot === null) return;

		const video = videoRefs.current.get(soloSlot);
		const track = tracksRef.current[soloSlot];
		if (!video || !track) {
			setSoloSlot(null);
			return;
		}

		if (video.currentTime >= track.trimEndSec - 0.02) {
			video.currentTime = 0;
		}
		void video.play().catch(() => undefined);

		let rafId = 0;
		let lastUiMs = 0;

		const tick = (nowMs: number) => {
			const latestTrack = tracksRef.current[soloSlot];
			if (!latestTrack) {
				setSoloSlot(null);
				return;
			}

			const current = video.currentTime;
			if (current >= latestTrack.trimEndSec) {
				if (settingsRef.current.loopPlayback) {
					video.currentTime = 0;
					void video.play().catch(() => undefined);
					setPlayheads((prev) => {
						const next: PlayheadTuple = [...prev];
						next[soloSlot] = 0;
						return next;
					});
				} else {
					video.pause();
					video.currentTime = latestTrack.trimEndSec;
					setPlayheads((prev) => {
						const next: PlayheadTuple = [...prev];
						next[soloSlot] = latestTrack.trimEndSec;
						return next;
					});
					metronomeRef.current?.stop();
					setSoloSlot(null);
					return;
				}
			} else if (nowMs - lastUiMs > 30) {
				lastUiMs = nowMs;
				setPlayheads((prev) => {
					const next: PlayheadTuple = [...prev];
					next[soloSlot] = current;
					return next;
				});
			}

			rafId = requestAnimationFrame(tick);
		};

		rafId = requestAnimationFrame(tick);

		return () => {
			cancelAnimationFrame(rafId);
			video.pause();
			metronomeRef.current?.stop();
		};
	}, [soloSlot]);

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

	// Start or stop playback click across Play All, Solo, and mid-playback toggles.
	const playbackTarget =
		capture.phase === "idle" && !practiceClickActive
			? isPlayingAll
				? "all"
				: soloSlot
			: null;

	useEffect(() => {
		if (playbackTarget === null) return;

		if (settings.metronomeDuringPlayback) {
			getMetronome().start({
				bpm: settingsRef.current.bpm,
				timeSignature: settingsRef.current.timeSignature,
				audible: true,
				countInBars: 0,
				onBeat: flashBeatLed,
			});
		} else {
			metronomeRef.current?.stop();
		}
	}, [
		playbackTarget,
		settings.metronomeDuringPlayback,
		flashBeatLed,
		getMetronome,
	]);

	const handleUpdateSettings = useCallback((patch: Partial<StudioSettings>) => {
		setSettings((prev) => ({ ...prev, ...patch }));
	}, []);

	const handleTapTempo = useCallback(() => {
		const now = performance.now();
		const recent = tapTimestampsRef.current.slice(-7);
		recent.push(now);
		tapTimestampsRef.current = recent;

		const bpm = calculateTapTempoBpm(recent);
		if (bpm !== null) {
			setSettings((prev) => ({ ...prev, bpm }));
		}
	}, []);

	const handleTogglePracticeClick = useCallback(() => {
		if (capture.phase !== "idle") return;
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
			countInBars: 0,
			onBeat: flashBeatLed,
		});
	}, [
		capture.phase,
		practiceClickActive,
		stopAllTransport,
		getMetronome,
		flashBeatLed,
	]);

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

	const setRecordedVideoRef = useCallback(
		(slot: SlotIndex, element: HTMLVideoElement | null) => {
			if (element) {
				videoRefs.current.set(slot, element);
			} else {
				videoRefs.current.delete(slot);
			}

			const track = tracksRef.current[slot];
			syncMediaElementFx({
				slot,
				element,
				audioCtx: element ? ensurePlaybackAudioContext() : null,
				sources: videoSourceMapRef.current,
				slotFx: slotFxMapRef.current,
				effects: track?.effects ?? DEFAULT_EFFECTS,
				volume: track?.volume ?? 1,
				muted: track?.muted ?? false,
			});
		},
		[ensurePlaybackAudioContext],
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
		if (recorderRef.current && recorderRef.current.state !== "inactive") {
			recorderRef.current.ondataavailable = null;
			recorderRef.current.onstop = null;
			recorderRef.current.onerror = null;
			try {
				recorderRef.current.stop();
			} catch {
				// Ignore recorder state errors while tearing down an aborted session.
			}
		}
		recorderRef.current = null;
		stopMediaStream(liveStreamRef.current);
		liveStreamRef.current = null;
		if (liveVideoElRef.current) {
			liveVideoElRef.current.srcObject = null;
		}
		pauseAllVideos();
		setCapture(IDLE_CAPTURE);
	}, [pauseAllVideos]);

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
			if (capture.phase !== "idle" || exportProgress !== null) return;
			setErrorMessage(null);
			stopAllTransport();
			resumePlaybackAudio();

			const sessionId = ++captureSessionRef.current;

			void (async () => {
				try {
					if (!navigator.mediaDevices?.getUserMedia) {
						throw new Error(
							"Media recording is not supported in this browser.",
						);
					}

					const stream = await navigator.mediaDevices.getUserMedia(
						buildMediaConstraints({
							videoDeviceId: settingsRef.current.videoDeviceId,
							audioDeviceId: settingsRef.current.audioDeviceId,
							rawVocalMode: settingsRef.current.rawVocalMode,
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

					const mimeChoice = pickRecorderMimeType();
					const recorder = mimeChoice.mimeType
						? new MediaRecorder(stream, { mimeType: mimeChoice.mimeType })
						: new MediaRecorder(stream);
					const chunks: BlobPart[] = [];
					let recordStartMs = 0;
					let overdubRaf = 0;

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
						pauseAllVideos();
						for (const video of videoRefs.current.values()) {
							video.currentTime = 0;
						}
						stopMediaStream(liveStreamRef.current);
						liveStreamRef.current = null;
						if (liveVideoElRef.current) {
							liveVideoElRef.current.srcObject = null;
						}
						recorderRef.current = null;

						if (captureSessionRef.current !== sessionId) return;

						const measuredSec =
							recordStartMs > 0
								? Math.max(0.2, (performance.now() - recordStartMs) / 1000)
								: 0.2;
						const blobType =
							recorder.mimeType || mimeChoice.mimeType || "video/webm";
						const blob = new Blob(chunks, { type: blobType });

						void resolveBlobDuration(blob, measuredSec).then((durationSec) => {
							if (captureSessionRef.current !== sessionId) return;
							const record: TrackRecord = {
								id: slot,
								blob,
								mimeType: blobType,
								durationSec,
								trimStartSec: 0,
								trimEndSec: durationSec,
								volume: 1,
								muted: false,
								syncOffsetMs: 0,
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
							setPlayheads(ZERO_PLAYHEADS);
							setCapture(IDLE_CAPTURE);

							void saveTrack(record).catch(() => {
								setErrorMessage(
									"Recorded video could not be saved to browser storage (quota may be full).",
								);
							});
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
						countInBars: 1,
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
						onCountInComplete: () => {
							if (captureSessionRef.current !== sessionId) return;
							try {
								if (stream.getTracks().every((t) => t.readyState === "ended")) {
									throw new Error(
										"Camera or microphone disconnected before recording started.",
									);
								}
								recorder.start(250);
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
								syncVideosToMaster(0, true, slot);
							}

							let lastUiMs = 0;
							const tickRecording = (nowMs: number) => {
								if (
									captureSessionRef.current !== sessionId ||
									recorder.state !== "recording"
								) {
									return;
								}
								const elapsed = (nowMs - recordStartMs) / 1000;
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
									syncVideosToMaster(elapsed, true, slot, updateUi);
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
			capture.phase,
			exportProgress,
			failCapture,
			flashBeatLed,
			getMetronome,
			pauseAllVideos,
			refreshDevices,
			resumePlaybackAudio,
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
			if (capture.phase !== "idle" || exportProgress !== null) return;
			if (!tracksRef.current[slot]) return;
			resumePlaybackAudio();
			setPracticeClickActive(false);
			setIsPlayingAll(false);
			setSoloSlot((prev) => (prev === slot ? null : slot));
		},
		[capture.phase, exportProgress, resumePlaybackAudio],
	);

	const handleTogglePlayAll = useCallback(() => {
		if (capture.phase !== "idle" || exportProgress !== null) return;
		if (recordedTracks.length === 0) return;
		resumePlaybackAudio();
		setPracticeClickActive(false);
		setSoloSlot(null);
		setIsPlayingAll((prev) => !prev);
	}, [
		capture.phase,
		exportProgress,
		recordedTracks.length,
		resumePlaybackAudio,
	]);

	const handleRestart = useCallback(() => {
		if (capture.phase !== "idle" || exportProgress !== null) return;
		setSoloSlot(null);
		playAnchorMsRef.current = performance.now();
		masterTimeRef.current = 0;
		setMasterTime(0);
		syncVideosToMaster(0, isPlayingAll);
	}, [capture.phase, exportProgress, isPlayingAll, syncVideosToMaster]);

	const handleSeek = useCallback(
		(timeSec: number) => {
			if (capture.phase !== "idle" || exportProgress !== null) return;
			const clamped = Math.min(masterDuration, Math.max(0, timeSec));
			masterTimeRef.current = clamped;
			setMasterTime(clamped);
			if (isPlayingAll) {
				// Pause Play All on scrub so the timeline stays at the scrubbed position.
				setIsPlayingAll(false);
			}
			setSoloSlot(null);
			syncVideosToMaster(clamped, false);
		},
		[
			capture.phase,
			exportProgress,
			isPlayingAll,
			masterDuration,
			syncVideosToMaster,
		],
	);

	const handlePatchTrack = useCallback((slot: SlotIndex, patch: TrackPatch) => {
		pendingSaveSlotsRef.current.add(slot);
		setTracks((prev) => {
			const existing = prev[slot];
			if (!existing) return prev;
			const next: TrackSlots = [...prev];
			next[slot] = {
				...existing,
				...patch,
				effects: patch.effects ? clampEffects(patch.effects) : existing.effects,
			};
			return next;
		});
	}, []);

	const handleDeleteSlot = useCallback(
		(slot: SlotIndex) => {
			if (capture.phase !== "idle" || exportProgress !== null) return;
			if (soloSlot === slot) setSoloSlot(null);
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
		[cancelPendingSave, capture.phase, exportProgress, soloSlot],
	);

	const handleDownloadSlot = useCallback((slot: SlotIndex) => {
		const track = tracksRef.current[slot];
		if (!track) return;
		const ext = extensionForMimeType(track.mimeType);
		const partName = SLOT_ACCENTS[slot].label.toLowerCase();
		downloadBlob(track.blob, `acapella-fella-${partName}.${ext}`);
	}, []);

	const handleClearAll = useCallback(() => {
		if (capture.phase !== "idle" || exportProgress !== null) return;
		stopAllTransport();
		cancelPendingSave();
		setTracks(EMPTY_TRACKS);
		masterTimeRef.current = 0;
		setMasterTime(0);
		setPlayheads(ZERO_PLAYHEADS);
		void clearTracks().catch(() => undefined);
	}, [cancelPendingSave, capture.phase, exportProgress, stopAllTransport]);

	const startExport = useCallback(
		(kind: ExportKind) => {
			if (capture.phase !== "idle" || exportProgress !== null) return;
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
		[capture.phase, exportProgress, recordedTracks.length, stopAllTransport],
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
		if (exportState !== null) {
			const label =
				exportState.kind === "audio"
					? "Rendering audio mix"
					: "Rendering 2x2 video";
			return `${label} (${Math.round(exportState.progress * 100)}%)...`;
		}
		if (capture.phase === "count-in") {
			return `Count-in: ${SLOT_ACCENTS[capture.slot ?? 0].label}...`;
		}
		if (capture.phase === "recording") {
			return `Recording ${SLOT_ACCENTS[capture.slot ?? 0].label}${settings.overdubEnabled && referenceDurationSec > 0 ? " + Overdub" : ""}`;
		}
		if (isPlayingAll) {
			return `Playing all (${recordedTracks.length}/4)`;
		}
		if (soloSlot !== null) {
			return `Solo: ${SLOT_ACCENTS[soloSlot].label}`;
		}
		return `${recordedTracks.length}/4 tracks ready`;
	}, [
		exportState,
		capture.phase,
		capture.slot,
		settings.overdubEnabled,
		referenceDurationSec,
		isPlayingAll,
		soloSlot,
		recordedTracks.length,
	]);

	const isBusyRecording = capture.phase !== "idle";
	const disableTileActions = isBusyRecording || exportProgress !== null;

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
					style={{ "--grid-zoom": settings.gridZoom } as CSSProperties}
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
							disableActions={disableTileActions}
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
				isBusyRecording={disableTileActions}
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
