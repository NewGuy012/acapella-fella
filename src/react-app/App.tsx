import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import { HeaderBar } from "./components/HeaderBar.tsx";
import { TrackTile } from "./components/TrackTile.tsx";
import { TransportBar } from "./components/TransportBar.tsx";
import {
	clampEffects,
	createTrackFxChain,
	DEFAULT_EFFECTS,
	type TrackFxNodeGraph,
} from "./lib/effects.ts";
import { exportGridVideo } from "./lib/exporter.ts";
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
	clampSyncOffsetMs,
	clampTrimEnd,
	getBeatsPerBar,
	getMasterDuration,
	getTrackVideoTime,
} from "./lib/timeline.ts";
import {
	DEFAULT_SETTINGS,
	SLOT_ACCENTS,
	SLOT_INDICES,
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

	const [exportProgress, setExportProgress] = useState<number | null>(null);
	const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
	const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	const tracksRef = useRef<TrackSlots>(EMPTY_TRACKS);
	const settingsRef = useRef<StudioSettings>(DEFAULT_SETTINGS);
	const videoRefs = useRef<Map<SlotIndex, HTMLVideoElement>>(new Map());
	const playbackAudioCtxRef = useRef<AudioContext | null>(null);
	const videoFxMapRef = useRef<
		WeakMap<
			HTMLVideoElement,
			{ source: MediaElementAudioSourceNode; fx: TrackFxNodeGraph }
		>
	>(new WeakMap());
	const slotFxMapRef = useRef<Map<SlotIndex, TrackFxNodeGraph>>(new Map());
	const liveVideoElRef = useRef<HTMLVideoElement | null>(null);
	const liveStreamRef = useRef<MediaStream | null>(null);
	const recorderRef = useRef<MediaRecorder | null>(null);
	const captureSessionRef = useRef(0);
	const metronomeRef = useRef<MetronomeEngine | null>(null);
	const beatFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const tapTimestampsRef = useRef<number[]>([]);
	const masterTimeRef = useRef(0);
	const exportAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		tracksRef.current = tracks;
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
					if (rec.id >= 0 && rec.id <= 3 && rec.blob instanceof Blob) {
						const safeDuration = Math.max(0.1, rec.durationSec || 0.1);
						const normalized: TrackItem = {
							...rec,
							durationSec: safeDuration,
							trimEndSec: clampTrimEnd(rec.trimEndSec, safeDuration),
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
				if (cancelled) {
					revokeTrackUrls(nextSlots);
					return;
				}
				setTracks(nextSlots);
				setSettings((prev) => ({
					...prev,
					...savedSettings,
					bpm: clampBpm(savedSettings.bpm ?? prev.bpm),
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

	// Persist studio settings after initial hydration.
	useEffect(() => {
		if (!hydrated) return;
		void saveSettings(settings).catch(() => undefined);
	}, [hydrated, settings]);

	// Keep mounted <video> audio volume, mute flags, and Web Audio FX synchronized with track state.
	useEffect(() => {
		for (const slot of SLOT_INDICES) {
			const track = tracks[slot];
			const video = videoRefs.current.get(slot);
			const fx = slotFxMapRef.current.get(slot);
			if (track && fx) {
				fx.updateEffects(track.effects);
				fx.setLevel(track.muted ? 0 : track.volume);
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
		return () => {
			sessionRef.current++;
			exportAbortRef.current?.abort();
			if (beatFlashTimerRef.current !== null) {
				clearTimeout(beatFlashTimerRef.current);
			}
			if (recorderRef.current && recorderRef.current.state !== "inactive") {
				recorderRef.current.stop();
			}
			stopMediaStream(liveStreamRef.current);
			metronomeRef.current?.dispose();
			for (const fx of slotFxMap.values()) {
				fx.dispose();
			}
			slotFxMap.clear();
			if (playbackAudioCtxRef.current) {
				void playbackAudioCtxRef.current.close();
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
	const masterDuration = useMemo(
		() => getMasterDuration(recordedTracks),
		[recordedTracks],
	);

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
		) => {
			const nextPlayheads: PlayheadTuple = [...ZERO_PLAYHEADS];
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
					nextPlayheads[slot] = 0;
				} else if (localTime >= track.trimEndSec) {
					if (!video.paused) video.pause();
					if (Math.abs(video.currentTime - track.trimEndSec) > 0.05) {
						video.currentTime = track.trimEndSec;
					}
					nextPlayheads[slot] = track.trimEndSec;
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
					nextPlayheads[slot] = localTime;
				}
			}
			setPlayheads(nextPlayheads);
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

		const totalDuration = getMasterDuration(
			tracksRef.current.filter((t): t is TrackItem => t !== null),
		);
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

		let anchorMs = performance.now() - startCursor * 1000;
		let lastUiMs = 0;
		let rafId = 0;

		if (settingsRef.current.metronomeDuringPlayback) {
			getMetronome().start({
				bpm: settingsRef.current.bpm,
				timeSignature: settingsRef.current.timeSignature,
				audible: true,
				countInBars: 0,
				onBeat: flashBeatLed,
			});
		}

		const tick = (nowMs: number) => {
			const currentDuration = getMasterDuration(
				tracksRef.current.filter((t): t is TrackItem => t !== null),
			);
			if (currentDuration <= 0) {
				pauseAllVideos();
				metronomeRef.current?.stop();
				setIsPlayingAll(false);
				return;
			}

			const elapsed = (nowMs - anchorMs) / 1000;
			if (elapsed >= currentDuration) {
				if (settingsRef.current.loopPlayback) {
					anchorMs = nowMs;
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
				syncVideosToMaster(elapsed, true);
				if (nowMs - lastUiMs > 30) {
					lastUiMs = nowMs;
					setMasterTime(elapsed);
				}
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
	}, [
		isPlayingAll,
		flashBeatLed,
		getMetronome,
		pauseAllVideos,
		syncVideosToMaster,
	]);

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

		if (settingsRef.current.metronomeDuringPlayback) {
			getMetronome().start({
				bpm: settingsRef.current.bpm,
				timeSignature: settingsRef.current.timeSignature,
				audible: true,
				countInBars: 0,
				onBeat: flashBeatLed,
			});
		}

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
	}, [soloSlot, flashBeatLed, getMetronome]);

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

	// Start or stop playback click if user toggles "Play Click" mid-playback.
	useEffect(() => {
		if (capture.phase !== "idle" || practiceClickActive) return;
		if (!isPlayingAll && soloSlot === null) return;

		if (settings.metronomeDuringPlayback) {
			getMetronome().start({
				bpm: settings.bpm,
				timeSignature: settings.timeSignature,
				audible: true,
				countInBars: 0,
				onBeat: flashBeatLed,
			});
		} else {
			metronomeRef.current?.stop();
		}
	}, [
		settings.metronomeDuringPlayback,
		settings.bpm,
		settings.timeSignature,
		capture.phase,
		practiceClickActive,
		isPlayingAll,
		soloSlot,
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
			playbackAudioCtxRef.current = new AudioContext();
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
				const track = tracksRef.current[slot];
				const ctx = ensurePlaybackAudioContext();
				if (ctx) {
					element.volume = 1;
					element.muted = false;
					const existing = videoFxMapRef.current.get(element);
					const prevSlotFx = slotFxMapRef.current.get(slot);
					if (prevSlotFx && prevSlotFx !== existing?.fx) {
						prevSlotFx.dispose();
					}
					if (existing) {
						slotFxMapRef.current.set(slot, existing.fx);
						if (track) {
							existing.fx.updateEffects(track.effects);
							existing.fx.setLevel(track.muted ? 0 : track.volume);
						}
					} else {
						const source = ctx.createMediaElementSource(element);
						const fx = createTrackFxChain(
							ctx,
							source,
							ctx.destination,
							track?.effects ?? DEFAULT_EFFECTS,
							track ? (track.muted ? 0 : track.volume) : 1,
						);
						videoFxMapRef.current.set(element, { source, fx });
						slotFxMapRef.current.set(slot, fx);
					}
				} else if (track) {
					element.volume = track.volume;
					element.muted = track.muted;
				}
			} else {
				const fx = slotFxMapRef.current.get(slot);
				if (fx) {
					fx.dispose();
					slotFxMapRef.current.delete(slot);
				}
				const prevEl = videoRefs.current.get(slot);
				if (prevEl) {
					videoFxMapRef.current.delete(prevEl);
				}
				videoRefs.current.delete(slot);
			}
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
			recorderRef.current.stop();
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
								trimEndSec: durationSec,
								volume: 1,
								muted: false,
								syncOffsetMs: 0,
								mirrored: settingsRef.current.mirrorPreview,
								effects: { ...DEFAULT_EFFECTS },
								createdAt: Date.now(),
							};

							const nextItem: TrackItem = {
								...record,
								url: URL.createObjectURL(blob),
							};

							setTracks((prev) => {
								const next: TrackSlots = [...prev];
								const old = next[slot];
								if (old) URL.revokeObjectURL(old.url);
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
							recordStartMs = performance.now();
							recorder.start(250);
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
								if (shouldOverdub) {
									syncVideosToMaster(elapsed, true, slot);
								}
								if (nowMs - lastUiMs > 40) {
									lastUiMs = nowMs;
									setCapture((prev) =>
										prev.phase === "recording"
											? { ...prev, elapsedSec: elapsed }
											: prev,
									);
								}
								overdubRaf = requestAnimationFrame(tickRecording);
							};

							overdubRaf = requestAnimationFrame(tickRecording);
						},
					});
				} catch (err) {
					if (captureSessionRef.current === sessionId) {
						stopMediaStream(liveStreamRef.current);
						liveStreamRef.current = null;
						setCapture(IDLE_CAPTURE);
						setErrorMessage(toFriendlyMediaError(err));
					}
				}
			})();
		},
		[
			capture.phase,
			exportProgress,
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
				// Restart play loop cleanly from the new cursor by toggling state?
				// Easier: pause Play All on scrub or keep paused at scrubbed frame so anchor stays exact.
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
		setTracks((prev) => {
			const existing = prev[slot];
			if (!existing) return prev;
			const updated: TrackItem = {
				...existing,
				...patch,
				effects: patch.effects ? clampEffects(patch.effects) : existing.effects,
			};
			const next: TrackSlots = [...prev];
			next[slot] = updated;

			const { url: _unusedUrl, ...recordOnly } = updated;
			void saveTrack(recordOnly).catch(() => undefined);
			return next;
		});
	}, []);

	const handleDeleteSlot = useCallback(
		(slot: SlotIndex) => {
			if (capture.phase !== "idle" || exportProgress !== null) return;
			if (soloSlot === slot) setSoloSlot(null);
			setTracks((prev) => {
				const existing = prev[slot];
				if (!existing) return prev;
				URL.revokeObjectURL(existing.url);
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
		[capture.phase, exportProgress, soloSlot],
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
		setTracks((prev) => {
			revokeTrackUrls(prev);
			return EMPTY_TRACKS;
		});
		masterTimeRef.current = 0;
		setMasterTime(0);
		setPlayheads(ZERO_PLAYHEADS);
		void clearTracks().catch(() => undefined);
	}, [capture.phase, exportProgress, stopAllTransport]);

	const handleExportGrid = useCallback(() => {
		if (capture.phase !== "idle" || exportProgress !== null) return;
		if (recordedTracks.length === 0) return;

		stopAllTransport();
		setErrorMessage(null);
		const controller = new AbortController();
		exportAbortRef.current = controller;
		setExportProgress(0);

		void exportGridVideo({
			tracks: tracksRef.current,
			signal: controller.signal,
			onProgress: (progress) => setExportProgress(progress),
		})
			.then(({ blob, extension }) => {
				downloadBlob(blob, `acapella-fella-grid.${extension}`);
			})
			.catch((err) => {
				if (err instanceof DOMException && err.name === "AbortError") return;
				setErrorMessage(
					err instanceof Error ? err.message : "Failed to export 2x2 video.",
				);
			})
			.finally(() => {
				exportAbortRef.current = null;
				setExportProgress(null);
			});
	}, [capture.phase, exportProgress, recordedTracks.length, stopAllTransport]);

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
		if (exportProgress !== null) {
			return `Rendering 2x2 video (${Math.round(exportProgress * 100)}%)...`;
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
		exportProgress,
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
				onExportGrid={handleExportGrid}
				onCancelExport={handleCancelExport}
				onClearAll={handleClearAll}
				cameras={cameras}
				microphones={microphones}
				onRefreshDevices={refreshDevices}
			/>

			<main className="stage-main">
				<div className="video-grid">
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
				onDismissError={() => setErrorMessage(null)}
			/>
		</div>
	);
}

export default App;
