import { createTrackFxChain, type TrackFxNodeGraph } from "./effects.ts";
import { extensionForMimeType, pickRecorderMimeType } from "./media.ts";
import { getMasterDuration, getTrackVideoTime } from "./timeline.ts";
import { SLOT_ACCENTS, type SlotIndex, type TrackItem } from "./types.ts";

interface ExportChannel {
	slot: SlotIndex;
	track: TrackItem;
	video: HTMLVideoElement;
	fx: TrackFxNodeGraph;
	url: string;
}

export interface ExportGridOptions {
	tracks: readonly (TrackItem | null)[];
	onProgress?: (progress: number) => void;
	signal?: AbortSignal;
}

const EXPORT_WIDTH = 1280;
const EXPORT_HEIGHT = 720;
const OUTER_PAD = 20;
const CELL_GAP = 14;
const CELL_WIDTH = (EXPORT_WIDTH - OUTER_PAD * 2 - CELL_GAP) / 2;
const CELL_HEIGHT = (EXPORT_HEIGHT - OUTER_PAD * 2 - CELL_GAP) / 2;

function loadExportVideo(
	url: string,
	signal?: AbortSignal,
): Promise<HTMLVideoElement> {
	if (signal?.aborted) {
		return Promise.reject(new DOMException("Export cancelled", "AbortError"));
	}

	return new Promise((resolve, reject) => {
		const video = document.createElement("video");
		video.src = url;
		video.preload = "auto";
		video.playsInline = true;
		// Keep muted=false so createMediaElementSource forwards audio; output goes only to MediaStreamAudioDestinationNode.
		video.muted = false;
		video.volume = 1;

		let settled = false;
		const cleanup = () => {
			clearTimeout(timeoutId);
			signal?.removeEventListener("abort", onAbort);
			video.oncanplay = null;
			video.onerror = null;
		};

		const fail = (error: Error) => {
			if (settled) return;
			settled = true;
			cleanup();
			video.removeAttribute("src");
			video.load();
			reject(error);
		};

		const onAbort = () =>
			fail(new DOMException("Export cancelled", "AbortError"));
		const timeoutId = setTimeout(
			() => fail(new Error("Timed out decoding track video for export.")),
			15_000,
		);

		signal?.addEventListener("abort", onAbort, { once: true });
		video.oncanplay = () => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve(video);
		};
		video.onerror = () =>
			fail(new Error("Failed to decode track video for export"));
		video.load();
	});
}

function drawRoundedRectPath(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	radius: number,
): void {
	ctx.beginPath();
	ctx.roundRect(x, y, w, h, radius);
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

function drawStageBackground(ctx: CanvasRenderingContext2D): void {
	const bg = ctx.createLinearGradient(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);
	bg.addColorStop(0, "#090b16");
	bg.addColorStop(0.55, "#11152c");
	bg.addColorStop(1, "#0b0e1c");
	ctx.fillStyle = bg;
	ctx.fillRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);
}

/** Renders the synchronized 2x2 grid (honoring volume, mute, FX, sync offsets, and end-trims) into a downloadable video. */
export async function exportGridVideo(
	options: ExportGridOptions,
): Promise<{ blob: Blob; extension: string }> {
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

	const canvas = document.createElement("canvas");
	canvas.width = EXPORT_WIDTH;
	canvas.height = EXPORT_HEIGHT;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		throw new Error("Canvas 2D context is unavailable.");
	}

	if (typeof AudioContext === "undefined") {
		throw new Error("Web Audio API is unavailable for export.");
	}

	let canvasStream: MediaStream | null = null;
	let audioCtx: AudioContext | null = null;
	let audioDest: MediaStreamAudioDestinationNode | null = null;
	const channels = new Map<SlotIndex, ExportChannel>();

	try {
		canvasStream = canvas.captureStream(30);
		audioCtx = new AudioContext();
		audioDest = audioCtx.createMediaStreamDestination();

		if (audioCtx.state === "suspended") {
			await audioCtx.resume();
		}

		for (const track of activeTracks) {
			if (options.signal?.aborted) {
				throw new DOMException("Export cancelled", "AbortError");
			}
			const url = URL.createObjectURL(track.blob);
			let video: HTMLVideoElement | null = null;
			try {
				video = await loadExportVideo(url, options.signal);
				const initialSeek = getTrackVideoTime(0, track.syncOffsetMs);
				if (initialSeek > 0 && initialSeek < track.trimEndSec) {
					video.currentTime = initialSeek;
				}
				const source = audioCtx.createMediaElementSource(video);
				const fx = createTrackFxChain(
					audioCtx,
					source,
					audioDest,
					track.effects,
					0,
				);
				channels.set(track.id, {
					slot: track.id,
					track,
					video,
					fx,
					url,
				});
			} catch (err) {
				if (video) {
					video.pause();
					video.removeAttribute("src");
					video.load();
				}
				URL.revokeObjectURL(url);
				throw err;
			}
		}

		const combinedStream = new MediaStream([
			...canvasStream.getVideoTracks(),
			...audioDest.stream.getAudioTracks(),
		]);

		const mimeChoice = pickRecorderMimeType();
		const recorder = mimeChoice.mimeType
			? new MediaRecorder(combinedStream, {
					mimeType: mimeChoice.mimeType,
					videoBitsPerSecond: 4_000_000,
					audioBitsPerSecond: 128_000,
				})
			: new MediaRecorder(combinedStream);

		const chunks: BlobPart[] = [];
		recorder.ondataavailable = (event) => {
			if (event.data.size > 0) chunks.push(event.data);
		};

		const resultBlob = await new Promise<Blob>((resolve, reject) => {
			if (options.signal?.aborted) {
				reject(new DOMException("Export cancelled", "AbortError"));
				return;
			}

			let rafId = 0;
			let stopped = false;
			let settled = false;

			const stopMedia = () => {
				if (stopped) return;
				stopped = true;
				cancelAnimationFrame(rafId);
				for (const channel of channels.values()) {
					channel.fx.setLevel(0, 0.01);
					channel.video.pause();
				}
				if (recorder.state !== "inactive") {
					try {
						recorder.stop();
					} catch {
						// Ignore stop errors if recorder already errored or ended.
					}
				}
			};

			const cleanupListeners = () => {
				options.signal?.removeEventListener("abort", onAbort);
			};

			const rejectExport = (error: Error) => {
				if (settled) return;
				settled = true;
				cleanupListeners();
				reject(error);
			};

			const onAbort = () => {
				stopMedia();
				rejectExport(new DOMException("Export cancelled", "AbortError"));
			};

			options.signal?.addEventListener("abort", onAbort, { once: true });

			recorder.onstop = () => {
				if (settled) return;
				if (options.signal?.aborted) {
					rejectExport(new DOMException("Export cancelled", "AbortError"));
					return;
				}
				settled = true;
				cleanupListeners();
				resolve(
					new Blob(chunks, {
						type: recorder.mimeType || mimeChoice.mimeType || "video/webm",
					}),
				);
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
			const startMs = performance.now();

			const renderFrame = () => {
				if (stopped) return;
				const elapsedSec = (performance.now() - startMs) / 1000;
				const clampedMaster = Math.min(masterDuration, elapsedSec);

				drawStageBackground(ctx);

				for (const accent of SLOT_ACCENTS) {
					const col = accent.index % 2;
					const row = Math.floor(accent.index / 2);
					const x = OUTER_PAD + col * (CELL_WIDTH + CELL_GAP);
					const y = OUTER_PAD + row * (CELL_HEIGHT + CELL_GAP);

					ctx.save();
					drawRoundedRectPath(ctx, x, y, CELL_WIDTH, CELL_HEIGHT, 16);
					ctx.clip();

					const channel = channels.get(accent.index);
					if (channel) {
						const localTime = getTrackVideoTime(
							clampedMaster,
							channel.track.syncOffsetMs,
						);

						if (localTime < 0) {
							if (!channel.video.paused) channel.video.pause();
							channel.fx.setLevel(0, 0.01);
							ctx.fillStyle = "#121629";
							ctx.fillRect(x, y, CELL_WIDTH, CELL_HEIGHT);
						} else if (localTime >= channel.track.trimEndSec) {
							if (!channel.video.paused) channel.video.pause();
							channel.fx.setLevel(0, 0.015);
							drawCoverVideo(
								ctx,
								channel.video,
								x,
								y,
								CELL_WIDTH,
								CELL_HEIGHT,
								channel.track.mirrored,
							);
						} else {
							if (channel.video.paused) {
								if (Math.abs(channel.video.currentTime - localTime) > 0.03) {
									channel.video.currentTime = localTime;
								}
								void channel.video.play().catch(() => undefined);
							} else if (
								Math.abs(channel.video.currentTime - localTime) > 0.14
							) {
								channel.video.currentTime = localTime;
							}
							const targetGain = channel.track.muted ? 0 : channel.track.volume;
							channel.fx.setLevel(targetGain, 0.01);
							drawCoverVideo(
								ctx,
								channel.video,
								x,
								y,
								CELL_WIDTH,
								CELL_HEIGHT,
								channel.track.mirrored,
							);
						}
					} else {
						ctx.fillStyle = "rgba(255, 255, 255, 0.03)";
						ctx.fillRect(x, y, CELL_WIDTH, CELL_HEIGHT);
					}

					ctx.restore();

					// Crisp per-slot accent frame
					ctx.save();
					drawRoundedRectPath(ctx, x, y, CELL_WIDTH, CELL_HEIGHT, 16);
					ctx.lineWidth = 2.5;
					ctx.strokeStyle = channel
						? accent.color
						: "rgba(255, 255, 255, 0.08)";
					ctx.stroke();
					ctx.restore();
				}

				options.onProgress?.(Math.min(1, clampedMaster / masterDuration));

				if (elapsedSec >= masterDuration) {
					options.onProgress?.(1);
					stopMedia();
					return;
				}

				rafId = requestAnimationFrame(renderFrame);
			};

			rafId = requestAnimationFrame(renderFrame);
		});

		return {
			blob: resultBlob,
			extension: extensionForMimeType(resultBlob.type || mimeChoice.mimeType),
		};
	} finally {
		for (const track of canvasStream?.getTracks() ?? []) {
			track.stop();
		}
		for (const track of audioDest?.stream.getTracks() ?? []) {
			track.stop();
		}
		for (const channel of channels.values()) {
			channel.fx.dispose();
			channel.video.pause();
			channel.video.removeAttribute("src");
			channel.video.load();
			URL.revokeObjectURL(channel.url);
		}
		await audioCtx?.close().catch(() => undefined);
	}
}
