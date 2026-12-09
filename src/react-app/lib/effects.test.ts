import { describe, expect, test } from "bun:test";
import {
	type BoundMediaSource,
	type BoundSlotFx,
	clampEffects,
	createTrackFxChain,
	DEFAULT_EFFECTS,
	FX_PRESETS,
	hasActiveEffects,
	syncMediaElementFx,
} from "./effects.ts";

describe("vocal effects helpers", () => {
	test("clamps partial and out-of-range effect settings", () => {
		expect(clampEffects(undefined)).toEqual(DEFAULT_EFFECTS);

		expect(
			clampEffects({
				reverb: 2.5,
				echo: -0.2,
				echoTimeMs: 40,
				tone: "warm",
				compressor: true,
			}),
		).toEqual({
			reverb: 1,
			echo: 0,
			echoTimeMs: 80,
			tone: "warm",
			compressor: true,
		});

		expect(
			clampEffects({
				echoTimeMs: 999,
				tone: "unknown" as never,
			}),
		).toEqual({
			reverb: 0,
			echo: 0,
			echoTimeMs: 600,
			tone: "natural",
			compressor: false,
		});
	});

	test("detects active effects and validates preset definitions", () => {
		expect(hasActiveEffects(DEFAULT_EFFECTS)).toBe(false);
		expect(hasActiveEffects({ ...DEFAULT_EFFECTS, reverb: 0.25 })).toBe(true);
		expect(hasActiveEffects({ ...DEFAULT_EFFECTS, echo: 0.2 })).toBe(true);
		expect(hasActiveEffects({ ...DEFAULT_EFFECTS, tone: "bright" })).toBe(true);
		expect(hasActiveEffects({ ...DEFAULT_EFFECTS, compressor: true })).toBe(
			true,
		);

		const dryPreset = FX_PRESETS.find((preset) => preset.id === "dry");
		expect(dryPreset).toBeDefined();
		if (dryPreset) {
			expect(hasActiveEffects(dryPreset.effects)).toBe(false);
		}
		for (const preset of FX_PRESETS) {
			expect(clampEffects(preset.effects)).toEqual(preset.effects);
		}
	});

	test("syncMediaElementFx never binds createMediaElementSource twice on detach/reattach", () => {
		const boundElements = new WeakSet<HTMLMediaElement>();
		let sourceCalls = 0;
		const makeParam = () => ({
			value: 0,
			setValueAtTime: () => undefined,
			setTargetAtTime: () => undefined,
		});
		const makeNode = () => ({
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
		});

		const createFakeCtx = () =>
			({
				state: "running",
				sampleRate: 48000,
				currentTime: 0,
				destination: {},
				createBuffer: (_ch: number, len: number) => ({
					getChannelData: () => new Float32Array(len),
				}),
				createBiquadFilter: makeNode,
				createDynamicsCompressor: makeNode,
				createGain: makeNode,
				createConvolver: makeNode,
				createDelay: makeNode,
				createMediaElementSource: (el: HTMLMediaElement) => {
					if (boundElements.has(el)) {
						throw new DOMException(
							"HTMLMediaElement already connected",
							"InvalidStateError",
						);
					}
					boundElements.add(el);
					sourceCalls++;
					return makeNode() as unknown as MediaElementAudioSourceNode;
				},
			}) as unknown as AudioContext;

		const ctx1 = createFakeCtx();
		const sources = new WeakMap<HTMLMediaElement, BoundMediaSource>();
		const slotFx = new Map<number, BoundSlotFx>();
		const video = { volume: 0.4, muted: true } as unknown as HTMLMediaElement;

		// Initial mount
		syncMediaElementFx({
			slot: 0,
			element: video,
			audioCtx: ctx1,
			sources,
			slotFx,
			effects: DEFAULT_EFFECTS,
			volume: 0.8,
			muted: false,
		});
		expect(sourceCalls).toBe(1);
		expect(slotFx.has(0)).toBe(true);
		expect(video.volume).toBe(1);
		expect(video.muted).toBe(false);

		// Simulated detach + reattach of the same <video> element (e.g. StrictMode)
		syncMediaElementFx({
			slot: 0,
			element: null,
			audioCtx: ctx1,
			sources,
			slotFx,
			effects: DEFAULT_EFFECTS,
			volume: 0.8,
			muted: false,
		});
		expect(slotFx.has(0)).toBe(false);

		syncMediaElementFx({
			slot: 0,
			element: video,
			audioCtx: ctx1,
			sources,
			slotFx,
			effects: DEFAULT_EFFECTS,
			volume: 0.5,
			muted: false,
		});
		expect(sourceCalls).toBe(1);
		expect(slotFx.has(0)).toBe(true);

		// Different AudioContext falls back to native element volume/mute instead of throwing
		const ctx2 = createFakeCtx();
		syncMediaElementFx({
			slot: 0,
			element: video,
			audioCtx: ctx2,
			sources,
			slotFx,
			effects: DEFAULT_EFFECTS,
			volume: 0.35,
			muted: true,
		});
		expect(sourceCalls).toBe(1);
		expect(slotFx.has(0)).toBe(false);
		expect(video.volume).toBe(0.35);
		expect(video.muted).toBe(true);

		// Out-of-range and non-finite volumes are safely clamped on fallback audio & setLevel
		syncMediaElementFx({
			slot: 0,
			element: video,
			audioCtx: null,
			sources,
			slotFx,
			effects: DEFAULT_EFFECTS,
			volume: 2.5,
			muted: false,
		});
		expect(video.volume).toBe(1);

		syncMediaElementFx({
			slot: 0,
			element: video,
			audioCtx: null,
			sources,
			slotFx,
			effects: DEFAULT_EFFECTS,
			volume: Number.NaN,
			muted: false,
		});
		expect(video.volume).toBe(1);

		const recordedGains: number[] = [];
		const gainProbeCtx = {
			...createFakeCtx(),
			createGain: () => ({
				connect: () => undefined,
				disconnect: () => undefined,
				gain: {
					value: 0,
					setValueAtTime: (v: number) => recordedGains.push(v),
					setTargetAtTime: (v: number) => recordedGains.push(v),
				},
			}),
		} as unknown as AudioContext;
		const fx = createTrackFxChain(
			gainProbeCtx,
			makeNode() as unknown as AudioNode,
			makeNode() as unknown as AudioNode,
			DEFAULT_EFFECTS,
			Number.NaN,
		);
		fx.setLevel(Number.NaN, 0);
		fx.setLevel(-0.5, 0);
		expect(recordedGains.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
		fx.dispose();
	});
});
