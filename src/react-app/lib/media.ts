import { clampRecordingLatencyMs } from "./timeline.ts";
import {
	getVideoDimensions,
	type VideoAspectRatio,
	type VideoResolution,
} from "./types.ts";

interface RecorderMimeChoice {
	mimeType: string;
	extension: string;
}

const MIME_CANDIDATES: readonly RecorderMimeChoice[] = [
	{ mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
	{ mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
	{ mimeType: "video/webm", extension: "webm" },
	{ mimeType: "video/mp4;codecs=avc1,mp4a.40.2", extension: "mp4" },
	{ mimeType: "video/mp4", extension: "mp4" },
];

const AUDIO_MIME_CANDIDATES: readonly string[] = [
	"audio/webm;codecs=opus",
	"audio/webm",
	"audio/mp4",
];

function getDefaultMimeChecker(): ((mimeType: string) => boolean) | null {
	return typeof MediaRecorder !== "undefined" &&
		typeof MediaRecorder.isTypeSupported === "function"
		? (mime: string) => MediaRecorder.isTypeSupported(mime)
		: null;
}

/** Picks the best MediaRecorder MIME type supported by the current browser. */
export function pickRecorderMimeType(
	isTypeSupported?: (mimeType: string) => boolean,
): RecorderMimeChoice {
	const checker = isTypeSupported ?? getDefaultMimeChecker();
	if (checker) {
		for (const candidate of MIME_CANDIDATES) {
			if (checker(candidate.mimeType)) return candidate;
		}
	}

	return { mimeType: "", extension: "webm" };
}

/** Returns the file extension matching a recorded MIME type. */
export function extensionForMimeType(mimeType: string): string {
	return mimeType.toLowerCase().includes("mp4") ? "mp4" : "webm";
}

/** Builds camera and microphone constraints tuned for vocal recording. */
export function buildMediaConstraints(options: {
	videoDeviceId?: string;
	audioDeviceId?: string;
	rawVocalMode: boolean;
	videoAspectRatio?: VideoAspectRatio;
	videoResolution?: VideoResolution;
}): MediaStreamConstraints {
	const { width, height } = getVideoDimensions(
		options.videoAspectRatio,
		options.videoResolution,
	);
	const video: MediaTrackConstraints = {
		width: { ideal: width },
		height: { ideal: height },
		...(options.videoDeviceId
			? { deviceId: { ideal: options.videoDeviceId } }
			: { facingMode: "user" }),
	};

	const processing = !options.rawVocalMode;
	const audio: MediaTrackConstraints = {
		echoCancellation: processing,
		noiseSuppression: processing,
		autoGainControl: processing,
		...(options.audioDeviceId
			? { deviceId: { ideal: options.audioDeviceId } }
			: {}),
	};

	return { video, audio };
}

/** Lists available video and audio input devices. */
export async function listMediaDevices(): Promise<{
	cameras: MediaDeviceInfo[];
	microphones: MediaDeviceInfo[];
}> {
	if (!navigator.mediaDevices?.enumerateDevices) {
		return { cameras: [], microphones: [] };
	}
	const devices = await navigator.mediaDevices.enumerateDevices();
	return {
		cameras: devices.filter(
			(device) => device.kind === "videoinput" && Boolean(device.deviceId),
		),
		microphones: devices.filter(
			(device) => device.kind === "audioinput" && Boolean(device.deviceId),
		),
	};
}

/** Resolves finite clip duration, falling back to wall-clock duration when WebM headers omit it. */
export function resolveBlobDuration(
	blob: Blob,
	fallbackDurationSec: number,
): Promise<number> {
	const safeFallback = Math.max(0.1, fallbackDurationSec);
	if (typeof document === "undefined") {
		return Promise.resolve(safeFallback);
	}

	return new Promise((resolve) => {
		const url = URL.createObjectURL(blob);
		const video = document.createElement("video");
		video.preload = "metadata";
		video.muted = true;

		let settled = false;
		const finish = (durationSec: number) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutId);
			video.onloadedmetadata = null;
			video.onerror = null;
			video.removeAttribute("src");
			video.load();
			URL.revokeObjectURL(url);
			resolve(durationSec);
		};

		const timeoutId = setTimeout(() => finish(safeFallback), 1500);

		video.onloadedmetadata = () => {
			const metaDuration = video.duration;
			finish(
				Number.isFinite(metaDuration) && metaDuration > 0
					? metaDuration
					: safeFallback,
			);
		};

		video.onerror = () => finish(safeFallback);
		video.src = url;
	});
}

const RAW_VOCAL_LATENCY_FLOOR_MS = 60;
const PROCESSED_VOCAL_LATENCY_FLOOR_MS = 90;

/** Returns browser-reported audio pipeline latency (baseLatency + outputLatency) in milliseconds. */
export function getReportedAudioLatencyMs(
	audioCtx: Pick<AudioContext, "baseLatency" | "outputLatency"> | null,
): number {
	if (!audioCtx) return 0;
	const base =
		typeof audioCtx.baseLatency === "number" &&
		Number.isFinite(audioCtx.baseLatency)
			? Math.max(0, audioCtx.baseLatency)
			: 0;
	const output =
		typeof audioCtx.outputLatency === "number" &&
		Number.isFinite(audioCtx.outputLatency)
			? Math.max(0, audioCtx.outputLatency)
			: 0;
	return clampRecordingLatencyMs((base + output) * 1000);
}

/** Returns browser-reported microphone input latency (MediaTrackSettings.latency) in milliseconds when exposed. */
export function getReportedInputLatencyMs(
	track:
		| {
				getSettings?: () => MediaTrackSettings & { latency?: number };
		  }
		| null
		| undefined,
): number {
	if (!track?.getSettings) return 0;
	const latencySec = track.getSettings().latency;
	if (typeof latencySec !== "number" || !Number.isFinite(latencySec)) {
		return 0;
	}
	return clampRecordingLatencyMs(Math.max(0, latencySec) * 1000);
}

/** Estimates round-trip recording latency (ms) from browser audio output/input APIs plus a conservative baseline floor. */
export function getEstimatedRecordingLatencyMs(options: {
	reportedOutputMs?: number;
	reportedInputMs?: number;
	rawVocalMode: boolean;
}): number {
	const outMs =
		typeof options.reportedOutputMs === "number" &&
		Number.isFinite(options.reportedOutputMs)
			? Math.max(0, options.reportedOutputMs)
			: 0;
	const inMs =
		typeof options.reportedInputMs === "number" &&
		Number.isFinite(options.reportedInputMs)
			? Math.max(0, options.reportedInputMs)
			: 0;
	const floorMs = options.rawVocalMode
		? RAW_VOCAL_LATENCY_FLOOR_MS
		: PROCESSED_VOCAL_LATENCY_FLOOR_MS;
	return clampRecordingLatencyMs(Math.max(floorMs, outMs + inMs));
}

/** Detects median round-trip click latency (ms) from a decoded acoustic calibration buffer. */
export function detectCalibrationLatencyMs(
	buffer: Pick<
		AudioBuffer,
		"numberOfChannels" | "length" | "sampleRate" | "getChannelData"
	>,
	expectedPulseTimesSec: readonly number[],
): number | null {
	const { numberOfChannels, length, sampleRate } = buffer;
	if (
		numberOfChannels <= 0 ||
		length <= 0 ||
		!Number.isFinite(sampleRate) ||
		sampleRate <= 0 ||
		expectedPulseTimesSec.length === 0
	) {
		return null;
	}

	const channels = Array.from({ length: numberOfChannels }, (_, ch) =>
		buffer.getChannelData(ch),
	);
	const samplePeakAt = (idx: number): number => {
		let peak = 0;
		for (const ch of channels) {
			const mag = Math.abs(ch[idx] ?? 0);
			if (mag > peak) peak = mag;
		}
		return peak;
	};

	const firstPulse = expectedPulseTimesSec[0] ?? 0;
	const noiseStart = Math.min(length, Math.floor(sampleRate * 0.02));
	const noiseEnd = Math.min(
		length,
		Math.floor(sampleRate * Math.min(0.35, Math.max(0.05, firstPulse * 0.6))),
	);
	let noisePeak = 0;
	for (let i = noiseStart; i < noiseEnd; i++) {
		const mag = samplePeakAt(i);
		if (mag > noisePeak) noisePeak = mag;
	}

	const threshold = Math.max(0.02, noisePeak * 3);
	const searchWindowSamples = Math.floor(sampleRate * 0.8);
	const detections: number[] = [];

	for (let p = 0; p < expectedPulseTimesSec.length; p++) {
		const pulseSec = expectedPulseTimesSec[p];
		const nextPulseSec = expectedPulseTimesSec[p + 1];
		const startIdx = Math.max(0, Math.floor(pulseSec * sampleRate));
		const windowEnd =
			nextPulseSec !== undefined && nextPulseSec > pulseSec
				? Math.min(
						startIdx + searchWindowSamples,
						Math.floor(nextPulseSec * sampleRate),
					)
				: startIdx + searchWindowSamples;
		const endIdx = Math.min(length, windowEnd);
		if (startIdx >= endIdx) continue;

		let localPeak = 0;
		let peakIdx = startIdx;
		for (let i = startIdx; i < endIdx; i++) {
			const mag = samplePeakAt(i);
			if (mag > localPeak) {
				localPeak = mag;
				peakIdx = i;
			}
		}

		if (localPeak < threshold) continue;

		const onsetThreshold = Math.max(threshold, localPeak * 0.5);
		let onsetIdx = peakIdx;
		for (let i = startIdx; i <= peakIdx; i++) {
			if (samplePeakAt(i) >= onsetThreshold) {
				onsetIdx = i;
				break;
			}
		}

		detections.push(((onsetIdx - startIdx) / sampleRate) * 1000);
	}

	const minRequired = Math.min(2, expectedPulseTimesSec.length);
	if (detections.length < minRequired) return null;

	detections.sort((a, b) => a - b);
	const mid = Math.floor(detections.length / 2);
	const median =
		detections.length % 2 === 1
			? detections[mid]
			: (detections[mid - 1] + detections[mid]) / 2;
	return clampRecordingLatencyMs(median);
}

function pickAudioRecorderMimeType(): string {
	const checker = getDefaultMimeChecker();
	return checker
		? (AUDIO_MIME_CANDIDATES.find((candidate) => checker(candidate)) ?? "")
		: "";
}

const CALIBRATION_TIMEOUT_MS = 6000;

/** Creates a standard AbortError DOMException. */
export function createAbortError(message: string): DOMException {
	return new DOMException(message, "AbortError");
}

/** Returns true when an error is a standard AbortError DOMException. */
export function isAbortError(error: unknown): boolean {
	return error instanceof DOMException && error.name === "AbortError";
}

/** Runs an acoustic loopback click test through MediaRecorder to measure speaker+mic+encoder latency. */
export async function runSyncCalibration(options: {
	audioCtx: AudioContext;
	videoDeviceId?: string;
	audioDeviceId?: string;
	rawVocalMode: boolean;
	videoAspectRatio?: VideoAspectRatio;
	videoResolution?: VideoResolution;
	signal?: AbortSignal;
}): Promise<number> {
	const {
		audioCtx,
		videoDeviceId,
		audioDeviceId,
		rawVocalMode,
		videoAspectRatio,
		videoResolution,
		signal,
	} = options;
	if (signal?.aborted) {
		throw createAbortError("Calibration cancelled");
	}
	if (!navigator.mediaDevices?.getUserMedia) {
		throw new Error("Microphone recording is not supported in this browser.");
	}
	if (typeof MediaRecorder === "undefined") {
		throw new Error("MediaRecorder is not supported in this browser.");
	}
	if (audioCtx.state === "suspended") {
		await raceWithTimeout(
			audioCtx.resume().catch(() => undefined),
			PLAYBACK_READY_TIMEOUT_MS,
			undefined,
			signal,
		);
	}
	if (audioCtx.state !== "running") {
		throw new Error(
			"Audio engine could not start for sync calibration. Click Calibrate Sync again while this tab is active.",
		);
	}

	const constraints = buildMediaConstraints({
		videoDeviceId,
		audioDeviceId,
		rawVocalMode,
		videoAspectRatio,
		videoResolution,
	});
	// Match real video+audio MediaRecorder muxing when camera is available; fall back to audio-only otherwise.
	let stream: MediaStream;
	try {
		stream = await navigator.mediaDevices.getUserMedia(constraints);
	} catch (err) {
		const isPermissionError =
			err instanceof DOMException &&
			(err.name === "NotAllowedError" ||
				err.name === "PermissionDeniedError" ||
				err.name === "SecurityError");
		if (signal?.aborted || isAbortError(err) || isPermissionError) throw err;
		stream = await navigator.mediaDevices.getUserMedia({
			audio: constraints.audio,
		});
	}

	try {
		if (signal?.aborted) {
			throw createAbortError("Calibration cancelled");
		}
		const hasVideo = (stream.getVideoTracks?.().length ?? 0) > 0;
		const mimeType = hasVideo
			? pickRecorderMimeType().mimeType
			: pickAudioRecorderMimeType();
		const fallbackBlobType = hasVideo ? "video/webm" : "audio/webm";
		const recorder = mimeType
			? new MediaRecorder(stream, { mimeType })
			: new MediaRecorder(stream);
		const chunks: BlobPart[] = [];
		const pulseOffsetsSec = [0.45, 1.25, 2.05, 2.85];

		const recordedBlob = await new Promise<Blob>((resolve, reject) => {
			let settled = false;
			let stopTimer: ReturnType<typeof setTimeout> | null = null;
			let safetyTimer: ReturnType<typeof setTimeout> | null = null;
			const scheduledNodes: Array<{ osc: OscillatorNode; gain: GainNode }> = [];

			const cleanup = () => {
				if (stopTimer !== null) clearTimeout(stopTimer);
				if (safetyTimer !== null) clearTimeout(safetyTimer);
				signal?.removeEventListener("abort", onAbort);
				for (const { osc, gain } of scheduledNodes) {
					try {
						osc.stop(0);
					} catch {
						// Ignore already completed pulses.
					}
					osc.disconnect();
					gain.disconnect();
				}
			};

			const fail = (err: Error) => {
				if (settled) return;
				settled = true;
				cleanup();
				if (recorder.state !== "inactive") {
					try {
						recorder.stop();
					} catch {
						// Ignore stop errors while aborting calibration.
					}
				}
				reject(err);
			};

			const onAbort = () => fail(createAbortError("Calibration cancelled"));

			if (signal?.aborted) {
				onAbort();
				return;
			}
			signal?.addEventListener("abort", onAbort, { once: true });

			recorder.ondataavailable = (event) => {
				if (event.data.size > 0) chunks.push(event.data);
			};

			recorder.onerror = () => fail(new Error("Calibration recording failed."));

			recorder.onstop = () => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve(
					new Blob(chunks, {
						type: recorder.mimeType || mimeType || fallbackBlobType,
					}),
				);
			};

			recorder.onstart = () => {
				if (settled) return;
				const recStartTime = audioCtx.currentTime;
				for (const offsetSec of pulseOffsetsSec) {
					const when = recStartTime + offsetSec;
					const osc = audioCtx.createOscillator();
					const gain = audioCtx.createGain();
					osc.type = "triangle";
					osc.frequency.setValueAtTime(1500, when);
					gain.gain.setValueAtTime(0.0001, when);
					gain.gain.linearRampToValueAtTime(0.65, when + 0.002);
					gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.025);
					osc.connect(gain);
					gain.connect(audioCtx.destination);
					osc.start(when);
					osc.stop(when + 0.03);
					scheduledNodes.push({ osc, gain });
				}

				stopTimer = setTimeout(() => {
					if (settled) return;
					if (recorder.state !== "recording") {
						fail(new Error("Calibration recording stopped unexpectedly."));
						return;
					}
					try {
						recorder.stop();
					} catch (err) {
						fail(
							err instanceof Error
								? err
								: new Error("Calibration recording failed."),
						);
					}
				}, 3700);
			};

			safetyTimer = setTimeout(
				() => fail(new Error("Sync calibration timed out. Please try again.")),
				CALIBRATION_TIMEOUT_MS,
			);

			try {
				recorder.start(200);
			} catch (err) {
				fail(
					err instanceof Error
						? err
						: new Error("Calibration recording failed."),
				);
			}
		});

		if (recordedBlob.size === 0) {
			throw new Error(
				"Calibration recording captured no audio data. Please try again.",
			);
		}
		const bytes = await recordedBlob.arrayBuffer();
		if (signal?.aborted) {
			throw createAbortError("Calibration cancelled");
		}
		const decoded = await audioCtx.decodeAudioData(bytes);
		if (signal?.aborted) {
			throw createAbortError("Calibration cancelled");
		}
		const latencyMs = detectCalibrationLatencyMs(decoded, pulseOffsetsSec);
		if (latencyMs === null) {
			throw new Error(
				"Could not hear calibration clicks. Turn up speakers or hold headphones near your mic and try again.",
			);
		}
		return latencyMs;
	} finally {
		stopMediaStream(stream);
	}
}

/** Stops all tracks on a MediaStream when present. */
export function stopMediaStream(stream: MediaStream | null | undefined): void {
	if (!stream) return;
	for (const track of stream.getTracks()) {
		track.stop();
	}
}

export interface PlaybackMediaTargetLike {
	readyState: number;
	seeking: boolean;
	currentTime: number;
	error?: unknown;
	addEventListener: (type: string, listener: () => void) => void;
	removeEventListener: (type: string, listener: () => void) => void;
}

export interface PlaybackVideoTarget {
	video: PlaybackMediaTargetLike;
	targetTimeSec?: number;
	seekThresholdSec?: number;
}

export interface SyncableVideoLike {
	paused: boolean;
	seeking: boolean;
	readyState: number;
	currentTime: number;
	playbackRate: number;
	play: () => Promise<void> | void;
}

interface SyncVideoPlaybackOptions {
	allowRateAdjust?: boolean;
	lastSeekAtMs?: number;
	nowMs?: number;
	seekCooldownMs?: number;
}

export const PLAYBACK_READY_TIMEOUT_MS = 2000;
export const EAGER_PLAYBACK_READY_TIMEOUT_MS = 8000;
const HAVE_METADATA = 1;
const HAVE_FUTURE_DATA = 3;
const DEFAULT_SEEK_COOLDOWN_MS = 600;

function createPlaybackCancelledError(): DOMException {
	return createAbortError("Playback preparation cancelled");
}

/** Returns true when a video is actively seeking or lacks enough buffered data for drift correction. */
export function shouldSkipDriftSeek(
	video: Pick<PlaybackMediaTargetLike, "seeking" | "readyState">,
): boolean {
	return video.seeking || video.readyState < HAVE_FUTURE_DATA;
}

/** Seeks a video only when metadata is loaded, not currently seeking (unless forced), and drift exceeds thresholdSec. */
export function seekVideoSafely(
	video: Pick<SyncableVideoLike, "seeking" | "readyState" | "currentTime">,
	targetTimeSec: number,
	thresholdSec: number,
	force = false,
): boolean {
	if (
		(force || !video.seeking) &&
		video.readyState >= HAVE_METADATA &&
		Number.isFinite(targetTimeSec) &&
		Math.abs(video.currentTime - targetTimeSec) > thresholdSec
	) {
		video.currentTime = targetTimeSec;
		return true;
	}
	return false;
}

/** Keeps a playing video aligned to targetTimeSec using rate steering and cooldown-guarded seeks. */
export function syncVideoPlayback(
	video: SyncableVideoLike,
	targetTimeSec: number,
	options: SyncVideoPlaybackOptions = {},
): number {
	const {
		allowRateAdjust = true,
		lastSeekAtMs = Number.NEGATIVE_INFINITY,
		nowMs = performance.now(),
		seekCooldownMs = DEFAULT_SEEK_COOLDOWN_MS,
	} = options;

	if (video.paused) {
		const didSeek = seekVideoSafely(video, targetTimeSec, 0.03);
		if (video.playbackRate !== 1) video.playbackRate = 1;
		void Promise.resolve(video.play()).catch(() => undefined);
		return didSeek ? nowMs : lastSeekAtMs;
	}

	if (shouldSkipDriftSeek(video)) return lastSeekAtMs;

	const drift = targetTimeSec - video.currentTime;
	const absDrift = Math.abs(drift);

	if (!allowRateAdjust) {
		if (absDrift > 0.14 && nowMs - lastSeekAtMs >= seekCooldownMs) {
			video.currentTime = targetTimeSec;
			return nowMs;
		}
		return lastSeekAtMs;
	}

	if (absDrift > 0.5) {
		if (nowMs - lastSeekAtMs >= seekCooldownMs) {
			video.currentTime = targetTimeSec;
			if (video.playbackRate !== 1) video.playbackRate = 1;
			return nowMs;
		}
		const catchupRate = drift > 0 ? 1.08 : 0.92;
		if (video.playbackRate !== catchupRate) video.playbackRate = catchupRate;
		return lastSeekAtMs;
	}

	if (absDrift > 0.14) {
		const rate = drift > 0 ? 1.08 : 0.92;
		if (video.playbackRate !== rate) video.playbackRate = rate;
	} else if (absDrift > 0.025) {
		const rate = drift > 0 ? 1.03 : 0.97;
		if (video.playbackRate !== rate) video.playbackRate = rate;
	} else if (video.playbackRate !== 1) {
		video.playbackRate = 1;
	}

	return lastSeekAtMs;
}

/** Returns true when AudioContext resume, seeking, or buffering requires async preparation before playback. */
export function needsPlaybackPreparation(
	audioCtx: Pick<AudioContext, "state"> | null,
	targets: readonly PlaybackVideoTarget[],
): boolean {
	if (audioCtx?.state === "suspended") return true;
	return targets.some(
		({ video, targetTimeSec, seekThresholdSec = 0.03 }) =>
			shouldSkipDriftSeek(video) ||
			(targetTimeSec !== undefined &&
				Math.abs(video.currentTime - targetTimeSec) > seekThresholdSec),
	);
}

/** Races a promise against a timeout and optional AbortSignal, returning fallback on timeout. */
export function raceWithTimeout<T>(
	promise: Promise<T>,
	timeoutMs: number,
	fallback: T,
	signal?: AbortSignal,
): Promise<T> {
	if (signal?.aborted) return Promise.reject(createPlaybackCancelledError());
	if (timeoutMs <= 0 && !signal) return promise;

	return new Promise((resolve, reject) => {
		let settled = false;
		let timerId: ReturnType<typeof setTimeout> | null = null;
		const cleanup = () => {
			if (timerId !== null) clearTimeout(timerId);
			signal?.removeEventListener("abort", onAbort);
		};
		const onAbort = () => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(createPlaybackCancelledError());
		};
		if (timeoutMs > 0) {
			timerId = setTimeout(() => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve(fallback);
			}, timeoutMs);
		}

		signal?.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve(value);
			},
			(err: unknown) => {
				if (settled) return;
				settled = true;
				cleanup();
				reject(err instanceof Error ? err : new Error(String(err)));
			},
		);
	});
}

function waitForVideoTargets(
	targets: readonly PlaybackVideoTarget[],
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<void> {
	if (signal?.aborted) return Promise.reject(createPlaybackCancelledError());
	if (targets.length === 0) return Promise.resolve();

	return new Promise((resolve, reject) => {
		let settled = false;
		let timeoutId: ReturnType<typeof setTimeout> | null = null;
		const cleanups: Array<() => void> = [];

		const cleanup = () => {
			if (timeoutId !== null) {
				clearTimeout(timeoutId);
				timeoutId = null;
			}
			signal?.removeEventListener("abort", onAbort);
			for (const fn of cleanups) fn();
			cleanups.length = 0;
		};

		const finish = () => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve();
		};

		const onAbort = () => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(createPlaybackCancelledError());
		};

		const states = targets.map((target) => ({
			...target,
			threshold: target.seekThresholdSec ?? 0.03,
			seekIssued: false,
			done: false,
		}));

		const evaluateTarget = (state: (typeof states)[number]): boolean => {
			if (state.done) return true;
			const { video, targetTimeSec, threshold } = state;
			if (video.error) {
				state.done = true;
				return true;
			}
			if (
				!state.seekIssued &&
				targetTimeSec !== undefined &&
				seekVideoSafely(video, targetTimeSec, threshold)
			) {
				state.seekIssued = true;
			}
			if (!shouldSkipDriftSeek(video)) {
				state.done = true;
				return true;
			}
			return false;
		};

		const checkAll = () => {
			if (states.every(evaluateTarget)) {
				finish();
			}
		};

		for (const state of states) {
			if (evaluateTarget(state)) continue;
			const onEvent = () => checkAll();
			const onError = () => {
				state.done = true;
				checkAll();
			};
			const events = [
				"loadedmetadata",
				"canplay",
				"canplaythrough",
				"seeked",
			] as const;
			for (const ev of events) {
				state.video.addEventListener(ev, onEvent);
			}
			state.video.addEventListener("error", onError);
			cleanups.push(() => {
				for (const ev of events) {
					state.video.removeEventListener(ev, onEvent);
				}
				state.video.removeEventListener("error", onError);
			});
		}

		if (states.every((s) => s.done)) {
			finish();
			return;
		}

		signal?.addEventListener("abort", onAbort, { once: true });
		if (timeoutMs > 0) {
			timeoutId = setTimeout(finish, timeoutMs);
		}
	});
}

/** Seeks and waits for AudioContext resume plus target videos to reach playable readiness, bounded by a safety timeout. */
export async function waitForPlaybackReady(options: {
	audioCtx: Pick<AudioContext, "state" | "resume"> | null;
	targets: readonly PlaybackVideoTarget[];
	timeoutMs?: number;
	signal?: AbortSignal;
}): Promise<void> {
	const {
		audioCtx,
		targets,
		timeoutMs = PLAYBACK_READY_TIMEOUT_MS,
		signal,
	} = options;
	if (signal?.aborted) throw createPlaybackCancelledError();

	const tasks: Promise<void>[] = [
		waitForVideoTargets(targets, timeoutMs, signal),
	];

	if (audioCtx && audioCtx.state === "suspended") {
		tasks.push(
			raceWithTimeout(
				audioCtx.resume().catch(() => undefined),
				timeoutMs,
				undefined,
				signal,
			),
		);
	}

	await Promise.all(tasks);
}

/** Triggers a browser download for a media blob. */
export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
