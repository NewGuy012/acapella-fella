import { clampBpm, getBeatIntervalSec, getBeatsPerBar } from "./timeline.ts";
import type { TimeSignature } from "./types.ts";

export interface BeatEvent {
	beatInBar: number;
	isCountIn: boolean;
	countInRemaining: number;
}

interface MetronomeStartInfo {
	audioCtx: AudioContext;
	downbeatAudioTime: number;
}

interface MetronomeStartOptions {
	bpm: number;
	timeSignature: TimeSignature;
	audible: boolean;
	audioCtx?: AudioContext;
	countInBars?: number;
	preRollLeadSec?: number;
	anchorAudioTime?: number;
	startTimelineSec?: number;
	onPreRoll?: (downbeatAudioTime: number) => void;
	onBeat?: (event: BeatEvent) => void;
	onCountInComplete?: (downbeatAudioTime: number) => void;
}

interface ScheduledClick {
	osc: OscillatorNode;
	gain: GainNode;
	noteTime: number;
}

/** Web Audio lookahead metronome and count-in scheduler (never routed to mic recording). */
export class MetronomeEngine {
	private audioCtx: AudioContext | null = null;
	private ownsAudioCtx = false;
	private schedulerTimer: ReturnType<typeof setInterval> | null = null;
	private pendingTimers = new Set<ReturnType<typeof setTimeout>>();
	private scheduledClicks = new Set<ScheduledClick>();

	private running = false;
	private bpm = 100;
	private timeSignature: TimeSignature = "4/4";
	private audible = true;
	private countInTotalBeats = 0;
	private beatCounter = 0;
	private nextNoteTime = 0;
	private countInCompleted = false;

	private onBeat?: (event: BeatEvent) => void;
	private onCountInComplete?: (downbeatAudioTime: number) => void;

	/** Starts clicking immediately or locked to an AudioContext timeline anchor. */
	start(options: MetronomeStartOptions): MetronomeStartInfo | null {
		this.stop();

		const ctx = this.ensureContext(options.audioCtx);
		if (!ctx) return null;
		if (ctx.state === "suspended") {
			void ctx.resume().catch(() => undefined);
		}

		this.bpm = clampBpm(options.bpm);
		this.timeSignature = options.timeSignature;
		this.audible = options.audible;
		this.onBeat = options.onBeat;
		this.onCountInComplete = options.onCountInComplete;

		const beatsPerBar = getBeatsPerBar(this.timeSignature);
		const beatSec = getBeatIntervalSec(this.bpm);
		const countInBars = Math.max(0, options.countInBars ?? 0);
		this.countInTotalBeats = countInBars * beatsPerBar;
		this.countInCompleted = this.countInTotalBeats === 0;

		let downbeatAudioTime: number;
		if (countInBars === 0 && options.anchorAudioTime !== undefined) {
			const startSec = Math.max(0, options.startTimelineSec ?? 0);
			this.configureTimelinePhase(options.anchorAudioTime, startSec, beatSec);
			downbeatAudioTime = options.anchorAudioTime;
		} else {
			const startAudioTime = options.anchorAudioTime ?? ctx.currentTime + 0.04;
			this.beatCounter = 0;
			this.nextNoteTime = startAudioTime;
			downbeatAudioTime = startAudioTime + this.countInTotalBeats * beatSec;

			if (countInBars > 0 && options.onPreRoll) {
				const countInSec = this.countInTotalBeats * beatSec;
				const leadSec = Math.min(
					Math.max(0.05, options.preRollLeadSec ?? 0.5),
					countInSec * 0.75,
				);
				const preRollTime = downbeatAudioTime - leadSec;
				const onPreRoll = options.onPreRoll;
				this.scheduleVisualCallback(preRollTime, () => {
					onPreRoll(downbeatAudioTime);
				});
			}
		}

		this.running = true;
		this.tickScheduler();
		this.schedulerTimer = setInterval(() => this.tickScheduler(), 25);

		return { audioCtx: ctx, downbeatAudioTime };
	}

	/** Re-anchors an active playback metronome to a new AudioContext timeline origin (e.g. loop wrap or restart). */
	reanchor(anchorAudioTime: number, startTimelineSec = 0): void {
		if (!this.running || !this.audioCtx) return;
		this.clearPendingTimers();
		this.cancelFutureClicks();
		this.countInTotalBeats = 0;
		this.countInCompleted = true;
		const beatSec = getBeatIntervalSec(this.bpm);
		this.configureTimelinePhase(
			anchorAudioTime,
			Math.max(0, startTimelineSec),
			beatSec,
		);
		this.tickScheduler();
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
		this.clearPendingTimers();
		this.cancelFutureClicks();
		this.onBeat = undefined;
		this.onCountInComplete = undefined;
	}

	/** Releases an internally created AudioContext when tearing down the studio. */
	dispose(): void {
		this.stop();
		if (this.audioCtx && this.ownsAudioCtx) {
			void this.audioCtx.close().catch(() => undefined);
		}
		this.audioCtx = null;
		this.ownsAudioCtx = false;
	}

	private ensureContext(sharedCtx?: AudioContext): AudioContext | null {
		if (sharedCtx && sharedCtx.state !== "closed") {
			if (this.audioCtx && this.audioCtx !== sharedCtx && this.ownsAudioCtx) {
				void this.audioCtx.close().catch(() => undefined);
			}
			this.audioCtx = sharedCtx;
			this.ownsAudioCtx = false;
			return sharedCtx;
		}
		if (typeof AudioContext === "undefined") return null;
		if (!this.audioCtx || this.audioCtx.state === "closed") {
			try {
				this.audioCtx = new AudioContext();
				this.ownsAudioCtx = true;
			} catch {
				return null;
			}
		}
		return this.audioCtx;
	}

	private configureTimelinePhase(
		anchorAudioTime: number,
		startTimelineSec: number,
		beatSec: number,
	): void {
		if (!this.audioCtx) return;
		const timelineIdx = Math.ceil((startTimelineSec - 1e-4) / beatSec);
		const currentIdx = Math.ceil(
			(this.audioCtx.currentTime - 0.005 - anchorAudioTime) / beatSec,
		);
		const beatIdx = Math.max(0, timelineIdx, currentIdx);
		this.beatCounter = beatIdx;
		this.nextNoteTime = anchorAudioTime + beatIdx * beatSec;
	}

	private clearPendingTimers(): void {
		for (const timer of this.pendingTimers) {
			clearTimeout(timer);
		}
		this.pendingTimers.clear();
	}

	private cancelFutureClicks(): void {
		if (!this.audioCtx) {
			this.scheduledClicks.clear();
			return;
		}
		const now = this.audioCtx.currentTime;
		for (const click of this.scheduledClicks) {
			if (click.noteTime > now) {
				try {
					click.osc.stop(0);
				} catch {
					// Ignore already stopped oscillators.
				}
				click.osc.disconnect?.();
				click.gain.disconnect?.();
			}
			this.scheduledClicks.delete(click);
		}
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
				this.onCountInComplete?.(noteTime);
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

		const entry: ScheduledClick = { osc, gain, noteTime };
		this.scheduledClicks.add(entry);
		osc.onended = () => {
			osc.disconnect?.();
			gain.disconnect?.();
			this.scheduledClicks.delete(entry);
		};
		for (const existing of this.scheduledClicks) {
			if (existing.noteTime + 0.1 < this.audioCtx.currentTime) {
				this.scheduledClicks.delete(existing);
			}
		}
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
