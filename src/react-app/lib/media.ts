export interface RecorderMimeChoice {
	mimeType: string;
	extension: string;
}

const MIME_CANDIDATES: readonly RecorderMimeChoice[] = [
	{ mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
	{ mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
	{ mimeType: "video/webm", extension: "webm" },
	{ mimeType: "video/mp4;codecs=avc1,mp4a.40.2", extension: "mp4" },
	{ mimeType: "video/mp4", extension: "mp4" },
];

/** Picks the best MediaRecorder MIME type supported by the current browser. */
export function pickRecorderMimeType(
	isTypeSupported?: (mimeType: string) => boolean,
): RecorderMimeChoice {
	const checker =
		isTypeSupported ??
		(typeof MediaRecorder !== "undefined" &&
		typeof MediaRecorder.isTypeSupported === "function"
			? (mime: string) => MediaRecorder.isTypeSupported(mime)
			: null);

	if (checker) {
		for (const candidate of MIME_CANDIDATES) {
			if (checker(candidate.mimeType)) return candidate;
		}
	}

	return { mimeType: "", extension: "webm" };
}

/** Returns the file extension matching a recorded MIME type. */
export function extensionForMimeType(mimeType: string): string {
	return mimeType.toLowerCase().includes("mp4") ? "mp4" : "webm";
}

/** Builds camera and microphone constraints tuned for vocal recording. */
export function buildMediaConstraints(options: {
	videoDeviceId?: string;
	audioDeviceId?: string;
	rawVocalMode: boolean;
}): MediaStreamConstraints {
	const video: MediaTrackConstraints = {
		width: { ideal: 1280 },
		height: { ideal: 720 },
		...(options.videoDeviceId
			? { deviceId: { exact: options.videoDeviceId } }
			: { facingMode: "user" }),
	};

	const processing = !options.rawVocalMode;
	const audio: MediaTrackConstraints = {
		echoCancellation: processing,
		noiseSuppression: processing,
		autoGainControl: processing,
		...(options.audioDeviceId
			? { deviceId: { exact: options.audioDeviceId } }
			: {}),
	};

	return { video, audio };
}

/** Lists available video and audio input devices. */
export async function listMediaDevices(): Promise<{
	cameras: MediaDeviceInfo[];
	microphones: MediaDeviceInfo[];
}> {
	if (!navigator.mediaDevices?.enumerateDevices) {
		return { cameras: [], microphones: [] };
	}
	const devices = await navigator.mediaDevices.enumerateDevices();
	return {
		cameras: devices.filter((device) => device.kind === "videoinput"),
		microphones: devices.filter((device) => device.kind === "audioinput"),
	};
}

/** Resolves finite clip duration, falling back to wall-clock duration when WebM headers omit it. */
export function resolveBlobDuration(
	blob: Blob,
	fallbackDurationSec: number,
): Promise<number> {
	const safeFallback = Math.max(0.1, fallbackDurationSec);
	if (typeof document === "undefined") {
		return Promise.resolve(safeFallback);
	}

	return new Promise((resolve) => {
		const url = URL.createObjectURL(blob);
		const video = document.createElement("video");
		video.preload = "metadata";
		video.muted = true;

		let settled = false;
		const finish = (durationSec: number) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutId);
			video.removeAttribute("src");
			video.load();
			URL.revokeObjectURL(url);
			resolve(durationSec);
		};

		const timeoutId = setTimeout(() => finish(safeFallback), 1500);

		video.onloadedmetadata = () => {
			const metaDuration = video.duration;
			finish(
				Number.isFinite(metaDuration) && metaDuration > 0
					? metaDuration
					: safeFallback,
			);
		};

		video.onerror = () => finish(safeFallback);
		video.src = url;
	});
}

/** Triggers a browser download for a media blob. */
export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
