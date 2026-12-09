import { describe, expect, test } from "bun:test";
import {
	buildMediaConstraints,
	detectCalibrationLatencyMs,
	extensionForMimeType,
	getReportedAudioLatencyMs,
	needsPlaybackPreparation,
	type PlaybackMediaTargetLike,
	pickRecorderMimeType,
	raceWithTimeout,
	shouldSkipDriftSeek,
	waitForPlaybackReady,
} from "./media.ts";

describe("media helpers", () => {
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
	});

	test("reads browser audio latency and detects acoustic calibration pulses", () => {
		expect(getReportedAudioLatencyMs(null)).toBe(0);
		expect(
			getReportedAudioLatencyMs({ baseLatency: 0.012, outputLatency: 0.028 }),
		).toBe(40);
		expect(
			getReportedAudioLatencyMs({ baseLatency: 0.5, outputLatency: 0.6 }),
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
});
