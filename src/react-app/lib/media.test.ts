import { describe, expect, test } from "bun:test";
import {
	buildMediaConstraints,
	detectCalibrationLatencyMs,
	extensionForMimeType,
	getReportedAudioLatencyMs,
	pickRecorderMimeType,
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
});
