import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { DEFAULT_EFFECTS } from "./effects.ts";
import {
	computeTrackAudioWindow,
	encodeAudioBufferToWav,
	exportGridAudio,
	exportGridVideo,
	HIDDEN_TAB_EXPORT_ERROR,
} from "./exporter.ts";
import { MAX_TRACK_DURATION_SEC, type TrackItem } from "./types.ts";

function makeTrack(overrides: Partial<TrackItem> = {}): TrackItem {
	return {
		id: 0,
		blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/webm" }),
		mimeType: "video/webm",
		durationSec: 4,
		trimStartSec: 0,
		trimEndSec: 3,
		volume: 0.8,
		muted: false,
		syncOffsetMs: 0,
		mirrored: true,
		effects: { ...DEFAULT_EFFECTS },
		url: "blob:track-0",
		...overrides,
	};
}

function makeMockAudioNode() {
	const makeParam = () => ({
		value: 0,
		setValueAtTime: () => undefined,
		setTargetAtTime: () => undefined,
	});
	return {
		connect: () => undefined,
		disconnect: () => undefined,
		type: "allpass",
		frequency: makeParam(),
		Q: makeParam(),
		gain: makeParam(),
		threshold: makeParam(),
		knee: makeParam(),
		ratio: makeParam(),
		attack: makeParam(),
		release: makeParam(),
		delayTime: makeParam(),
		buffer: null,
	};
}

describe("audio exporter", () => {
	const originalAudioCtx = globalThis.AudioContext;
	const originalOfflineCtx = globalThis.OfflineAudioContext;
	const originalDocument = globalThis.document;
	const originalMediaRecorder = globalThis.MediaRecorder;
	const originalMediaStream = globalThis.MediaStream;
	const originalRaf = globalThis.requestAnimationFrame;
	const originalCancelRaf = globalThis.cancelAnimationFrame;

	afterEach(() => {
		globalThis.AudioContext = originalAudioCtx;
		globalThis.OfflineAudioContext = originalOfflineCtx;
		globalThis.document = originalDocument;
		globalThis.MediaRecorder = originalMediaRecorder;
		globalThis.MediaStream = originalMediaStream;
		globalThis.requestAnimationFrame = originalRaf;
		globalThis.cancelAnimationFrame = originalCancelRaf;
	});

	test("computeTrackAudioWindow handles sync offsets, trimStartSec, and master resume cursors", () => {
		expect(
			computeTrackAudioWindow({ trimEndSec: 2.5, syncOffsetMs: 250 }, 4),
		).toEqual({ when: 0.25, offset: 0, duration: 2.5 });

		expect(
			computeTrackAudioWindow({ trimEndSec: 2.5, syncOffsetMs: -400 }, 2),
		).toEqual({ when: 0, offset: 0.4, duration: 1.6 });

		expect(
			computeTrackAudioWindow({ trimEndSec: 0.3, syncOffsetMs: -400 }, 2),
		).toBeNull();

		// Pre-roll trimStartSec=0.5s skips lead-in while preserving negative and positive sync offsets
		expect(
			computeTrackAudioWindow(
				{ trimStartSec: 0.5, trimEndSec: 3.5, syncOffsetMs: -200 },
				4,
			),
		).toEqual({ when: 0, offset: 0.7, duration: 2.8 });

		expect(
			computeTrackAudioWindow(
				{ trimStartSec: 0.5, trimEndSec: 3.5, syncOffsetMs: 250 },
				4,
				1.0,
			),
		).toEqual({ when: 0, offset: 1.25, duration: 2.25 });

		expect(
			computeTrackAudioWindow(
				{ trimStartSec: 0.5, trimEndSec: 3.5, syncOffsetMs: 500 },
				4,
				0.2,
			),
		).toEqual({ when: 0.3, offset: 0.5, duration: 3 });
	});

	test("encodeAudioBufferToWav writes a valid 16-bit PCM WAV file", async () => {
		const left = new Float32Array([0, 1, -2]);
		const right = new Float32Array([0.5, -0.5, 2]);
		const blob = encodeAudioBufferToWav({
			numberOfChannels: 2,
			length: 3,
			sampleRate: 48_000,
			getChannelData: (ch) => (ch === 0 ? left : right),
		});

		expect(blob.type).toBe("audio/wav");
		const bytes = new Uint8Array(await blob.arrayBuffer());
		const view = new DataView(bytes.buffer);
		const ascii = (start: number, len: number) =>
			String.fromCharCode(...bytes.slice(start, start + len));

		expect(ascii(0, 4)).toBe("RIFF");
		expect(view.getUint32(4, true)).toBe(36 + 12);
		expect(ascii(8, 4)).toBe("WAVE");
		expect(ascii(12, 4)).toBe("fmt ");
		expect(view.getUint16(20, true)).toBe(1);
		expect(view.getUint16(22, true)).toBe(2);
		expect(view.getUint32(24, true)).toBe(48_000);
		expect(view.getUint16(34, true)).toBe(16);
		expect(ascii(36, 4)).toBe("data");
		expect(view.getUint32(40, true)).toBe(12);

		// Interleaved L, R samples with clamping to [-1, 1]
		expect(view.getInt16(44, true)).toBe(0);
		expect(view.getInt16(46, true)).toBe(Math.trunc(0.5 * 0x7fff));
		expect(view.getInt16(48, true)).toBe(0x7fff);
		expect(view.getInt16(52, true)).toBe(-0x8000);
		expect(view.getInt16(54, true)).toBe(0x7fff);
	});

	test("exportGridAudio mixes audible tracks offline into WAV and skips muted tracks", async () => {
		const started: { when: number; offset: number; duration?: number }[] = [];
		let renderedFrames = 0;

		globalThis.OfflineAudioContext = class {
			sampleRate: number;
			length: number;
			currentTime = 0;
			destination = {};

			constructor(_channels: number, length: number, sampleRate: number) {
				this.length = length;
				this.sampleRate = sampleRate;
				renderedFrames = length;
			}

			createBuffer(_ch: number, len: number) {
				return { getChannelData: () => new Float32Array(len) };
			}
			createBiquadFilter = makeMockAudioNode;
			createDynamicsCompressor = makeMockAudioNode;
			createGain = makeMockAudioNode;
			createConvolver = makeMockAudioNode;
			createDelay = makeMockAudioNode;
			createBufferSource() {
				return {
					buffer: null,
					connect: () => undefined,
					start: (when = 0, offset = 0, duration?: number) => {
						started.push({ when, offset, duration });
					},
				};
			}
			decodeAudioData() {
				return Promise.resolve({ duration: 4 });
			}
			startRendering() {
				return Promise.resolve({
					numberOfChannels: 2,
					length: 2,
					sampleRate: this.sampleRate,
					getChannelData: () => new Float32Array([0.25, -0.25]),
				});
			}
		} as unknown as typeof OfflineAudioContext;

		const result = await exportGridAudio({
			tracks: [
				makeTrack({ id: 0, trimEndSec: 2, syncOffsetMs: 250 }),
				makeTrack({ id: 1, trimEndSec: 4, muted: true }),
				null,
				null,
			],
		});

		expect(result.extension).toBe("wav");
		expect(result.blob.type).toBe("audio/wav");
		// Muted track (4s) still sets master duration, while only unmuted track is scheduled
		expect(renderedFrames).toBe(4 * 48_000);
		expect(started).toEqual([{ when: 0.25, offset: 0, duration: 2 }]);

		await expect(
			exportGridAudio({
				tracks: [
					makeTrack({ trimEndSec: MAX_TRACK_DURATION_SEC + 2 }),
					null,
					null,
					null,
				],
			}),
		).rejects.toThrow("15-minute audio export limit");
	});

	test("exportGridVideo refuses to export when browser tab is hidden", async () => {
		globalThis.document = { hidden: true } as unknown as Document;

		await expect(
			exportGridVideo({
				tracks: [makeTrack({ id: 0 }), null, null, null],
			}),
		).rejects.toThrow(HIDDEN_TAB_EXPORT_ERROR);
	});

	test("exportGridVideo fails cleanly when MediaRecorder is unavailable", async () => {
		let audioCtxConstructed = false;
		globalThis.MediaRecorder = undefined as unknown as typeof MediaRecorder;
		globalThis.document = {
			hidden: false,
			createElement: () => ({
				width: 0,
				height: 0,
				getContext: () => ({}),
				captureStream: () => ({ getTracks: () => [] }),
			}),
		} as unknown as Document;
		globalThis.AudioContext = class {
			constructor() {
				audioCtxConstructed = true;
			}
		} as unknown as typeof AudioContext;

		await expect(
			exportGridVideo({
				tracks: [makeTrack({ id: 0 }), null, null, null],
			}),
		).rejects.toThrow("MediaRecorder is not supported in this browser.");
		expect(audioCtxConstructed).toBe(false);
	});

	async function runMockVideoExport(
		options: {
			audioState: AudioContextState;
			suspendOnRender?: boolean;
			onStopError?: Error;
			videoAspectRatio?: "9:16" | "16:9";
			videoResolution?: "1080p" | "720p";
			trimEndSec?: number;
		},
		assertAfter: (ctx: {
			canvas: { width: number; height: number };
			closedCtx: boolean;
			revokedUrl: string;
		}) => void,
		expectedError: string,
	) {
		let closedCtx = false;
		let revokedUrl = "";
		let currentTime = 0;
		let ctxState: AudioContextState = options.audioState;
		let recorderStarted = false;

		const createUrlSpy = spyOn(URL, "createObjectURL").mockReturnValue(
			"blob:export-track-0",
		);
		const revokeUrlSpy = spyOn(URL, "revokeObjectURL").mockImplementation(
			(url: string) => {
				revokedUrl = url;
			},
		);

		try {
			const noop = () => undefined;
			const fakeCtx2d = {
				fillStyle: "",
				strokeStyle: "",
				lineWidth: 1,
				createLinearGradient: () => ({ addColorStop: noop }),
				fillRect: noop,
				save: noop,
				restore: noop,
				beginPath: noop,
				roundRect: noop,
				clip: noop,
				translate: noop,
				scale: noop,
				drawImage: noop,
				stroke: noop,
			};
			const createdCanvas = {
				width: 0,
				height: 0,
				getContext: () => fakeCtx2d,
				captureStream: () => ({
					getVideoTracks: () => [],
					getTracks: () => [],
				}),
			};
			globalThis.document = {
				hidden: false,
				body: null,
				addEventListener: noop,
				removeEventListener: noop,
				createElement: (tag: string) => {
					if (tag === "canvas") return createdCanvas;
					const video: Record<string, unknown> = {
						readyState: 4,
						seeking: false,
						currentTime: 0,
						playbackRate: 1,
						muted: false,
						volume: 1,
						paused: true,
						videoWidth: 1280,
						videoHeight: 720,
						play: () => Promise.reject(new Error("autoplay")),
						pause: noop,
						removeAttribute: noop,
						remove: noop,
						addEventListener: noop,
						removeEventListener: noop,
						load: () => {
							(video.oncanplaythrough as (() => void) | null)?.();
						},
					};
					return video;
				},
			} as unknown as Document;

			globalThis.MediaStream = class {
				constructor(_tracks?: unknown[]) {}
			} as unknown as typeof MediaStream;
			globalThis.MediaRecorder = class {
				state = "inactive";
				mimeType = "video/webm";
				onstop: (() => void) | null = null;
				start() {
					this.state = "recording";
					recorderStarted = true;
				}
				stop() {
					if (options.onStopError) throw options.onStopError;
					this.state = "inactive";
					this.onstop?.();
				}
			} as unknown as typeof MediaRecorder;

			let rafSeq = 1;
			globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
				const id = rafSeq++;
				queueMicrotask(() => {
					if (options.suspendOnRender && recorderStarted) {
						ctxState = "suspended";
						currentTime = 0.25;
					} else {
						currentTime = 5;
					}
					cb(0);
				});
				return id;
			};
			globalThis.cancelAnimationFrame = noop;

			globalThis.AudioContext = class {
				get state() {
					return ctxState;
				}
				sampleRate = 48_000;
				get currentTime() {
					return currentTime;
				}
				destination = {};
				resume = () => Promise.resolve();
				close() {
					closedCtx = true;
					return Promise.resolve();
				}
				createMediaStreamDestination() {
					return {
						stream: { getAudioTracks: () => [], getTracks: () => [] },
					};
				}
				createBuffer(_ch: number, len: number) {
					return { getChannelData: () => new Float32Array(len) };
				}
				createBiquadFilter = makeMockAudioNode;
				createDynamicsCompressor = makeMockAudioNode;
				createGain = makeMockAudioNode;
				createConvolver = makeMockAudioNode;
				createDelay = makeMockAudioNode;
				createBufferSource() {
					return {
						buffer: null,
						connect: noop,
						disconnect: noop,
						start: noop,
						stop: noop,
					};
				}
				decodeAudioData() {
					return Promise.resolve({ duration: 4 });
				}
			} as unknown as typeof AudioContext;

			await expect(
				exportGridVideo({
					tracks: [
						makeTrack({ id: 0, trimEndSec: options.trimEndSec ?? 3 }),
						null,
						null,
						null,
					],
					videoAspectRatio: options.videoAspectRatio,
					videoResolution: options.videoResolution,
				}),
			).rejects.toThrow(expectedError);

			assertAfter({ canvas: createdCanvas, closedCtx, revokedUrl });
		} finally {
			createUrlSpy.mockRestore();
			revokeUrlSpy.mockRestore();
		}
	}

	test("exportGridVideo fails fast and cleans up if AudioContext stays suspended", async () => {
		await runMockVideoExport(
			{
				audioState: "suspended",
				videoAspectRatio: "9:16",
				videoResolution: "1080p",
			},
			({ canvas, closedCtx, revokedUrl }) => {
				expect(canvas.width).toBe(1080);
				expect(canvas.height).toBe(1920);
				expect(closedCtx).toBe(true);
				expect(revokedUrl).toBe("blob:export-track-0");
			},
			"Audio engine could not start for video export",
		);
	});

	test("exportGridVideo rejects and cleans up if recorder.stop() throws at completion", async () => {
		await runMockVideoExport(
			{
				audioState: "running",
				onStopError: new Error("Stop boom"),
				trimEndSec: 1,
			},
			({ closedCtx, revokedUrl }) => {
				expect(closedCtx).toBe(true);
				expect(revokedUrl).toBe("blob:export-track-0");
			},
			"Stop boom",
		);
	});

	test("exportGridVideo rejects and cleans up if MediaRecorder captures 0 bytes", async () => {
		await runMockVideoExport(
			{
				audioState: "running",
				trimEndSec: 1,
			},
			({ closedCtx, revokedUrl }) => {
				expect(closedCtx).toBe(true);
				expect(revokedUrl).toBe("blob:export-track-0");
			},
			"Video export captured no media data",
		);
	});

	test("exportGridVideo fails fast and cleans up if AudioContext suspends mid-export", async () => {
		await runMockVideoExport(
			{
				audioState: "running",
				suspendOnRender: true,
				trimEndSec: 2,
			},
			({ closedCtx, revokedUrl }) => {
				expect(closedCtx).toBe(true);
				expect(revokedUrl).toBe("blob:export-track-0");
			},
			"Audio engine paused during video export",
		);
	});
});
