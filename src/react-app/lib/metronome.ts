import { clampBpm, getBeatIntervalSec, getBeatsPerBar } from "./timeline.ts";
import type { TimeSignature } from "./types.ts";

export interface BeatEvent {
	beatInBar: number;
	beatsPerBar: number;
	isCountIn: boolean;
	countInRemaining: number;
}

export interface MetronomeStartOptions {
	bpm: number;
	timeSignature: TimeSignature;
	audible: boolean;
	countInBars?: number;
	onBeat?: (event: BeatEvent) => void;
	onCountInComplete?: () => void;
}

/** Web Audio lookahead metronome and count-in scheduler (never routed to mic recording). */
export class MetronomeEngine {
	private audioCtx: AudioContext | null = null;
	private schedulerTimer: ReturnType<typeof setInterval> | null = null;
	private pendingTimers = new Set<ReturnType<typeof setTimeout>>();

	private running = false;
	private bpm = 100;
	private timeSignature: TimeSignature = "4/4";
	private audible = true;
	private countInTotalBeats = 0;
	private beatCounter = 0;
	private nextNoteTime = 0;
	private countInCompleted = false;

	private onBeat?: (event: BeatEvent) => void;
	private onCountInComplete?: () => void;

	/** Starts clicking immediately, with optional count-in bars before signaling completion. */
	start(options: MetronomeStartOptions): void {
		this.stop();

		const ctx = this.ensureContext();
		if (!ctx) return;
		if (ctx.state === "suspended") {
			void ctx.resume().catch(() => undefined);
		}

		this.bpm = clampBpm(options.bpm);
		this.timeSignature = options.timeSignature;
		this.audible = options.audible;
		this.onBeat = options.onBeat;
		this.onCountInComplete = options.onCountInComplete;

		const beatsPerBar = getBeatsPerBar(this.timeSignature);
		const countInBars = Math.max(0, options.countInBars ?? 0);
		this.countInTotalBeats = countInBars * beatsPerBar;
		this.countInCompleted = this.countInTotalBeats === 0;
		this.beatCounter = 0;
		this.nextNoteTime = ctx.currentTime + 0.04;
		this.running = true;

		this.tickScheduler();
		this.schedulerTimer = setInterval(() => this.tickScheduler(), 25);
	}

	/** Updates live tempo, time signature, or audibility without restarting playback. */
	update(
		patch: Partial<
			Pick<MetronomeStartOptions, "bpm" | "timeSignature" | "audible">
		>,
	): void {
		if (patch.bpm !== undefined) this.bpm = clampBpm(patch.bpm);
		if (patch.timeSignature !== undefined) {
			this.timeSignature = patch.timeSignature;
		}
		if (patch.audible !== undefined) this.audible = patch.audible;
	}

	/** Stops scheduling clicks and cancels pending visual beat timers. */
	stop(): void {
		this.running = false;
		if (this.schedulerTimer !== null) {
			clearInterval(this.schedulerTimer);
			this.schedulerTimer = null;
		}
		for (const timer of this.pendingTimers) {
			clearTimeout(timer);
		}
		this.pendingTimers.clear();
		this.onBeat = undefined;
		this.onCountInComplete = undefined;
	}

	/** Releases the underlying AudioContext when tearing down the studio. */
	dispose(): void {
		this.stop();
		if (this.audioCtx) {
			void this.audioCtx.close().catch(() => undefined);
			this.audioCtx = null;
		}
	}

	private ensureContext(): AudioContext | null {
		if (typeof AudioContext === "undefined") return null;
		if (!this.audioCtx || this.audioCtx.state === "closed") {
			try {
				this.audioCtx = new AudioContext();
			} catch {
				return null;
			}
		}
		return this.audioCtx;
	}

	private tickScheduler(): void {
		if (!this.running || !this.audioCtx) return;

		const now = this.audioCtx.currentTime;
		const beatSec = getBeatIntervalSec(this.bpm);
		if (now - this.nextNoteTime > beatSec) {
			// Skip overdue beats after background-tab throttling so resuming doesn't burst clicks.
			const skippedBeats = Math.floor((now - this.nextNoteTime) / beatSec);
			this.nextNoteTime += skippedBeats * beatSec;
			this.beatCounter += skippedBeats;
		}

		const lookaheadSec = 0.1;
		while (this.nextNoteTime < now + lookaheadSec) {
			this.scheduleCurrentBeat(this.nextNoteTime);
			this.nextNoteTime += beatSec;
			this.beatCounter++;
		}
	}

	private scheduleCurrentBeat(noteTime: number): void {
		if (!this.audioCtx) return;
		const beatsPerBar = getBeatsPerBar(this.timeSignature);
		const isCountIn = this.beatCounter < this.countInTotalBeats;
		const beatIndex = this.beatCounter;

		if (!isCountIn && !this.countInCompleted) {
			this.countInCompleted = true;
			this.scheduleVisualCallback(noteTime, () => {
				this.onCountInComplete?.();
			});
		}

		const beatInBar = beatIndex % beatsPerBar;
		if (this.audible) {
			this.triggerClickSound(noteTime, beatInBar);
		}

		const countInRemaining = isCountIn ? this.countInTotalBeats - beatIndex : 0;

		this.scheduleVisualCallback(noteTime, () => {
			this.onBeat?.({
				beatInBar,
				beatsPerBar,
				isCountIn,
				countInRemaining,
			});
		});
	}

	private triggerClickSound(noteTime: number, beatInBar: number): void {
		if (!this.audioCtx) return;
		const osc = this.audioCtx.createOscillator();
		const gain = this.audioCtx.createGain();

		const isDownbeat = beatInBar === 0;
		const isCompoundAccent = this.timeSignature === "6/8" && beatInBar === 3;
		const frequency = isDownbeat ? 1100 : isCompoundAccent ? 880 : 720;
		const peakGain = isDownbeat ? 0.45 : isCompoundAccent ? 0.32 : 0.24;

		osc.type = "triangle";
		osc.frequency.setValueAtTime(frequency, noteTime);

		gain.gain.setValueAtTime(0.0001, noteTime);
		gain.gain.linearRampToValueAtTime(peakGain, noteTime + 0.002);
		gain.gain.exponentialRampToValueAtTime(0.0001, noteTime + 0.05);

		osc.connect(gain);
		gain.connect(this.audioCtx.destination);
		osc.start(noteTime);
		osc.stop(noteTime + 0.055);
	}

	private scheduleVisualCallback(noteTime: number, fn: () => void): void {
		if (!this.audioCtx) return;
		const delayMs = Math.max(0, (noteTime - this.audioCtx.currentTime) * 1000);
		const timer = setTimeout(() => {
			this.pendingTimers.delete(timer);
			if (this.running) fn();
		}, delayMs);
		this.pendingTimers.add(timer);
	}
}
