import { describe, expect, test } from "bun:test";
import {
	buildMediaConstraints,
	extensionForMimeType,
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
			deviceId: { exact: "mic-3" },
		});
		expect(speakerSafe.video).toEqual({
			width: { ideal: 1280 },
			height: { ideal: 720 },
			deviceId: { exact: "cam-2" },
		});
	});
});
