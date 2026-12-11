export type VocalTonePreset = "natural" | "warm" | "bright" | "radio";

export interface TrackEffects {
	reverb: number;
	echo: number;
	echoTimeMs: number;
	tone: VocalTonePreset;
	compressor: boolean;
	eqBassDb: number;
	eqMidDb: number;
	eqHighDb: number;
}

export type TrackEffectsScope = "fx" | "eq";

interface FxPresetOption {
	id: string;
	label: string;
	effects: TrackEffects;
}

export const MIN_ECHO_MS = 80;
export const MAX_ECHO_MS = 600;
export const MIN_EQ_DB = -12;
export const MAX_EQ_DB = 12;

const DEFAULT_EQ = {
	eqBassDb: 0,
	eqMidDb: 0,
	eqHighDb: 0,
} as const;

export const DEFAULT_EFFECTS: TrackEffects = {
	reverb: 0,
	echo: 0,
	echoTimeMs: 260,
	tone: "natural",
	compressor: false,
	...DEFAULT_EQ,
};

export const TONE_PRESETS: readonly {
	value: VocalTonePreset;
	label: string;
}[] = [
	{ value: "natural", label: "Natural" },
	{ value: "warm", label: "Warm" },
	{ value: "bright", label: "Bright" },
	{ value: "radio", label: "Lo-Fi Radio" },
];

export const FX_PRESETS: readonly FxPresetOption[] = [
	{ id: "dry", label: "Dry", effects: DEFAULT_EFFECTS },
	{
		id: "studio",
		label: "Studio",
		effects: {
			reverb: 0.14,
			echo: 0,
			echoTimeMs: 260,
			tone: "natural",
			compressor: true,
			...DEFAULT_EQ,
		},
	},
	{
		id: "chamber",
		label: "Chamber",
		effects: {
			reverb: 0.26,
			echo: 0,
			echoTimeMs: 260,
			tone: "warm",
			compressor: true,
			...DEFAULT_EQ,
		},
	},
	{
		id: "hall",
		label: "Studio Hall",
		effects: {
			reverb: 0.38,
			echo: 0,
			echoTimeMs: 260,
			tone: "bright",
			compressor: true,
			...DEFAULT_EQ,
		},
	},
	{
		id: "chapel",
		label: "Chapel",
		effects: {
			reverb: 0.48,
			echo: 0.1,
			echoTimeMs: 210,
			tone: "warm",
			compressor: true,
			...DEFAULT_EQ,
		},
	},
	{
		id: "concert-hall",
		label: "Concert Hall",
		effects: {
			reverb: 0.58,
			echo: 0.16,
			echoTimeMs: 290,
			tone: "natural",
			compressor: true,
			...DEFAULT_EQ,
		},
	},
	{
		id: "cathedral",
		label: "Cathedral",
		effects: {
			reverb: 0.72,
			echo: 0.25,
			echoTimeMs: 360,
			tone: "natural",
			compressor: true,
			...DEFAULT_EQ,
		},
	},
];

const VALID_TONES = new Set<VocalTonePreset>(
	TONE_PRESETS.map((tone) => tone.value),
);

function clampEqDb(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.round(Math.min(MAX_EQ_DB, Math.max(MIN_EQ_DB, value))) || 0;
}

/** Normalizes and clamps partial track effects to valid studio bounds. */
export function clampEffects(raw?: Partial<TrackEffects> | null): TrackEffects {
	const reverb = clampUnit(raw?.reverb, DEFAULT_EFFECTS.reverb);
	const echo = clampUnit(raw?.echo, DEFAULT_EFFECTS.echo);
	const echoTimeMs =
		typeof raw?.echoTimeMs === "number" && Number.isFinite(raw.echoTimeMs)
			? Math.round(Math.min(MAX_ECHO_MS, Math.max(MIN_ECHO_MS, raw.echoTimeMs)))
			: DEFAULT_EFFECTS.echoTimeMs;
	const tone =
		raw?.tone && VALID_TONES.has(raw.tone) ? raw.tone : DEFAULT_EFFECTS.tone;

	return {
		reverb,
		echo,
		echoTimeMs,
		tone,
		compressor: Boolean(raw?.compressor),
		eqBassDb: clampEqDb(raw?.eqBassDb),
		eqMidDb: clampEqDb(raw?.eqMidDb),
		eqHighDb: clampEqDb(raw?.eqHighDb),
	};
}

/** Returns true when any FX drawer setting (reverb, echo, tone, leveler) is active. */
export function hasActiveFx(effects: TrackEffects): boolean {
	return (
		effects.reverb > 0.01 ||
		effects.echo > 0.01 ||
		effects.tone !== "natural" ||
		effects.compressor
	);
}

/** Returns true when any 3-band EQ slider differs from 0 dB. */
export function hasActiveEq(effects: TrackEffects): boolean {
	return (
		effects.eqBassDb !== 0 || effects.eqMidDb !== 0 || effects.eqHighDb !== 0
	);
}

/** Returns true when any sound effect, tone shaping, or EQ is active on a track. */
export function hasActiveEffects(effects: TrackEffects): boolean {
	return hasActiveFx(effects) || hasActiveEq(effects);
}

/** Returns true when two tracks match on FX settings (reverb, echo, tone, leveler). */
export function areFxSettingsEqual(a: TrackEffects, b: TrackEffects): boolean {
	return (
		Math.abs(a.reverb - b.reverb) < 0.01 &&
		Math.abs(a.echo - b.echo) < 0.01 &&
		((a.echo <= 0.01 && b.echo <= 0.01) || a.echoTimeMs === b.echoTimeMs) &&
		a.tone === b.tone &&
		a.compressor === b.compressor
	);
}

/** Returns true when two tracks match on 3-band EQ settings. */
export function areEqSettingsEqual(a: TrackEffects, b: TrackEffects): boolean {
	return (
		a.eqBassDb === b.eqBassDb &&
		a.eqMidDb === b.eqMidDb &&
		a.eqHighDb === b.eqHighDb
	);
}

/** Returns true when two track effect configurations match audibly within slider tolerance. */
export function areEffectsEqual(a: TrackEffects, b: TrackEffects): boolean {
	return areFxSettingsEqual(a, b) && areEqSettingsEqual(a, b);
}

/** Copies only the FX or EQ fields from source onto target while preserving the other scope. */
export function mergeEffectsScope(
	target: TrackEffects,
	source: TrackEffects,
	scope: TrackEffectsScope,
): TrackEffects {
	const next = clampEffects(source);
	if (scope === "eq") {
		return {
			...target,
			eqBassDb: next.eqBassDb,
			eqMidDb: next.eqMidDb,
			eqHighDb: next.eqHighDb,
		};
	}
	return {
		...target,
		reverb: next.reverb,
		echo: next.echo,
		echoTimeMs: next.echoTimeMs,
		tone: next.tone,
		compressor: next.compressor,
	};
}

/** Returns the matching FX preset id, or null when FX settings differ from all presets. */
export function findFxPresetId(effects: TrackEffects): string | null {
	return (
		FX_PRESETS.find((preset) => areFxSettingsEqual(effects, preset.effects))
			?.id ?? null
	);
}

const impulseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function getReverbImpulse(audioCtx: BaseAudioContext): AudioBuffer {
	const cached = impulseCache.get(audioCtx);
	if (cached) return cached;

	const durationSec = 2.1;
	const decay = 2.6;
	const length = Math.floor(audioCtx.sampleRate * durationSec);
	const buffer = audioCtx.createBuffer(2, length, audioCtx.sampleRate);

	for (let ch = 0; ch < 2; ch++) {
		const channelData = buffer.getChannelData(ch);
		for (let i = 0; i < length; i++) {
			const progress = i / length;
			// Smooth early onset + exponential tail so vocals never click on consonants.
			const envelope =
				Math.min(1, i / (audioCtx.sampleRate * 0.015)) *
				(1 - progress) ** decay;
			channelData[i] = (Math.random() * 2 - 1) * envelope;
		}
	}

	impulseCache.set(audioCtx, buffer);
	return buffer;
}

export interface TrackFxNodeGraph {
	updateEffects: (effects: TrackEffects) => void;
	setLevel: (linearGain: number, rampSec?: number, atTime?: number) => void;
	dispose: () => void;
}

export interface BoundMediaSource {
	ctx: AudioContext;
	source: MediaElementAudioSourceNode;
}

export interface BoundSlotFx {
	element: HTMLMediaElement;
	ctx: AudioContext;
	fx: TrackFxNodeGraph;
}

/** Clamps a numeric value to [0, 1], returning fallback when non-finite or non-numeric. */
export function clampUnit(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value)
		? Math.min(1, Math.max(0, value))
		: fallback;
}

/** Binds or detaches a media element's Web Audio FX chain while never creating duplicate MediaElementAudioSourceNodes. */
export function syncMediaElementFx<K>(options: {
	slot: K;
	element: HTMLMediaElement | null;
	audioCtx: AudioContext | null;
	sources: WeakMap<HTMLMediaElement, BoundMediaSource>;
	slotFx: Map<K, BoundSlotFx>;
	effects: TrackEffects;
	volume: number;
	muted: boolean;
}): void {
	const { slot, element, audioCtx, sources, slotFx, effects, volume, muted } =
		options;
	const existingSlotFx = slotFx.get(slot);

	if (!element) {
		if (existingSlotFx) {
			existingSlotFx.fx.dispose();
			slotFx.delete(slot);
		}
		return;
	}

	const activeCtx = audioCtx && audioCtx.state !== "closed" ? audioCtx : null;
	const safeVolume = clampUnit(volume, 1);
	const targetLevel = muted ? 0 : safeVolume;
	if (
		existingSlotFx &&
		existingSlotFx.element === element &&
		existingSlotFx.ctx === activeCtx
	) {
		element.volume = 1;
		element.muted = false;
		existingSlotFx.fx.updateEffects(effects);
		existingSlotFx.fx.setLevel(targetLevel);
		return;
	}

	if (existingSlotFx) {
		existingSlotFx.fx.dispose();
		slotFx.delete(slot);
	}

	if (activeCtx) {
		let sourceEntry = sources.get(element);
		if (!sourceEntry) {
			try {
				const source = activeCtx.createMediaElementSource(element);
				sourceEntry = { ctx: activeCtx, source };
				sources.set(element, sourceEntry);
			} catch {
				// HTMLMediaElement can only be bound once; fall back to native element audio.
				sourceEntry = undefined;
			}
		}

		if (sourceEntry && sourceEntry.ctx === activeCtx) {
			element.volume = 1;
			element.muted = false;
			const fx = createTrackFxChain(
				activeCtx,
				sourceEntry.source,
				activeCtx.destination,
				effects,
				targetLevel,
			);
			slotFx.set(slot, { element, ctx: activeCtx, fx });
			return;
		}
	}

	element.volume = safeVolume;
	element.muted = muted;
}

/** Attaches a live or offline Web Audio vocal FX chain (tone EQ, 3-band EQ, compression, reverb, echo) to a source node. */
export function createTrackFxChain(
	audioCtx: BaseAudioContext,
	source: AudioNode,
	destination: AudioNode,
	initialEffects: TrackEffects,
	initialLevel: number,
): TrackFxNodeGraph {
	const lowFilter = audioCtx.createBiquadFilter();
	const highFilter = audioCtx.createBiquadFilter();
	const eqBassFilter = audioCtx.createBiquadFilter();
	eqBassFilter.type = "lowshelf";
	eqBassFilter.frequency.value = 200;
	const eqMidFilter = audioCtx.createBiquadFilter();
	eqMidFilter.type = "peaking";
	eqMidFilter.frequency.value = 1200;
	eqMidFilter.Q.value = 0.8;
	const eqHighFilter = audioCtx.createBiquadFilter();
	eqHighFilter.type = "highshelf";
	eqHighFilter.frequency.value = 5000;
	const compressor = audioCtx.createDynamicsCompressor();
	const makeupGain = audioCtx.createGain();

	const dryGain = audioCtx.createGain();

	const convolver = audioCtx.createConvolver();
	convolver.buffer = getReverbImpulse(audioCtx);
	const reverbDamp = audioCtx.createBiquadFilter();
	reverbDamp.type = "lowpass";
	reverbDamp.frequency.value = 5200;
	const reverbGain = audioCtx.createGain();

	const delayNode = audioCtx.createDelay(1.0);
	const echoFilter = audioCtx.createBiquadFilter();
	echoFilter.type = "lowpass";
	echoFilter.frequency.value = 3200;
	const echoFeedback = audioCtx.createGain();
	const echoGain = audioCtx.createGain();

	const outputGain = audioCtx.createGain();

	// Series tone + 3-band EQ + dynamics
	source.connect(lowFilter);
	lowFilter.connect(highFilter);
	highFilter.connect(eqBassFilter);
	eqBassFilter.connect(eqMidFilter);
	eqMidFilter.connect(eqHighFilter);
	eqHighFilter.connect(compressor);
	compressor.connect(makeupGain);

	// Parallel dry + reverb + echo buses
	makeupGain.connect(dryGain);
	dryGain.connect(outputGain);

	makeupGain.connect(convolver);
	convolver.connect(reverbDamp);
	reverbDamp.connect(reverbGain);
	reverbGain.connect(outputGain);

	makeupGain.connect(delayNode);
	delayNode.connect(echoFilter);
	echoFilter.connect(echoFeedback);
	echoFeedback.connect(delayNode);
	echoFilter.connect(echoGain);
	echoGain.connect(outputGain);

	outputGain.connect(destination);

	const applyTone = (tone: VocalTonePreset, now: number) => {
		switch (tone) {
			case "warm":
				lowFilter.type = "lowshelf";
				lowFilter.frequency.setValueAtTime(180, now);
				lowFilter.gain.setValueAtTime(3.5, now);
				highFilter.type = "highshelf";
				highFilter.frequency.setValueAtTime(6000, now);
				highFilter.Q.setValueAtTime(1, now);
				highFilter.gain.setValueAtTime(-2.5, now);
				break;
			case "bright":
				lowFilter.type = "highpass";
				lowFilter.frequency.setValueAtTime(95, now);
				lowFilter.gain.setValueAtTime(0, now);
				highFilter.type = "peaking";
				highFilter.frequency.setValueAtTime(3500, now);
				highFilter.Q.setValueAtTime(1.1, now);
				highFilter.gain.setValueAtTime(4, now);
				break;
			case "radio":
				lowFilter.type = "highpass";
				lowFilter.frequency.setValueAtTime(340, now);
				lowFilter.gain.setValueAtTime(0, now);
				highFilter.type = "lowpass";
				highFilter.frequency.setValueAtTime(2600, now);
				highFilter.Q.setValueAtTime(1, now);
				highFilter.gain.setValueAtTime(0, now);
				break;
			case "natural":
				lowFilter.type = "allpass";
				lowFilter.frequency.setValueAtTime(1000, now);
				lowFilter.gain.setValueAtTime(0, now);
				highFilter.type = "allpass";
				highFilter.frequency.setValueAtTime(1000, now);
				highFilter.Q.setValueAtTime(1, now);
				highFilter.gain.setValueAtTime(0, now);
				break;
		}
	};

	const setParam = (
		param: AudioParam,
		value: number,
		now: number,
		immediate: boolean,
		tau = 0.015,
	) => {
		if (immediate) {
			param.setValueAtTime(value, now);
		} else {
			param.setTargetAtTime(value, now, tau);
		}
	};

	const applyEffects = (rawEffects: TrackEffects, immediate: boolean) => {
		const fx = clampEffects(rawEffects);
		const now = audioCtx.currentTime;

		applyTone(fx.tone, now);
		setParam(eqBassFilter.gain, fx.eqBassDb, now, immediate);
		setParam(eqMidFilter.gain, fx.eqMidDb, now, immediate);
		setParam(eqHighFilter.gain, fx.eqHighDb, now, immediate);

		compressor.threshold.setValueAtTime(fx.compressor ? -20 : 0, now);
		compressor.knee.setValueAtTime(18, now);
		compressor.ratio.setValueAtTime(fx.compressor ? 4 : 1, now);
		compressor.attack.setValueAtTime(0.005, now);
		compressor.release.setValueAtTime(0.15, now);
		setParam(makeupGain.gain, fx.compressor ? 1.25 : 1, now, immediate);

		setParam(dryGain.gain, 1 - fx.reverb * 0.25, now, immediate);
		setParam(reverbGain.gain, fx.reverb * 0.85, now, immediate);

		setParam(delayNode.delayTime, fx.echoTimeMs / 1000, now, immediate, 0.02);
		const echoActive = fx.echo > 0.01;
		setParam(echoFeedback.gain, echoActive ? 0.34 : 0, now, immediate);
		setParam(echoGain.gain, echoActive ? fx.echo * 0.65 : 0, now, immediate);
	};

	const updateEffects = (rawEffects: TrackEffects) => {
		applyEffects(rawEffects, false);
	};

	const setLevel = (
		linearGain: number,
		rampSec = 0.01,
		atTime = audioCtx.currentTime,
	) => {
		const safeGain = Number.isFinite(linearGain) ? Math.max(0, linearGain) : 0;
		if (rampSec <= 0) {
			outputGain.gain.setValueAtTime(safeGain, atTime);
		} else {
			outputGain.gain.setTargetAtTime(safeGain, atTime, rampSec);
		}
	};

	outputGain.gain.setValueAtTime(
		Number.isFinite(initialLevel) ? Math.max(0, initialLevel) : 0,
		audioCtx.currentTime,
	);
	applyEffects(initialEffects, true);

	const dispose = () => {
		try {
			source.disconnect(lowFilter);
		} catch {
			// Source may already be disconnected when element unmounts.
		}
		lowFilter.disconnect();
		highFilter.disconnect();
		eqBassFilter.disconnect();
		eqMidFilter.disconnect();
		eqHighFilter.disconnect();
		compressor.disconnect();
		makeupGain.disconnect();
		dryGain.disconnect();
		convolver.disconnect();
		reverbDamp.disconnect();
		reverbGain.disconnect();
		delayNode.disconnect();
		echoFilter.disconnect();
		echoFeedback.disconnect();
		echoGain.disconnect();
		outputGain.disconnect();
	};

	return {
		updateEffects,
		setLevel,
		dispose,
	};
}
