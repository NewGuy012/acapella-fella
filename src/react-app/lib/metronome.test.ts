import { afterEach, describe, expect, test } from "bun:test";
import { type BeatEvent, MetronomeEngine } from "./metronome.ts";

describe("MetronomeEngine", () => {
	const originalAudioContext = globalThis.AudioContext;
	const originalSetInterval = globalThis.setInterval;
	const originalClearInterval = globalThis.clearInterval;
	const originalSetTimeout = globalThis.setTimeout;
	const originalClearTimeout = globalThis.clearTimeout;

	afterEach(() => {
		globalThis.AudioContext = originalAudioContext;
		globalThis.setInterval = originalSetInterval;
		globalThis.clearInterval = originalClearInterval;
		globalThis.setTimeout = originalSetTimeout;
		globalThis.clearTimeout = originalClearTimeout;
	});

	test("fires count-in once and skips overdue beats after tab lag", () => {
		let fakeTime = 0;
		let oscCount = 0;
		const timerState = { intervalTick: null as (() => void) | null };
		let nextTimerId = 1;
		const scheduledTimeouts = new Map<
			number,
			{ runAtMs: number; fn: () => void }
		>();

		const fakeParam = () => ({
			setValueAtTime: () => undefined,
			linearRampToValueAtTime: () => undefined,
			exponentialRampToValueAtTime: () => undefined,
		});

		globalThis.AudioContext = class {
			state: AudioContextState = "running";
			destination = {} as AudioDestinationNode;
			get currentTime() {
				return fakeTime;
			}
			resume() {
				return Promise.resolve();
			}
			close() {
				this.state = "closed";
				return Promise.resolve();
			}
			createOscillator() {
				oscCount++;
				return {
					type: "triangle",
					frequency: fakeParam(),
					connect: () => undefined,
					start: () => undefined,
					stop: () => undefined,
				} as unknown as OscillatorNode;
			}
			createGain() {
				return {
					gain: fakeParam(),
					connect: () => undefined,
				} as unknown as GainNode;
			}
		} as unknown as typeof AudioContext;

		globalThis.setInterval = ((fn: () => void) => {
			timerState.intervalTick = fn;
			return nextTimerId++ as unknown as ReturnType<typeof setInterval>;
		}) as unknown as typeof setInterval;
		globalThis.clearInterval = () => {
			timerState.intervalTick = null;
		};

		globalThis.setTimeout = ((fn: () => void, delayMs = 0) => {
			const id = nextTimerId++;
			scheduledTimeouts.set(id, {
				runAtMs: fakeTime * 1000 + delayMs,
				fn,
			});
			return id as unknown as ReturnType<typeof setTimeout>;
		}) as unknown as typeof setTimeout;
		globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
			scheduledTimeouts.delete(id as unknown as number);
		}) as unknown as typeof clearTimeout;

		const flushDueTimers = () => {
			for (const [id, entry] of [...scheduledTimeouts.entries()]) {
				if (entry.runAtMs <= fakeTime * 1000 + 1) {
					scheduledTimeouts.delete(id);
					entry.fn();
				}
			}
		};

		const engine = new MetronomeEngine();
		const beats: BeatEvent[] = [];
		let countInDoneCalls = 0;

		engine.start({
			bpm: 120,
			timeSignature: "4/4",
			audible: true,
			countInBars: 1,
			onBeat: (event) => beats.push(event),
			onCountInComplete: () => {
				countInDoneCalls++;
			},
		});

		// Advance through 4 count-in beats + 1 downbeat (0.5s/beat at 120 BPM)
		for (let step = 0; step <= 4; step++) {
			fakeTime = step * 0.5 + 0.05;
			timerState.intervalTick?.();
			flushDueTimers();
		}

		expect(countInDoneCalls).toBe(1);
		expect(beats.slice(0, 5)).toEqual([
			{ beatInBar: 0, isCountIn: true, countInRemaining: 4 },
			{ beatInBar: 1, isCountIn: true, countInRemaining: 3 },
			{ beatInBar: 2, isCountIn: true, countInRemaining: 2 },
			{ beatInBar: 3, isCountIn: true, countInRemaining: 1 },
			{ beatInBar: 0, isCountIn: false, countInRemaining: 0 },
		]);

		// Simulate 10 seconds of background-tab suspension (20 beats at 120 BPM).
		const oscBeforeLag = oscCount;
		fakeTime += 10;
		timerState.intervalTick?.();
		flushDueTimers();

		expect(countInDoneCalls).toBe(1);
		expect(oscCount - oscBeforeLag).toBeLessThanOrEqual(2);

		engine.dispose();
		expect(scheduledTimeouts.size).toBe(0);
	});
});
