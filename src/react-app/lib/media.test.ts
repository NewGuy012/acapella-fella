import { afterEach, describe, expect, test } from "bun:test";
import {
	buildMediaConstraints,
	detectCalibrationLatencyMs,
	extensionForMimeType,
	getEstimatedRecordingLatencyMs,
	getReportedAudioLatencyMs,
	getReportedInputLatencyMs,
	listMediaDevices,
	needsPlaybackPreparation,
	type PlaybackMediaTargetLike,
	pickRecorderMimeType,
	raceWithTimeout,
	runSyncCalibration,
	seekVideoSafely,
	shouldSkipDriftSeek,
	type SyncableVideoLike,
	syncVideoPlayback,
	waitForPlaybackReady,
} from "./media.ts";
import { getVideoDimensions, normalizeHexColor } from "./types.ts";

describe("media helpers", () => {
	const originalNavigator = globalThis.navigator;
	const originalMediaRecorder = globalThis.MediaRecorder;
	const originalSetTimeout = globalThis.setTimeout;
	const originalClearTimeout = globalThis.clearTimeout;

	afterEach(() => {
		Object.defineProperty(globalThis, "navigator", {
			value: originalNavigator,
			configurable: true,
			writable: true,
		});
		globalThis.MediaRecorder = originalMediaRecorder;
		globalThis.setTimeout = originalSetTimeout;
		globalThis.clearTimeout = originalClearTimeout;
	});
	test("selects highest-priority supported recorder MIME type", () => {
		const vp8Only = pickRecorderMimeType(
			(mime) => mime === "video/webm;codecs=vp8,opus",
		);
		expect(vp8Only).toEqual({
			mimeType: "video/webm;codecs=vp8,opus",
			extension: "webm",
		});

		const safariMp4 = pickRecorderMimeType((mime) => mime === "video/mp4");
		expect(safariMp4).toEqual({
			mimeType: "video/mp4",
			extension: "mp4",
		});

		const fallback = pickRecorderMimeType(() => false);
		expect(fallback).toEqual({ mimeType: "", extension: "webm" });
		expect(extensionForMimeType("video/mp4;codecs=avc1")).toBe("mp4");
	});

	test("configures audio constraints for raw vocal vs speaker echo cancellation", () => {
		const raw = buildMediaConstraints({ rawVocalMode: true });
		expect(raw.audio).toEqual({
			echoCancellation: false,
			noiseSuppression: false,
			autoGainControl: false,
		});
		expect(raw.video).toEqual({
			width: { ideal: 1280 },
			height: { ideal: 720 },
			facingMode: "user",
		});

		const speakerSafe = buildMediaConstraints({
			rawVocalMode: false,
			videoDeviceId: "cam-2",
			audioDeviceId: "mic-3",
		});
		expect(speakerSafe.audio).toEqual({
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true,
			deviceId: { ideal: "mic-3" },
		});
		expect(speakerSafe.video).toEqual({
			width: { ideal: 1280 },
			height: { ideal: 720 },
			deviceId: { ideal: "cam-2" },
		});

		const portrait = buildMediaConstraints({
			rawVocalMode: true,
			videoAspectRatio: "9:16",
			videoResolution: "1080p",
		});
		expect(portrait.video).toEqual({
			width: { ideal: 1080 },
			height: { ideal: 1920 },
			facingMode: "user",
		});

		expect(getVideoDimensions("16:9", "480p")).toEqual({
			width: 854,
			height: 480,
		});
		expect(getVideoDimensions("4:3", "720p")).toEqual({
			width: 960,
			height: 720,
		});
		expect(getVideoDimensions("1:1", "1080p")).toEqual({
			width: 1080,
			height: 1080,
		});
		expect(normalizeHexColor("#FFAA00")).toBe("#ffaa00");
		expect(normalizeHexColor("bad", "#ffffff")).toBe("#ffffff");
	});

	test("reads browser audio latency and detects acoustic calibration pulses", () => {
		expect(getReportedAudioLatencyMs(null)).toBe(0);
		expect(
			getReportedAudioLatencyMs({ baseLatency: 0.012, outputLatency: 0.028 }),
		).toBe(40);
		expect(
			getReportedAudioLatencyMs({ baseLatency: 0.5, outputLatency: 0.6 }),
		).toBe(800);

		expect(getReportedInputLatencyMs(null)).toBe(0);
		expect(
			getReportedInputLatencyMs({ getSettings: () => ({ latency: 0.032 }) }),
		).toBe(32);
		expect(
			getReportedInputLatencyMs({
				getSettings: () => ({ latency: Number.NaN }),
			}),
		).toBe(0);

		expect(
			getEstimatedRecordingLatencyMs({
				reportedOutputMs: 12,
				reportedInputMs: 18,
				rawVocalMode: true,
			}),
		).toBe(60);
		expect(
			getEstimatedRecordingLatencyMs({
				reportedOutputMs: 12,
				reportedInputMs: 18,
				rawVocalMode: false,
			}),
		).toBe(90);
		expect(
			getEstimatedRecordingLatencyMs({
				reportedOutputMs: 45,
				reportedInputMs: 55,
				rawVocalMode: true,
			}),
		).toBe(100);
		expect(
			getEstimatedRecordingLatencyMs({
				reportedOutputMs: 600,
				reportedInputMs: 400,
				rawVocalMode: true,
			}),
		).toBe(800);

		const sampleRate = 10_000;
		const length = 30_000;
		const samples = new Float32Array(length);
		// Inject mild background floor
		for (let i = 0; i < length; i++) {
			samples[i] = i % 2 === 0 ? 0.005 : -0.005;
		}
		const expectedPulses = [0.55, 1.05, 1.55, 2.05];
		const delaysSec = [0.18, 0.19, 0.185, 0.2];
		expectedPulses.forEach((pulseSec, idx) => {
			const start = Math.round((pulseSec + delaysSec[idx]) * sampleRate);
			for (let j = 0; j < 60; j++) {
				samples[start + j] = 0.6;
			}
		});

		const detected = detectCalibrationLatencyMs(
			{
				numberOfChannels: 1,
				length,
				sampleRate,
				getChannelData: () => samples,
			},
			expectedPulses,
		);
		expect(detected).toBe(188);

		// Silent buffer should return null rather than false latency
		const silent = new Float32Array(length);
		expect(
			detectCalibrationLatencyMs(
				{
					numberOfChannels: 1,
					length,
					sampleRate,
					getChannelData: () => silent,
				},
				expectedPulses,
			),
		).toBeNull();

		// Missing pulse 1 must not steal pulse 2 across the next pulse boundary
		const onlySecondPulse = new Float32Array(length);
		const pulse2At = Math.round((1.05 + 0.18) * sampleRate);
		for (let j = 0; j < 60; j++) onlySecondPulse[pulse2At + j] = 0.8;
		expect(
			detectCalibrationLatencyMs(
				{
					numberOfChannels: 1,
					length,
					sampleRate,
					getChannelData: () => onlySecondPulse,
				},
				[0.55, 1.05],
			),
		).toBeNull();

		// 0.80s pulse spacing supports high Bluetooth latency up to 800ms without overlap
		const btPulses = [0.45, 1.25, 2.05, 2.85];
		const btSamples = new Float32Array(40_000);
		for (const pulseSec of btPulses) {
			const start = Math.round((pulseSec + 0.62) * sampleRate);
			for (let j = 0; j < 60; j++) btSamples[start + j] = 0.7;
		}
		expect(
			detectCalibrationLatencyMs(
				{
					numberOfChannels: 1,
					length: btSamples.length,
					sampleRate,
					getChannelData: () => btSamples,
				},
				btPulses,
			),
		).toBe(620);
	});

	test("listMediaDevices filters empty-deviceId permission placeholders", async () => {
		Object.defineProperty(globalThis, "navigator", {
			value: {
				mediaDevices: {
					enumerateDevices: () =>
						Promise.resolve([
							{ kind: "videoinput", deviceId: "", label: "" },
							{
								kind: "videoinput",
								deviceId: "cam-1",
								label: "Built-in Camera",
							},
							{ kind: "audioinput", deviceId: "", label: "" },
							{ kind: "audioinput", deviceId: "mic-1", label: "USB Mic" },
						]),
				},
			},
			configurable: true,
			writable: true,
		});

		const { cameras, microphones } = await listMediaDevices();
		expect(cameras.map((c) => c.deviceId)).toEqual(["cam-1"]);
		expect(microphones.map((m) => m.deviceId)).toEqual(["mic-1"]);
	});

	test("guards drift seeks while seeking or buffering and detects preparation needs", () => {
		expect(shouldSkipDriftSeek({ seeking: true, readyState: 4 })).toBe(true);
		expect(shouldSkipDriftSeek({ seeking: false, readyState: 2 })).toBe(true);
		expect(shouldSkipDriftSeek({ seeking: false, readyState: 3 })).toBe(false);

		const noop = () => undefined;
		const readyVideo: PlaybackMediaTargetLike = {
			readyState: 4,
			seeking: false,
			currentTime: 0,
			addEventListener: noop,
			removeEventListener: noop,
		};

		expect(
			needsPlaybackPreparation({ state: "running" }, [
				{ video: readyVideo, targetTimeSec: 0 },
			]),
		).toBe(false);
		expect(
			needsPlaybackPreparation({ state: "suspended" }, [
				{ video: readyVideo, targetTimeSec: 0 },
			]),
		).toBe(true);
		expect(
			needsPlaybackPreparation({ state: "running" }, [
				{ video: readyVideo, targetTimeSec: 0.5 },
			]),
		).toBe(true);
		expect(needsPlaybackPreparation(null, [{ video: readyVideo }])).toBe(false);
		expect(
			needsPlaybackPreparation(null, [
				{ video: { ...readyVideo, seeking: true } },
			]),
		).toBe(true);
	});

	test("waitForPlaybackReady awaits metadata seek, canplay, AudioContext resume, timeout, and abort cleanup", async () => {
		const createFakeVideo = (initial: {
			readyState: number;
			seeking: boolean;
			currentTime: number;
		}) => {
			const listeners = new Map<string, Set<() => void>>();
			let seekCount = 0;
			let current = initial.currentTime;
			const video: PlaybackMediaTargetLike = {
				readyState: initial.readyState,
				seeking: initial.seeking,
				get currentTime() {
					return current;
				},
				set currentTime(next: number) {
					seekCount++;
					current = next;
					video.seeking = true;
				},
				addEventListener: (type, fn) => {
					const set = listeners.get(type) ?? new Set<() => void>();
					set.add(fn);
					listeners.set(type, set);
				},
				removeEventListener: (type, fn) => {
					listeners.get(type)?.delete(fn);
				},
			};
			const emit = (type: string) => {
				for (const fn of [...(listeners.get(type) ?? [])]) fn();
			};
			const listenerCount = () =>
				[...listeners.values()].reduce((sum, set) => sum + set.size, 0);
			return { video, emit, listenerCount, getSeekCount: () => seekCount };
		};

		// 1. Waits for metadata before seeking to pre-roll target, then settles on seeked + canplay + resume.
		const unready = createFakeVideo({
			readyState: 0,
			seeking: false,
			currentTime: 0,
		});
		let resumed = false;
		const audioCtx = {
			state: "suspended" as AudioContextState,
			resume: () => {
				resumed = true;
				audioCtx.state = "running";
				return Promise.resolve();
			},
		};

		const readyPromise = waitForPlaybackReady({
			audioCtx,
			targets: [{ video: unready.video, targetTimeSec: 0.45 }],
			timeoutMs: 500,
		});

		expect(unready.getSeekCount()).toBe(0);
		unready.video.readyState = 1;
		unready.emit("loadedmetadata");
		expect(unready.getSeekCount()).toBe(1);
		expect(unready.video.currentTime).toBeCloseTo(0.45);

		unready.video.seeking = false;
		unready.video.readyState = 3;
		unready.emit("canplay");
		await readyPromise;
		expect(resumed).toBe(true);
		expect(unready.listenerCount()).toBe(0);

		// 2. Resolves cleanly via safety timeout when a video stalls before HAVE_FUTURE_DATA.
		const stalled = createFakeVideo({
			readyState: 2,
			seeking: false,
			currentTime: 0,
		});
		await waitForPlaybackReady({
			audioCtx: null,
			targets: [{ video: stalled.video, targetTimeSec: 0 }],
			timeoutMs: 25,
		});
		expect(stalled.listenerCount()).toBe(0);

		// 2b. Passive targets without targetTimeSec wait for !seeking && readyState >= 3 without seeking.
		const passive = createFakeVideo({
			readyState: 2,
			seeking: true,
			currentTime: 1.5,
		});
		const passivePromise = waitForPlaybackReady({
			audioCtx: null,
			targets: [{ video: passive.video }],
			timeoutMs: 500,
		});
		passive.video.seeking = false;
		passive.video.readyState = 3;
		passive.emit("canplaythrough");
		await passivePromise;
		expect(passive.getSeekCount()).toBe(0);
		expect(passive.listenerCount()).toBe(0);

		// 3. Rejects with AbortError and cleans up listeners when aborted.
		const aborted = createFakeVideo({
			readyState: 2,
			seeking: false,
			currentTime: 0,
		});
		const controller = new AbortController();
		const abortedPromise = waitForPlaybackReady({
			audioCtx: null,
			targets: [{ video: aborted.video, targetTimeSec: 0 }],
			timeoutMs: 1000,
			signal: controller.signal,
		});
		controller.abort();
		await expect(abortedPromise).rejects.toThrow(
			"Playback preparation cancelled",
		);
		expect(aborted.listenerCount()).toBe(0);

		// 4. raceWithTimeout returns fallback on timeout.
		const never = new Promise<string>(() => undefined);
		expect(await raceWithTimeout(never, 15, "fallback")).toBe("fallback");
	});

	test("syncVideoPlayback steers rate across 0.5s drift and cooldown-guards hard seeks", () => {
		let seeks = 0;
		let current = 1.0;
		let playCalls = 0;
		const video: SyncableVideoLike = {
			paused: true,
			seeking: false,
			readyState: 4,
			get currentTime() {
				return current;
			},
			set currentTime(next: number) {
				seeks++;
				current = next;
			},
			playbackRate: 1,
			play: () => {
				playCalls++;
				video.paused = false;
			},
		};

		// Paused start seeks within threshold and plays
		syncVideoPlayback(video, 1.2, { nowMs: 100 });
		expect(playCalls).toBe(1);
		expect(seeks).toBe(1);
		expect(current).toBe(1.2);

		// Skips drift adjustment while seeking or buffering
		video.seeking = true;
		syncVideoPlayback(video, 3.0, { nowMs: 200 });
		expect(seeks).toBe(1);
		video.seeking = false;
		video.readyState = 2;
		syncVideoPlayback(video, 3.0, { nowMs: 200 });
		expect(seeks).toBe(1);
		video.readyState = 4;

		// Moderate drift (<= 0.5s) uses playbackRate steering instead of seeking
		current = 1.0;
		syncVideoPlayback(video, 1.35, { nowMs: 300 });
		expect(video.playbackRate).toBe(1.08);
		expect(seeks).toBe(1);

		syncVideoPlayback(video, 0.9, { nowMs: 350 });
		expect(video.playbackRate).toBe(0.97);
		expect(seeks).toBe(1);

		// Large drift (> 0.5s) hard-seeks once and honors 600ms cooldown
		const seekAt = syncVideoPlayback(video, 2.0, { nowMs: 400 });
		expect(seekAt).toBe(400);
		expect(seeks).toBe(2);
		expect(current).toBe(2.0);

		current = 1.0;
		const cooled = syncVideoPlayback(video, 2.0, {
			lastSeekAtMs: seekAt,
			nowMs: 700,
		});
		expect(cooled).toBe(400);
		expect(seeks).toBe(2);
		expect(video.playbackRate).toBe(1.08);

		const afterCooldown = syncVideoPlayback(video, 2.0, {
			lastSeekAtMs: cooled,
			nowMs: 1050,
		});
		expect(afterCooldown).toBe(1050);
		expect(seeks).toBe(3);

		// Forced seek overrides in-flight seeking for Restart and loop wrap
		video.seeking = true;
		expect(seekVideoSafely(video, 0, 0.02)).toBe(false);
		expect(seekVideoSafely(video, 0, 0.02, true)).toBe(true);
		expect(current).toBe(0);
	});

	test("runSyncCalibration fails fast on suspended AudioContext and stops mic tracks when aborted", async () => {
		let getUserMediaCalls = 0;
		let trackStopped = false;
		const controller = new AbortController();

		Object.defineProperty(globalThis, "navigator", {
			value: {
				mediaDevices: {
					getUserMedia: () => {
						getUserMediaCalls++;
						controller.abort();
						return Promise.resolve({
							getTracks: () => [
								{
									stop: () => {
										trackStopped = true;
									},
								},
							],
						});
					},
				},
			},
			configurable: true,
			writable: true,
		});
		globalThis.MediaRecorder = class {} as unknown as typeof MediaRecorder;

		const suspendedCtx = {
			state: "suspended",
			resume: () => Promise.resolve(),
		} as unknown as AudioContext;
		await expect(
			runSyncCalibration({
				audioCtx: suspendedCtx,
				rawVocalMode: true,
			}),
		).rejects.toThrow("Audio engine could not start for sync calibration");
		expect(getUserMediaCalls).toBe(0);

		const runningCtx = { state: "running" } as unknown as AudioContext;
		await expect(
			runSyncCalibration({
				audioCtx: runningCtx,
				rawVocalMode: true,
				signal: controller.signal,
			}),
		).rejects.toThrow("Calibration cancelled");
		expect(trackStopped).toBe(true);
	});

	const installFakeTimers = () => {
		const timers = new Map<number, { delayMs: number; fn: () => void }>();
		let nextId = 1;
		globalThis.setTimeout = ((fn: () => void, delayMs = 0) => {
			const id = nextId++;
			timers.set(id, { delayMs, fn });
			return id as unknown as ReturnType<typeof setTimeout>;
		}) as unknown as typeof setTimeout;
		globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
			timers.delete(id as unknown as number);
		}) as unknown as typeof clearTimeout;
		return timers;
	};

	const createFakeCalibAudioCtx = (
		decodeAudioData?: AudioContext["decodeAudioData"],
	) => {
		const makeParam = () => ({
			setValueAtTime: () => undefined,
			linearRampToValueAtTime: () => undefined,
			exponentialRampToValueAtTime: () => undefined,
		});
		return {
			state: "running",
			currentTime: 0,
			destination: {},
			createOscillator: () => ({
				type: "triangle",
				frequency: makeParam(),
				connect: () => undefined,
				disconnect: () => undefined,
				start: () => undefined,
				stop: () => undefined,
			}),
			createGain: () => ({
				gain: makeParam(),
				connect: () => undefined,
				disconnect: () => undefined,
			}),
			...(decodeAudioData ? { decodeAudioData } : {}),
		} as unknown as AudioContext;
	};

	test("runSyncCalibration settles cleanly on recorder stop failure or start timeout", async () => {
		let stopCalls = 0;
		const makeStream = () => ({
			getTracks: () => [
				{
					stop: () => {
						stopCalls++;
					},
				},
			],
		});
		Object.defineProperty(globalThis, "navigator", {
			value: {
				mediaDevices: {
					getUserMedia: () => Promise.resolve(makeStream()),
				},
			},
			configurable: true,
			writable: true,
		});

		const audioCtx = createFakeCalibAudioCtx();
		const timers = installFakeTimers();

		let fireOnStart = true;
		globalThis.MediaRecorder = class {
			state = "inactive";
			mimeType = "audio/webm";
			onstart: (() => void) | null = null;
			onstop: (() => void) | null = null;
			onerror: (() => void) | null = null;
			ondataavailable: ((e: unknown) => void) | null = null;
			start() {
				this.state = "recording";
				if (fireOnStart) this.onstart?.();
			}
			stop() {
				throw new Error("Stop failed");
			}
		} as unknown as typeof MediaRecorder;

		const stopFailPromise = runSyncCalibration({
			audioCtx,
			rawVocalMode: true,
		});
		await Promise.resolve();
		for (const entry of [...timers.values()]) {
			if (entry.delayMs === 3700) entry.fn();
		}
		await expect(stopFailPromise).rejects.toThrow("Stop failed");
		expect(stopCalls).toBe(1);

		fireOnStart = false;
		timers.clear();
		const timeoutPromise = runSyncCalibration({
			audioCtx,
			rawVocalMode: true,
		});
		await Promise.resolve();
		for (const entry of [...timers.values()]) {
			if (entry.delayMs === 6000) entry.fn();
		}
		await expect(timeoutPromise).rejects.toThrow("Sync calibration timed out");
		expect(stopCalls).toBe(2);
	});

	test("runSyncCalibration uses video+audio when available and falls back to audio-only when camera fails", async () => {
		const requestedConstraints: MediaStreamConstraints[] = [];
		const usedMimeTypes: string[] = [];
		const sampleRate = 10_000;
		const pulseOffsetsSec = [0.45, 1.25, 2.05, 2.85];
		const samples = new Float32Array(40_000);
		for (const pulseSec of pulseOffsetsSec) {
			const start = Math.round((pulseSec + 0.14) * sampleRate);
			for (let j = 0; j < 60; j++) samples[start + j] = 0.7;
		}

		let failVideoOnce = false;
		Object.defineProperty(globalThis, "navigator", {
			value: {
				mediaDevices: {
					getUserMedia: (constraints: MediaStreamConstraints) => {
						requestedConstraints.push(constraints);
						if (failVideoOnce && constraints.video) {
							return Promise.reject(
								new DOMException("No camera", "NotFoundError"),
							);
						}
						const hasVideo = Boolean(constraints.video);
						return Promise.resolve({
							getTracks: () => [{ stop: () => undefined }],
							getVideoTracks: () =>
								hasVideo ? [{ stop: () => undefined }] : [],
						});
					},
				},
			},
			configurable: true,
			writable: true,
		});

		const audioCtx = createFakeCalibAudioCtx((() =>
			Promise.resolve({
				numberOfChannels: 1,
				length: samples.length,
				sampleRate,
				getChannelData: () => samples,
			})) as unknown as AudioContext["decodeAudioData"]);

		const timers = installFakeTimers();

		globalThis.MediaRecorder = class {
			static isTypeSupported(mime: string) {
				return (
					mime === "video/webm;codecs=vp9,opus" ||
					mime === "audio/webm;codecs=opus"
				);
			}
			state = "inactive";
			mimeType: string;
			onstart: (() => void) | null = null;
			onstop: (() => void) | null = null;
			onerror: (() => void) | null = null;
			ondataavailable: ((e: { data: Blob }) => void) | null = null;
			constructor(_stream: MediaStream, opts?: MediaRecorderOptions) {
				this.mimeType = opts?.mimeType ?? "";
				usedMimeTypes.push(this.mimeType);
			}
			start() {
				this.state = "recording";
				this.onstart?.();
			}
			stop() {
				this.state = "inactive";
				this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])]) });
				this.onstop?.();
			}
		} as unknown as typeof MediaRecorder;

		const runOnce = async () => {
			timers.clear();
			const promise = runSyncCalibration({
				audioCtx,
				rawVocalMode: true,
			});
			for (let i = 0; i < 4 && timers.size === 0; i++) {
				await Promise.resolve();
			}
			for (const entry of [...timers.values()]) {
				if (entry.delayMs === 3700) entry.fn();
			}
			return promise;
		};

		expect(await runOnce()).toBe(140);
		expect(Boolean(requestedConstraints[0]?.video)).toBe(true);
		expect(usedMimeTypes[0]).toBe("video/webm;codecs=vp9,opus");

		failVideoOnce = true;
		expect(await runOnce()).toBe(140);
		expect(Boolean(requestedConstraints[1]?.video)).toBe(true);
		expect(Boolean(requestedConstraints[2]?.video)).toBe(false);
		expect(usedMimeTypes[1]).toBe("audio/webm;codecs=opus");
	});

	test("runSyncCalibration does not retry on permission denial and rejects 0-byte recordings", async () => {
		let getUserMediaCalls = 0;
		let trackStopped = false;
		let permissionDenied = true;

		Object.defineProperty(globalThis, "navigator", {
			value: {
				mediaDevices: {
					getUserMedia: () => {
						getUserMediaCalls++;
						if (permissionDenied) {
							return Promise.reject(
								new DOMException("Permission denied", "NotAllowedError"),
							);
						}
						return Promise.resolve({
							getTracks: () => [
								{
									stop: () => {
										trackStopped = true;
									},
								},
							],
							getVideoTracks: () => [],
						});
					},
				},
			},
			configurable: true,
			writable: true,
		});

		const timers = installFakeTimers();
		const audioCtx = createFakeCalibAudioCtx();
		globalThis.MediaRecorder = class {
			state = "inactive";
			mimeType = "audio/webm";
			onstart: (() => void) | null = null;
			onstop: (() => void) | null = null;
			onerror: (() => void) | null = null;
			ondataavailable: ((e: { data: Blob }) => void) | null = null;
			start() {
				this.state = "recording";
				this.onstart?.();
			}
			stop() {
				this.state = "inactive";
				this.onstop?.();
			}
		} as unknown as typeof MediaRecorder;

		await expect(
			runSyncCalibration({ audioCtx, rawVocalMode: true }),
		).rejects.toThrow("Permission denied");
		expect(getUserMediaCalls).toBe(1);

		permissionDenied = false;
		timers.clear();
		const emptyPromise = runSyncCalibration({ audioCtx, rawVocalMode: true });
		for (let i = 0; i < 4 && timers.size === 0; i++) {
			await Promise.resolve();
		}
		for (const entry of [...timers.values()]) {
			if (entry.delayMs === 3700) entry.fn();
		}
		await expect(emptyPromise).rejects.toThrow(
			"Calibration recording captured no audio data",
		);
		expect(trackStopped).toBe(true);
	});
});
