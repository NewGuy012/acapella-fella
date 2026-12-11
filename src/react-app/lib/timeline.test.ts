import { describe, expect, test } from "bun:test";
import {
	calculateTapTempoBpm,
	clampBpm,
	clampGridZoom,
	clampRecordingLatencyMs,
	clampSyncOffsetMs,
	clampTrimEnd,
	clampTrimStart,
	formatBytes,
	formatTime,
	getBeatIntervalSec,
	getBeatsPerBar,
	getInitialTrackTime,
	getMasterDuration,
	getTrackStartSec,
	getTrackTimelineEnd,
	getTrackVideoTime,
	pickProjectSettings,
	sanitizeProjectName,
	sanitizeProjectSettings,
	sanitizeSettings,
	sanitizeTrackMetadata,
	splitSettingsPatch,
} from "./timeline.ts";
import {
	DEFAULT_SETTINGS,
	MAX_PROJECT_NAME_LENGTH,
	MAX_TRACK_DURATION_SEC,
	type StudioSettings,
} from "./types.ts";

describe("timeline math", () => {
	test("maps time signatures and clamps BPM", () => {
		expect(getBeatsPerBar("4/4")).toBe(4);
		expect(getBeatsPerBar("3/4")).toBe(3);
		expect(getBeatsPerBar("6/8")).toBe(6);

		expect(clampBpm(10)).toBe(40);
		expect(clampBpm(300)).toBe(220);
		expect(clampBpm(119.6)).toBe(120);
		expect(getBeatIntervalSec(120)).toBe(0.5);

		expect(clampGridZoom(0.1)).toBe(0.5);
		expect(clampGridZoom(3)).toBe(2);
		expect(clampGridZoom(0.7 + 0.1)).toBe(0.8);
		expect(clampGridZoom(Number.NaN)).toBe(1);
	});

	test("clamps non-destructive end trim within valid bounds", () => {
		expect(clampTrimEnd(3.5, 10)).toBe(3.5);
		expect(clampTrimEnd(0.1, 10)).toBe(0.5);
		expect(clampTrimEnd(15, 10)).toBe(10);
		expect(clampTrimEnd(0.1, 0.3)).toBe(0.3);
		expect(clampTrimEnd(Number.NaN, 8)).toBe(8);
		expect(clampTrimEnd(2, 0)).toBe(0);
	});

	test("handles negative and positive sync offsets across trim boundaries", () => {
		expect(clampSyncOffsetMs(-1500)).toBe(-1000);
		expect(clampSyncOffsetMs(1500)).toBe(1000);
		expect(clampRecordingLatencyMs(-10)).toBe(0);
		expect(clampRecordingLatencyMs(142.6)).toBe(143);
		expect(clampRecordingLatencyMs(1200)).toBe(800);

		expect(clampTrimStart(0.5, 4)).toBe(0.5);
		expect(clampTrimStart(3.9, 4)).toBe(3.5);
		expect(clampTrimEnd(0.7, 4, 0.5)).toBe(1);
		expect(getTrackStartSec({ trimStartSec: 0.45 })).toBe(0.45);
		expect(getTrackStartSec({})).toBe(0);

		// Negative offset pulls track earlier so masterTime=0 plays at local 0.2s
		const earlyTrack = { trimEndSec: 5, syncOffsetMs: -200 };
		expect(getTrackVideoTime(0, earlyTrack.syncOffsetMs)).toBeCloseTo(0.2);
		expect(getTrackTimelineEnd(earlyTrack)).toBeCloseTo(4.8);

		// Pre-roll trimStartSec shifts local playback origin to Beat 1
		const preRolledTrack = {
			trimStartSec: 0.5,
			trimEndSec: 4.5,
			syncOffsetMs: -100,
		};
		expect(
			getTrackVideoTime(
				0,
				preRolledTrack.syncOffsetMs,
				preRolledTrack.trimStartSec,
			),
		).toBeCloseTo(0.6);
		expect(getTrackTimelineEnd(preRolledTrack)).toBeCloseTo(3.9);

		// Positive offset delays track start until masterTime=0.15s
		const delayedTrack = { trimEndSec: 4, syncOffsetMs: 150 };
		expect(getTrackVideoTime(0.1, delayedTrack.syncOffsetMs)).toBeLessThan(0);
		expect(getTrackVideoTime(0.15, delayedTrack.syncOffsetMs)).toBeCloseTo(0);
		expect(getTrackTimelineEnd(delayedTrack)).toBeCloseTo(4.15);

		// Initial playhead clamps between trimStartSec and trimEndSec
		expect(getInitialTrackTime(preRolledTrack)).toBeCloseTo(0.6);
		expect(
			getInitialTrackTime({
				trimStartSec: 0.5,
				trimEndSec: 4,
				syncOffsetMs: 300,
			}),
		).toBeCloseTo(0.5);
		expect(
			getInitialTrackTime({
				trimStartSec: 0.5,
				trimEndSec: 1.0,
				syncOffsetMs: -900,
			}),
		).toBeCloseTo(1.0);
	});

	test("computes master duration from trimmed and offset tracks", () => {
		const master = getMasterDuration([
			{ trimEndSec: 8, syncOffsetMs: 0 },
			{ trimEndSec: 12, syncOffsetMs: -250 },
			{ trimEndSec: 6, syncOffsetMs: 300 },
		]);
		expect(master).toBeCloseTo(11.75);
		expect(getMasterDuration([])).toBe(0);
	});

	test("computes tap tempo and ignores stale tap streaks", () => {
		expect(calculateTapTempoBpm([1000])).toBeNull();
		// 500ms intervals => 120 BPM
		expect(calculateTapTempoBpm([1000, 1500, 2000, 2500])).toBe(120);
		// Gap of 4000ms resets streak; uses only the latest 600ms pair => 100 BPM
		expect(calculateTapTempoBpm([1000, 1500, 5500, 6100])).toBe(100);
	});

	test("formats timeline timestamps cleanly", () => {
		expect(formatTime(-2)).toBe("0:00");
		expect(formatTime(65.4, true)).toBe("1:05.4");
		expect(formatTime(125.05, false)).toBe("2:05");
	});

	test("sanitizeSettings validates persisted values, clamps bounds, and drops unknown keys", () => {
		const fallback: StudioSettings = {
			...DEFAULT_SETTINGS,
			bpm: 120,
			recordingLatencyMs: 90,
			videoDeviceId: "cam-fallback",
		};
		const corrupted = {
			bpm: 999,
			timeSignature: "7/8",
			metronomeEnabled: "yes",
			metronomeSync: false,
			recordingLatencyMs: Number.NaN,
			gridZoom: 0.1,
			videoDeviceId: 42,
			videoAspectRatio: "21:9",
			videoResolution: "4k",
			trackOutlineMode: "neon",
			trackOutlineColor: "#AABBCC",
			legacyField: "should-not-survive",
		} as unknown as Partial<StudioSettings>;

		const sanitized = sanitizeSettings(corrupted, fallback);
		expect(sanitized).toEqual({
			...fallback,
			bpm: 220,
			metronomeSync: false,
			gridZoom: 0.5,
			trackOutlineColor: "#aabbcc",
		});
		expect("legacyField" in sanitized).toBe(false);
		expect(sanitizeSettings({ metronomeEnabled: false }).metronomeEnabled).toBe(
			true,
		);
	});

	test("project settings helpers, track metadata sanitizer, name sanitizer, and byte formatter", () => {
		const picked = pickProjectSettings({
			...DEFAULT_SETTINGS,
			bpm: 132,
			videoAspectRatio: "1:1",
			videoDeviceId: "cam-1",
		});
		expect(picked).toEqual({
			bpm: 132,
			timeSignature: "4/4",
			metronomeSync: true,
			videoAspectRatio: "1:1",
			videoResolution: "720p",
			trackOutlineMode: "part",
			trackOutlineColor: "#22d3ee",
		});
		expect("videoDeviceId" in picked).toBe(false);

		expect(
			sanitizeProjectSettings({
				bpm: 400,
				timeSignature: "bad" as never,
				trackOutlineColor: "#112233",
			}),
		).toEqual({
			...picked,
			bpm: 220,
			videoAspectRatio: "16:9",
			trackOutlineColor: "#112233",
		});

		expect(splitSettingsPatch({ bpm: 118, videoDeviceId: "mic-1" })).toEqual({
			globalPatch: { videoDeviceId: "mic-1" },
			projectPatch: { bpm: 118 },
		});

		expect(
			sanitizeTrackMetadata(1, {
				mimeType: "video/webm;codecs=vp9,opus",
				durationSec: 12,
				trimStartSec: 1.5,
				trimEndSec: 50,
				volume: 2,
				muted: true,
				syncOffsetMs: -2500,
				mirrored: false,
				effects: { reverb: 3, tone: "warm", compressor: true },
			}),
		).toEqual({
			id: 1,
			mimeType: "video/webm;codecs=vp9,opus",
			durationSec: 12,
			trimStartSec: 1.5,
			trimEndSec: 12,
			volume: 1,
			muted: true,
			syncOffsetMs: -1000,
			mirrored: false,
			effects: {
				reverb: 1,
				echo: 0,
				echoTimeMs: 260,
				tone: "warm",
				compressor: true,
				eqBassDb: 0,
				eqMidDb: 0,
				eqHighDb: 0,
			},
		});
		expect(
			sanitizeTrackMetadata(0, { mimeType: "text/html", durationSec: 5 }),
		).toBeNull();
		expect(
			sanitizeTrackMetadata(0, { mimeType: "video/webm", durationSec: 0 }),
		).toBeNull();
		expect(
			sanitizeTrackMetadata(0, {
				mimeType: "video/webm",
				durationSec: MAX_TRACK_DURATION_SEC + 1,
			}),
		).toBeNull();

		expect(sanitizeProjectName("  My\n\tSong\u0007  ")).toBe("My Song");
		expect(sanitizeProjectName("   ", "Fallback")).toBe("Fallback");
		expect(sanitizeProjectName("a".repeat(120)).length).toBe(
			MAX_PROJECT_NAME_LENGTH,
		);

		expect(formatBytes(0)).toBe("0 B");
		expect(formatBytes(512)).toBe("512 B");
		expect(formatBytes(1536)).toBe("1.5 KB");
		expect(formatBytes(42 * 1024 * 1024)).toBe("42 MB");
		expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB");
	});
});
