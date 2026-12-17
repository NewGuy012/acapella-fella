import {
	clampUnit,
	createTrackFxChain,
	type TrackFxNodeGraph,
} from "./effects.ts";
import {
	createAbortError,
	extensionForMimeType,
	isAbortError,
	type PlaybackVideoTarget,
	pickRecorderMimeType,
	seekVideoSafely,
	stopMediaStream,
	syncVideoPlayback,
	waitForPlaybackReady,
} from "./media.ts";
import {
	getMasterDuration,
	getTrackStartSec,
	getTrackVideoTime,
	type TimelineTrack,
} from "./timeline.ts";
import {
	getVideoDimensions,
	MAX_TRACK_DURATION_SEC,
	normalizeHexColor,
	SLOT_ACCENTS,
	SYNC_OFFSET_LIMIT_MS,
	type SlotIndex,
	type TrackItem,
	type TrackOutlineMode,
	type VideoAspectRatio,
	type VideoResolution,
} from "./types.ts";

export type ExportKind = "video" | "audio";

interface TrackAudioWindow {
	when: number;
	offset: number;
	duration: number;
}

interface ExportChannel {
	track: TrackItem;
	video: HTMLVideoElement;
	fx: TrackFxNodeGraph;
	audioBuffer: AudioBuffer | null;
	bufferSource: AudioBufferSourceNode | null;
	lastSeekAtMs: number;
	url: string;
}

interface ExportGridOptions {
	tracks: readonly (TrackItem | null)[];
	videoAspectRatio?: VideoAspectRatio;
	videoResolution?: VideoResolution;
	trackOutlineMode?: TrackOutlineMode;
	trackOutlineColor?: string;
	onProgress?: (progress: number) => void;
	signal?: AbortSignal;
}

interface ExportLayout {
	width: number;
	height: number;
	outerPad: number;
	cellGap: number;
	cellWidth: number;
	cellHeight: number;
	cornerRadius: number;
	outlineWidth: number;
	outlineMode: TrackOutlineMode;
	outlineColor: string;
}

const AUDIO_EXPORT_SAMPLE_RATE = 48_000;
const MAX_EXPORT_DURATION_SEC =
	MAX_TRACK_DURATION_SEC + SYNC_OFFSET_LIMIT_MS / 1000;
const RENDER_FALLBACK_MS = 45;
const PRIME_FRAME_TIMEOUT_MS = 350;

function createExportLayout(options: ExportGridOptions): ExportLayout {
	const { width, height } = getVideoDimensions(
		options.videoAspectRatio,
		options.videoResolution,
	);
	const scale = Math.min(width, height) / 720;
	const outerPad = Math.round(20 * scale);
	const cellGap = Math.round(14 * scale);
	return {
		width,
		height,
		outerPad,
		cellGap,
		cellWidth: (width - outerPad * 2 - cellGap) / 2,
		cellHeight: (height - outerPad * 2 - cellGap) / 2,
		cornerRadius: Math.round(16 * scale),
		outlineWidth: Number((2.5 * scale).toFixed(2)),
		outlineMode: options.trackOutlineMode ?? "part",
		outlineColor: normalizeHexColor(options.trackOutlineColor),
	};
}
export const HIDDEN_TAB_EXPORT_ERROR =
	"Video export cancelled because the browser tab was hidden. Keep this tab visible while exporting.";

function createExportCancelledError(): DOMException {
	return createAbortError("Export cancelled");
}

function createHiddenTabExportError(): Error {
	return new Error(HIDDEN_TAB_EXPORT_ERROR);
}

function isDocumentHidden(): boolean {
	return typeof document !== "undefined" && Boolean(document.hidden);
}

function validateExportInputs(options: ExportGridOptions): {
	activeTracks: TrackItem[];
	masterDuration: number;
} {
	if (options.signal?.aborted) {
		throw createExportCancelledError();
	}
	const activeTracks = options.tracks.filter(
		(track): track is TrackItem => track !== null,
	);
	if (activeTracks.length === 0) {
		throw new Error("Record at least one track before exporting.");
	}
	const masterDuration = getMasterDuration(activeTracks);
	if (masterDuration <= 0) {
		throw new Error("Recorded tracks have no playable duration.");
	}
	return { activeTracks, masterDuration };
}

/** Computes AudioBufferSourceNode start time, source offset, and playback duration relative to a timeline cursor. */
export function computeTrackAudioWindow(
	track: TimelineTrack,
	bufferDurationSec: number,
	startMasterSec = 0,
): TrackAudioWindow | null {
	const trimStartSec = getTrackStartSec(track);
	const effectiveEnd = Math.min(track.trimEndSec, bufferDurationSec);
	if (!Number.isFinite(effectiveEnd) || effectiveEnd <= trimStartSec) {
		return null;
	}

	const offsetSec = track.syncOffsetMs / 1000;
	if (startMasterSec <= offsetSec) {
		return {
			when: offsetSec - startMasterSec,
			offset: trimStartSec,
			duration: effectiveEnd - trimStartSec,
		};
	}

	const bufferAdvance = startMasterSec - offsetSec;
	const offset = trimStartSec + bufferAdvance;
	const duration = effectiveEnd - offset;
	if (duration <= 0) return null;
	return { when: 0, offset, duration };
}

function writeAscii(view: DataView, offset: number, text: string): void {
	for (let i = 0; i < text.length; i++) {
		view.setUint8(offset + i, text.charCodeAt(i));
	}
}

/** Encodes a rendered AudioBuffer into a standard 16-bit PCM WAV blob. */
export function encodeAudioBufferToWav(
	buffer: Pick<
		AudioBuffer,
		"numberOfChannels" | "length" | "sampleRate" | "getChannelData"
	>,
): Blob {
	const numChannels = Math.max(1, buffer.numberOfChannels);
	const numFrames = Math.max(0, buffer.length);
	const sampleRate = Math.max(1, Math.round(buffer.sampleRate));
	const bytesPerSample = 2;
	const dataSize = numFrames * numChannels * bytesPerSample;
	if (dataSize > 0xffffffff - 36) {
		throw new Error("Audio mix exceeds the 4 GB WAV file size limit.");
	}
	const arrayBuffer = new ArrayBuffer(44 + dataSize);
	const view = new DataView(arrayBuffer);

	writeAscii(view, 0, "RIFF");
	view.setUint32(4, 36 + dataSize, true);
	writeAscii(view, 8, "WAVE");
	writeAscii(view, 12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, numChannels, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
	view.setUint16(32, numChannels * bytesPerSample, true);
	view.setUint16(34, 16, true);
	writeAscii(view, 36, "data");
	view.setUint32(40, dataSize, true);

	const channels = Array.from({ length: numChannels }, (_, ch) =>
		buffer.getChannelData(ch),
	);
	let writeOffset = 44;
	for (let i = 0; i < numFrames; i++) {
		for (let ch = 0; ch < numChannels; ch++) {
			const sample = channels[ch][i] ?? 0;
			const clamped = Math.max(-1, Math.min(1, sample));
			view.setInt16(
				writeOffset,
				clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
				true,
			);
			writeOffset += 2;
		}
	}

	return new Blob([arrayBuffer], { type: "audio/wav" });
}

function disposeExportVideo(video: HTMLVideoElement): void {
	video.pause();
	video.removeAttribute("src");
	video.load();
	video.remove();
}

function createExportVideoHost(): HTMLDivElement | null {
	if (typeof document === "undefined" || !document.body) return null;
	const host = document.createElement("div");
	host.setAttribute("aria-hidden", "true");
	// Keep export videos attached to the viewport so Chromium/Safari decode frames without visibility throttling.
	host.style.cssText =
		"position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;overflow:hidden;z-index:-1;";
	document.body.append(host);
	return host;
}

function loadExportVideo(
	url: string,
	host: HTMLDivElement | null,
	signal?: AbortSignal,
): Promise<HTMLVideoElement> {
	if (signal?.aborted) {
		return Promise.reject(createExportCancelledError());
	}

	return new Promise((resolve, reject) => {
		const video = document.createElement("video");
		video.src = url;
		video.preload = "auto";
		video.playsInline = true;
		// Keep muted=false so createMediaElementSource forwards audio; output goes only to MediaStreamAudioDestinationNode.
		video.muted = false;
		video.volume = 1;
		host?.append(video);

		let settled = false;
		let canPlayFallbackId: ReturnType<typeof setTimeout> | null = null;
		const cleanup = () => {
			clearTimeout(timeoutId);
			if (canPlayFallbackId !== null) {
				clearTimeout(canPlayFallbackId);
				canPlayFallbackId = null;
			}
			signal?.removeEventListener("abort", onAbort);
			video.oncanplay = null;
			video.oncanplaythrough = null;
			video.onerror = null;
		};

		const succeed = () => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve(video);
		};

		const fail = (error: Error) => {
			if (settled) return;
			settled = true;
			cleanup();
			disposeExportVideo(video);
			reject(error);
		};

		const onAbort = () => fail(createExportCancelledError());
		const timeoutId = setTimeout(
			() => fail(new Error("Timed out decoding track video for export.")),
			15_000,
		);

		signal?.addEventListener("abort", onAbort, { once: true });
		video.oncanplaythrough = succeed;
		video.oncanplay = () => {
			if (settled || canPlayFallbackId !== null) return;
			canPlayFallbackId = setTimeout(succeed, 250);
		};
		video.onerror = () =>
			fail(new Error("Failed to decode track video for export"));
		video.load();
	});
}

function primeVideoFrame(
	video: HTMLVideoElement,
	signal?: AbortSignal,
): Promise<void> {
	if (signal?.aborted) return Promise.reject(createExportCancelledError());

	return new Promise((resolve, reject) => {
		let settled = false;
		let rafId = 0;
		let rvfcId: number | null = null;
		const rvfcVideo = video as HTMLVideoElement & {
			requestVideoFrameCallback?: (cb: () => void) => number;
			cancelVideoFrameCallback?: (id: number) => void;
		};

		const cleanup = () => {
			clearTimeout(timeoutId);
			cancelAnimationFrame(rafId);
			if (rvfcId !== null) {
				rvfcVideo.cancelVideoFrameCallback?.(rvfcId);
			}
			signal?.removeEventListener("abort", onAbort);
			video.removeEventListener("playing", onPlaying);
			video.removeEventListener("error", onDone);
		};

		const finish = () => {
			if (settled) return;
			settled = true;
			cleanup();
			video.pause();
			if (video.playbackRate !== 1) video.playbackRate = 1;
			resolve();
		};

		const onDone = () => finish();
		const onPlaying = () => {
			if (settled) return;
			rafId = requestAnimationFrame(finish);
		};
		const onAbort = () => {
			if (settled) return;
			settled = true;
			cleanup();
			video.pause();
			reject(createExportCancelledError());
		};

		const timeoutId = setTimeout(finish, PRIME_FRAME_TIMEOUT_MS);
		signal?.addEventListener("abort", onAbort, { once: true });
		video.addEventListener("error", onDone, { once: true });

		if (typeof rvfcVideo.requestVideoFrameCallback === "function") {
			rvfcId = rvfcVideo.requestVideoFrameCallback(finish);
		} else {
			video.addEventListener("playing", onPlaying, { once: true });
		}

		video.playbackRate = 1;
		void video.play().catch(finish);
	});
}

function drawCoverVideo(
	ctx: CanvasRenderingContext2D,
	video: HTMLVideoElement,
	x: number,
	y: number,
	w: number,
	h: number,
	mirrored: boolean,
): void {
	const vw = video.videoWidth || w;
	const vh = video.videoHeight || h;
	const scale = Math.max(w / vw, h / vh);
	const drawW = vw * scale;
	const drawH = vh * scale;
	const offsetX = x + (w - drawW) / 2;
	const offsetY = y + (h - drawH) / 2;

	ctx.save();
	if (mirrored) {
		ctx.translate(x + w / 2, y + h / 2);
		ctx.scale(-1, 1);
		ctx.translate(-(x + w / 2), -(y + h / 2));
	}
	ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
	ctx.restore();
}

function drawStageBackground(
	ctx: CanvasRenderingContext2D,
	layout: ExportLayout,
): void {
	const bg = ctx.createLinearGradient(0, 0, layout.width, layout.height);
	bg.addColorStop(0, "#090b16");
	bg.addColorStop(0.55, "#11152c");
	bg.addColorStop(1, "#0b0e1c");
	ctx.fillStyle = bg;
	ctx.fillRect(0, 0, layout.width, layout.height);
}

function paintExportGrid(
	ctx: CanvasRenderingContext2D,
	layout: ExportLayout,
	channels: ReadonlyMap<SlotIndex, ExportChannel>,
	clampedMaster: number,
	shouldPlayVideos: boolean,
	nowMs: number,
): void {
	drawStageBackground(ctx, layout);

	for (const accent of SLOT_ACCENTS) {
		const col = accent.index % 2;
		const row = Math.floor(accent.index / 2);
		const x = layout.outerPad + col * (layout.cellWidth + layout.cellGap);
		const y = layout.outerPad + row * (layout.cellHeight + layout.cellGap);

		ctx.save();
		ctx.beginPath();
		ctx.roundRect(
			x,
			y,
			layout.cellWidth,
			layout.cellHeight,
			layout.cornerRadius,
		);
		ctx.clip();

		const channel = channels.get(accent.index);
		if (channel) {
			const trimStartSec = getTrackStartSec(channel.track);
			const localTime = getTrackVideoTime(
				clampedMaster,
				channel.track.syncOffsetMs,
				trimStartSec,
			);

			if (localTime < trimStartSec) {
				if (!channel.video.paused) channel.video.pause();
				if (channel.video.playbackRate !== 1) channel.video.playbackRate = 1;
				seekVideoSafely(channel.video, trimStartSec, 0.03);
				if (!channel.bufferSource) channel.fx.setLevel(0, 0.01);
				ctx.fillStyle = "#121629";
				ctx.fillRect(x, y, layout.cellWidth, layout.cellHeight);
			} else if (localTime >= channel.track.trimEndSec) {
				if (!channel.video.paused) channel.video.pause();
				if (channel.video.playbackRate !== 1) channel.video.playbackRate = 1;
				if (!channel.bufferSource) channel.fx.setLevel(0, 0.015);
				drawCoverVideo(
					ctx,
					channel.video,
					x,
					y,
					layout.cellWidth,
					layout.cellHeight,
					channel.track.mirrored,
				);
			} else {
				if (shouldPlayVideos) {
					channel.lastSeekAtMs = syncVideoPlayback(channel.video, localTime, {
						allowRateAdjust: Boolean(channel.bufferSource),
						lastSeekAtMs: channel.lastSeekAtMs,
						nowMs,
					});
				} else {
					if (!channel.video.paused) channel.video.pause();
					if (channel.video.playbackRate !== 1) channel.video.playbackRate = 1;
				}
				if (!channel.bufferSource) {
					const targetGain = channel.track.muted
						? 0
						: clampUnit(channel.track.volume, 1);
					channel.fx.setLevel(targetGain, 0.01);
				}
				drawCoverVideo(
					ctx,
					channel.video,
					x,
					y,
					layout.cellWidth,
					layout.cellHeight,
					channel.track.mirrored,
				);
			}
		} else {
			ctx.fillStyle = "rgba(255, 255, 255, 0.03)";
			ctx.fillRect(x, y, layout.cellWidth, layout.cellHeight);
		}

		ctx.restore();

		// Crisp per-slot accent frame
		if (layout.outlineMode !== "none") {
			const strokeColor = !channel
				? "rgba(255, 255, 255, 0.08)"
				: layout.outlineMode === "custom"
					? layout.outlineColor
					: accent.color;
			ctx.save();
			ctx.beginPath();
			ctx.roundRect(
				x,
				y,
				layout.cellWidth,
				layout.cellHeight,
				layout.cornerRadius,
			);
			ctx.lineWidth = layout.outlineWidth;
			ctx.strokeStyle = strokeColor;
			ctx.stroke();
			ctx.restore();
		}
	}
}

/** Renders the synchronized 2x2 grid (honoring volume, mute, FX, sync offsets, and end-trims) into a downloadable video. */
export async function exportGridVideo(
	options: ExportGridOptions,
): Promise<{ blob: Blob; extension: string }> {
	const { activeTracks, masterDuration } = validateExportInputs(options);
	if (isDocumentHidden()) {
		throw createHiddenTabExportError();
	}

	const layout = createExportLayout(options);
	const canvas = document.createElement("canvas");
	canvas.width = layout.width;
	canvas.height = layout.height;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		throw new Error("Canvas 2D context is unavailable.");
	}

	if (typeof AudioContext === "undefined") {
		throw new Error("Web Audio API is unavailable for export.");
	}
	if (typeof canvas.captureStream !== "function") {
		throw new Error("Canvas video capture is not supported in this browser.");
	}
	if (typeof MediaRecorder === "undefined") {
		throw new Error("MediaRecorder is not supported in this browser.");
	}

	let canvasStream: MediaStream | null = null;
	let audioCtx: AudioContext | null = null;
	let audioDest: MediaStreamAudioDestinationNode | null = null;
	let videoHost: HTMLDivElement | null = null;
	const channels = new Map<SlotIndex, ExportChannel>();
	const prepAbort = new AbortController();
	let hiddenDuringPrep = false;

	const onExternalAbort = () => prepAbort.abort();
	const onPrepVisibilityChange = () => {
		if (isDocumentHidden()) {
			hiddenDuringPrep = true;
			prepAbort.abort();
		}
	};
	options.signal?.addEventListener("abort", onExternalAbort, { once: true });
	document.addEventListener("visibilitychange", onPrepVisibilityChange);

	try {
		videoHost = createExportVideoHost();
		canvasStream = canvas.captureStream(30);
		const exportCtx = new AudioContext();
		audioCtx = exportCtx;
		audioDest = exportCtx.createMediaStreamDestination();

		const readinessTargets: PlaybackVideoTarget[] = [];
		const primeTargets: { channel: ExportChannel; targetTimeSec: number }[] =
			[];

		for (const track of activeTracks) {
			if (hiddenDuringPrep || isDocumentHidden()) {
				throw createHiddenTabExportError();
			}
			if (options.signal?.aborted) {
				throw createExportCancelledError();
			}
			const url = URL.createObjectURL(track.blob);
			let video: HTMLVideoElement | null = null;
			try {
				video = await loadExportVideo(url, videoHost, prepAbort.signal);
				const trimStartSec = getTrackStartSec(track);
				const startLocalTime = getTrackVideoTime(
					0,
					track.syncOffsetMs,
					trimStartSec,
				);
				const targetTimeSec =
					startLocalTime >= trimStartSec && startLocalTime < track.trimEndSec
						? startLocalTime
						: trimStartSec;

				let audioBuffer: AudioBuffer | null = null;
				try {
					const rawBytes = await track.blob.arrayBuffer();
					if (hiddenDuringPrep || isDocumentHidden()) {
						throw createHiddenTabExportError();
					}
					if (options.signal?.aborted) {
						throw createExportCancelledError();
					}
					audioBuffer = await audioCtx.decodeAudioData(rawBytes);
				} catch (err) {
					if (isAbortError(err)) {
						throw err;
					}
					if (err instanceof Error && err.message === HIDDEN_TAB_EXPORT_ERROR) {
						throw err;
					}
					audioBuffer = null;
				}

				let fx: TrackFxNodeGraph;
				let bufferSource: AudioBufferSourceNode | null = null;
				if (audioBuffer) {
					video.muted = true;
					bufferSource = audioCtx.createBufferSource();
					bufferSource.buffer = audioBuffer;
					fx = createTrackFxChain(
						audioCtx,
						bufferSource,
						audioDest,
						track.effects,
						0,
					);
				} else {
					const source = audioCtx.createMediaElementSource(video);
					fx = createTrackFxChain(
						audioCtx,
						source,
						audioDest,
						track.effects,
						0,
					);
				}

				const channel: ExportChannel = {
					track,
					video,
					fx,
					audioBuffer,
					bufferSource,
					lastSeekAtMs: Number.NEGATIVE_INFINITY,
					url,
				};
				channels.set(track.id, channel);
				readinessTargets.push({ video, targetTimeSec });
				if (
					startLocalTime >= trimStartSec &&
					startLocalTime < track.trimEndSec
				) {
					primeTargets.push({ channel, targetTimeSec });
				}
			} catch (err) {
				if (video) {
					disposeExportVideo(video);
				}
				URL.revokeObjectURL(url);
				throw err;
			}
		}

		await waitForPlaybackReady({
			audioCtx: exportCtx,
			targets: readinessTargets,
			signal: prepAbort.signal,
		});
		if (exportCtx.state !== "running") {
			throw new Error(
				"Audio engine could not start for video export. Click Export again while this tab is active.",
			);
		}

		await Promise.all(
			primeTargets.map(({ channel }) =>
				primeVideoFrame(channel.video, prepAbort.signal),
			),
		);

		const reseekTargets = primeTargets
			.filter(
				({ channel, targetTimeSec }) =>
					Math.abs(channel.video.currentTime - targetTimeSec) > 0.12,
			)
			.map(({ channel, targetTimeSec }) => ({
				video: channel.video,
				targetTimeSec,
			}));
		if (reseekTargets.length > 0) {
			await waitForPlaybackReady({
				audioCtx: null,
				targets: reseekTargets,
				signal: prepAbort.signal,
			});
		}

		if (hiddenDuringPrep || isDocumentHidden()) {
			throw createHiddenTabExportError();
		}

		options.signal?.removeEventListener("abort", onExternalAbort);
		document.removeEventListener("visibilitychange", onPrepVisibilityChange);

		// Populate initial frame on canvas before MediaRecorder captures stream.
		paintExportGrid(ctx, layout, channels, 0, false, performance.now());

		const combinedStream = new MediaStream([
			...canvasStream.getVideoTracks(),
			...audioDest.stream.getAudioTracks(),
		]);

		const pixelCount = layout.width * layout.height;
		const videoBitsPerSecond =
			pixelCount > 1280 * 720
				? 6_000_000
				: pixelCount < 1280 * 720
					? 2_500_000
					: 4_000_000;
		const mimeChoice = pickRecorderMimeType();
		const recorder = mimeChoice.mimeType
			? new MediaRecorder(combinedStream, {
					mimeType: mimeChoice.mimeType,
					videoBitsPerSecond,
					audioBitsPerSecond: 128_000,
				})
			: new MediaRecorder(combinedStream);

		const chunks: BlobPart[] = [];
		recorder.ondataavailable = (event) => {
			if (event.data.size > 0) chunks.push(event.data);
		};

		const resultBlob = await new Promise<Blob>((resolve, reject) => {
			if (isDocumentHidden()) {
				reject(createHiddenTabExportError());
				return;
			}
			if (options.signal?.aborted) {
				reject(createExportCancelledError());
				return;
			}

			let rafId = 0;
			let fallbackTimerId: ReturnType<typeof setTimeout> | undefined;
			let stopped = false;
			let settled = false;

			const stopMedia = (rejectOnStopError = false) => {
				if (stopped) return;
				stopped = true;
				cancelAnimationFrame(rafId);
				if (fallbackTimerId !== undefined) {
					clearTimeout(fallbackTimerId);
					fallbackTimerId = undefined;
				}
				for (const channel of channels.values()) {
					channel.fx.setLevel(0, 0.01);
					if (channel.bufferSource) {
						try {
							channel.bufferSource.stop(0);
						} catch {
							// Ignore source already stopped or not yet started.
						}
					}
					channel.video.pause();
					if (channel.video.playbackRate !== 1) {
						channel.video.playbackRate = 1;
					}
				}
				if (recorder.state === "inactive") {
					if (rejectOnStopError) {
						rejectExport(
							new Error("MediaRecorder stopped unexpectedly during export."),
						);
					}
					return;
				}
				try {
					recorder.stop();
				} catch (err) {
					if (rejectOnStopError) {
						rejectExport(
							err instanceof Error
								? err
								: new Error("Failed to finalize video export."),
						);
					}
				}
			};

			const cleanupListeners = () => {
				options.signal?.removeEventListener("abort", onAbort);
				document.removeEventListener("visibilitychange", onVisibilityChange);
			};

			const rejectExport = (error: Error) => {
				if (settled) return;
				settled = true;
				cleanupListeners();
				reject(error);
			};

			const checkExportInterrupted = (): boolean => {
				if (isDocumentHidden()) {
					rejectExport(createHiddenTabExportError());
					stopMedia();
					return true;
				}
				if (exportCtx.state !== "running") {
					rejectExport(
						new Error(
							"Audio engine paused during video export. Keep audio active and try again.",
						),
					);
					stopMedia();
					return true;
				}
				return false;
			};

			const onAbort = () => {
				stopMedia();
				rejectExport(createExportCancelledError());
			};

			const onVisibilityChange = () => {
				if (isDocumentHidden()) {
					checkExportInterrupted();
				}
			};

			options.signal?.addEventListener("abort", onAbort, { once: true });
			document.addEventListener("visibilitychange", onVisibilityChange);

			recorder.onstop = () => {
				if (settled) return;
				if (checkExportInterrupted()) return;
				if (options.signal?.aborted) {
					stopMedia();
					rejectExport(createExportCancelledError());
					return;
				}
				const blob = new Blob(chunks, {
					type: recorder.mimeType || mimeChoice.mimeType || "video/webm",
				});
				if (blob.size === 0) {
					stopMedia();
					rejectExport(
						new Error("Video export captured no media data. Please try again."),
					);
					return;
				}
				settled = true;
				cleanupListeners();
				stopMedia();
				resolve(blob);
			};

			recorder.onerror = () => {
				stopMedia();
				rejectExport(new Error("MediaRecorder failed while exporting."));
			};

			try {
				recorder.start(250);
			} catch (err) {
				stopMedia();
				rejectExport(
					err instanceof Error
						? err
						: new Error("Failed to start MediaRecorder for export."),
				);
				return;
			}
			const exportStartAudioTime = exportCtx.currentTime + 0.04;
			for (const channel of channels.values()) {
				if (!channel.bufferSource || !channel.audioBuffer) continue;
				const window = computeTrackAudioWindow(
					channel.track,
					channel.audioBuffer.duration,
				);
				if (!window) continue;
				const targetGain = channel.track.muted
					? 0
					: clampUnit(channel.track.volume, 1);
				const startAt = exportStartAudioTime + window.when;
				channel.fx.setLevel(targetGain, 0, startAt);
				channel.fx.setLevel(0, 0.015, startAt + window.duration);
				channel.bufferSource.start(startAt, window.offset, window.duration);
			}

			const scheduleNextFrame = () => {
				if (stopped) return;
				cancelAnimationFrame(rafId);
				if (fallbackTimerId !== undefined) {
					clearTimeout(fallbackTimerId);
				}
				rafId = requestAnimationFrame(renderFrame);
				fallbackTimerId = setTimeout(renderFrame, RENDER_FALLBACK_MS);
			};

			const renderFrame = () => {
				if (stopped) return;
				cancelAnimationFrame(rafId);
				if (fallbackTimerId !== undefined) {
					clearTimeout(fallbackTimerId);
					fallbackTimerId = undefined;
				}
				if (checkExportInterrupted()) return;

				const hasStarted = exportCtx.currentTime >= exportStartAudioTime;
				const elapsedSec = hasStarted
					? exportCtx.currentTime - exportStartAudioTime
					: 0;
				const clampedMaster = Math.min(masterDuration, elapsedSec);

				paintExportGrid(
					ctx,
					layout,
					channels,
					clampedMaster,
					hasStarted,
					performance.now(),
				);

				options.onProgress?.(Math.min(1, clampedMaster / masterDuration));

				if (elapsedSec >= masterDuration) {
					options.onProgress?.(1);
					stopMedia(true);
					return;
				}

				scheduleNextFrame();
			};

			scheduleNextFrame();
		});

		return {
			blob: resultBlob,
			extension: extensionForMimeType(resultBlob.type || mimeChoice.mimeType),
		};
	} catch (err) {
		if (hiddenDuringPrep || isDocumentHidden()) {
			throw createHiddenTabExportError();
		}
		throw err;
	} finally {
		options.signal?.removeEventListener("abort", onExternalAbort);
		document.removeEventListener("visibilitychange", onPrepVisibilityChange);
		stopMediaStream(canvasStream);
		stopMediaStream(audioDest?.stream);
		for (const channel of channels.values()) {
			channel.fx.dispose();
			disposeExportVideo(channel.video);
			URL.revokeObjectURL(channel.url);
		}
		videoHost?.remove();
		await audioCtx?.close().catch(() => undefined);
	}
}

/** Mixes all active tracks offline (honoring volume, mute, FX, sync offsets, and end-trims) into a stereo WAV blob. */
export async function exportGridAudio(
	options: ExportGridOptions,
): Promise<{ blob: Blob; extension: string }> {
	const { activeTracks, masterDuration } = validateExportInputs(options);
	if (masterDuration > MAX_EXPORT_DURATION_SEC) {
		throw new Error(
			`Recording exceeds the ${Math.round(MAX_TRACK_DURATION_SEC / 60)}-minute audio export limit.`,
		);
	}

	if (typeof OfflineAudioContext === "undefined") {
		throw new Error("Offline Web Audio API is unavailable for audio export.");
	}

	const totalFrames = Math.max(
		1,
		Math.ceil(masterDuration * AUDIO_EXPORT_SAMPLE_RATE),
	);
	const offlineCtx = new OfflineAudioContext(
		2,
		totalFrames,
		AUDIO_EXPORT_SAMPLE_RATE,
	);
	options.onProgress?.(0);

	const audibleTracks = activeTracks.filter(
		(track) => !track.muted && track.volume > 0,
	);

	for (let i = 0; i < audibleTracks.length; i++) {
		if (options.signal?.aborted) {
			throw createExportCancelledError();
		}
		const track = audibleTracks[i];
		const rawBytes = await track.blob.arrayBuffer();
		if (options.signal?.aborted) {
			throw createExportCancelledError();
		}

		let decoded: AudioBuffer;
		try {
			decoded = await offlineCtx.decodeAudioData(rawBytes);
		} catch {
			throw new Error("Failed to decode track audio for export.");
		}
		if (options.signal?.aborted) {
			throw createExportCancelledError();
		}

		const window = computeTrackAudioWindow(track, decoded.duration);
		if (window) {
			const source = offlineCtx.createBufferSource();
			source.buffer = decoded;
			const targetGain = clampUnit(track.volume, 1);
			const fx = createTrackFxChain(
				offlineCtx,
				source,
				offlineCtx.destination,
				track.effects,
				window.when === 0 ? targetGain : 0,
			);
			if (window.when > 0) {
				fx.setLevel(targetGain, 0, window.when);
			}
			fx.setLevel(0, 0.015, window.when + window.duration);
			source.start(window.when, window.offset, window.duration);
		}

		options.onProgress?.(0.1 + 0.55 * ((i + 1) / audibleTracks.length));
	}

	if (options.signal?.aborted) {
		throw createExportCancelledError();
	}
	options.onProgress?.(0.7);

	const rendered = await offlineCtx.startRendering();
	if (options.signal?.aborted) {
		throw createExportCancelledError();
	}
	options.onProgress?.(0.92);

	const blob = encodeAudioBufferToWav(rendered);
	options.onProgress?.(1);
	return { blob, extension: "wav" };
}
