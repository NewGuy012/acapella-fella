import { clampEffects, clampUnit, type TrackEffects } from "./effects.ts";
import {
	DEFAULT_GRID_ZOOM,
	DEFAULT_SETTINGS,
	MAX_BPM,
	MAX_GRID_ZOOM,
	MAX_PROJECT_NAME_LENGTH,
	MAX_RECORDING_LATENCY_MS,
	MAX_TRACK_DURATION_SEC,
	MIN_BPM,
	MIN_GRID_ZOOM,
	MIN_TRIM_SEC,
	normalizeHexColor,
	PROJECT_SETTING_KEYS,
	type ProjectSettingKey,
	type ProjectSettings,
	type SlotIndex,
	type StudioSettings,
	SYNC_OFFSET_LIMIT_MS,
	TIME_SIGNATURES,
	type TimeSignature,
	TRACK_OUTLINE_MODES,
	type TrackRecord,
	VIDEO_ASPECT_RATIOS,
	VIDEO_RESOLUTIONS,
} from "./types.ts";

export type TimelineTrack = Pick<TrackRecord, "trimEndSec" | "syncOffsetMs"> & {
	trimStartSec?: number;
};

/** Returns the number of beats per bar for the selected time signature. */
export function getBeatsPerBar(signature: TimeSignature): number {
	switch (signature) {
		case "3/4":
			return 3;
		case "6/8":
			return 6;
		case "4/4":
		default:
			return 4;
	}
}

/** Clamps a tempo in BPM to the supported studio range. */
export function clampBpm(bpm: number): number {
	if (!Number.isFinite(bpm)) return 100;
	return Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)));
}

/** Clamps grid zoom scale to [MIN_GRID_ZOOM, MAX_GRID_ZOOM] rounded to 1% steps. */
export function clampGridZoom(zoom: number): number {
	if (!Number.isFinite(zoom)) return DEFAULT_GRID_ZOOM;
	return (
		Math.round(Math.min(MAX_GRID_ZOOM, Math.max(MIN_GRID_ZOOM, zoom)) * 100) /
		100
	);
}

/** Returns beat duration in seconds for a given BPM. */
export function getBeatIntervalSec(bpm: number): number {
	return 60 / clampBpm(bpm);
}

/** Returns a safe non-negative trim start offset in seconds. */
export function getTrackStartSec(
	track: Pick<TimelineTrack, "trimStartSec">,
): number {
	const raw = track.trimStartSec;
	return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/** Clamps a non-destructive pre-roll start trim within [0, durationSec - minTrim]. */
export function clampTrimStart(
	trimStartSec: number,
	durationSec: number,
): number {
	if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
	if (!Number.isFinite(trimStartSec) || trimStartSec <= 0) return 0;
	const maxStart = Math.max(
		0,
		durationSec - Math.min(MIN_TRIM_SEC, durationSec),
	);
	return Math.min(maxStart, trimStartSec);
}

/** Clamps a non-destructive end trim within [start + minTrim, durationSec]. */
export function clampTrimEnd(
	trimEndSec: number,
	durationSec: number,
	trimStartSec = 0,
): number {
	if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
	const safeStart = clampTrimStart(trimStartSec, durationSec);
	const minEnd = Math.min(durationSec, safeStart + MIN_TRIM_SEC);
	if (!Number.isFinite(trimEndSec)) return durationSec;
	return Math.min(durationSec, Math.max(minEnd, trimEndSec));
}

/** Clamps per-track sync latency offset to [-1000ms, +1000ms]. */
export function clampSyncOffsetMs(offsetMs: number): number {
	if (!Number.isFinite(offsetMs)) return 0;
	return Math.round(
		Math.min(SYNC_OFFSET_LIMIT_MS, Math.max(-SYNC_OFFSET_LIMIT_MS, offsetMs)),
	);
}

/** Clamps calibrated studio recording latency to [0ms, 800ms]. */
export function clampRecordingLatencyMs(latencyMs: number): number {
	if (!Number.isFinite(latencyMs) || latencyMs <= 0) return 0;
	return Math.round(Math.min(MAX_RECORDING_LATENCY_MS, latencyMs));
}

/** Maps a master timeline timestamp to a track's local video currentTime. */
export function getTrackVideoTime(
	masterTimeSec: number,
	syncOffsetMs: number,
	trimStartSec = 0,
): number {
	return (
		getTrackStartSec({ trimStartSec }) + masterTimeSec - syncOffsetMs / 1000
	);
}

/** Returns a track's clamped initial local playhead at master time 0. */
export function getInitialTrackTime(track: TimelineTrack): number {
	const startSec = getTrackStartSec(track);
	return Math.min(
		track.trimEndSec,
		Math.max(startSec, getTrackVideoTime(0, track.syncOffsetMs, startSec)),
	);
}

/** Returns when a track finishes on the master timeline after applying trim and sync offset. */
export function getTrackTimelineEnd(track: TimelineTrack): number {
	const playableSec = Math.max(0, track.trimEndSec - getTrackStartSec(track));
	return Math.max(0, playableSec + track.syncOffsetMs / 1000);
}

/** Computes the total master duration across all recorded tracks. */
export function getMasterDuration(
	tracks: readonly (TimelineTrack | null)[],
): number {
	let maxEnd = 0;
	for (const track of tracks) {
		if (!track) continue;
		const end = getTrackTimelineEnd(track);
		if (end > maxEnd) maxEnd = end;
	}
	return maxEnd;
}

/** Calculates BPM from consecutive tap timestamps, ignoring gaps over 2 seconds. */
export function calculateTapTempoBpm(
	timestampsMs: readonly number[],
): number | null {
	if (timestampsMs.length < 2) return null;

	const maxGapMs = 2000;
	const intervals: number[] = [];
	for (let i = timestampsMs.length - 1; i > 0 && intervals.length < 6; i--) {
		const delta = timestampsMs[i] - timestampsMs[i - 1];
		if (delta <= 0 || delta > maxGapMs) break;
		intervals.push(delta);
	}

	if (intervals.length === 0) return null;
	const avgMs =
		intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
	return clampBpm(60000 / avgMs);
}

/** Formats seconds into M:SS or M:SS.t for timeline readouts. */
export function formatTime(seconds: number, withTenths = false): string {
	const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
	const totalTenths = Math.floor(safe * 10 + 1e-6);
	const tenths = totalTenths % 10;
	const wholeSeconds = Math.floor(totalTenths / 10);
	const mins = Math.floor(wholeSeconds / 60);
	const secs = wholeSeconds % 60;
	const base = `${mins}:${String(secs).padStart(2, "0")}`;
	return withTenths ? `${base}.${tenths}` : base;
}

/** Validates and clamps persisted StudioSettings, dropping unknown or corrupted fields. */
export function sanitizeSettings(
	raw?: Partial<StudioSettings> | null,
	fallback: StudioSettings = DEFAULT_SETTINGS,
): StudioSettings {
	const src: Partial<Record<keyof StudioSettings, unknown>> =
		raw && typeof raw === "object" ? raw : {};
	const pickBool = (val: unknown, fb: boolean) =>
		typeof val === "boolean" ? val : fb;
	const pickStr = (val: unknown, fb: string) =>
		typeof val === "string" ? val : fb;
	const timeSig = TIME_SIGNATURES.find((sig) => sig === src.timeSignature);
	const aspect = VIDEO_ASPECT_RATIOS.find(
		(item) => item.value === src.videoAspectRatio,
	);
	const res = VIDEO_RESOLUTIONS.find((item) => item === src.videoResolution);
	const outlineMode = TRACK_OUTLINE_MODES.find(
		(mode) => mode.value === src.trackOutlineMode,
	);
	return {
		bpm:
			typeof src.bpm === "number" && Number.isFinite(src.bpm)
				? clampBpm(src.bpm)
				: fallback.bpm,
		timeSignature: timeSig ?? fallback.timeSignature,
		// Metronome always starts on by default across loads; in-session toggles remain temporary.
		metronomeEnabled: fallback.metronomeEnabled,
		metronomeSync: pickBool(src.metronomeSync, fallback.metronomeSync),
		metronomeDuringPlayback: pickBool(
			src.metronomeDuringPlayback,
			fallback.metronomeDuringPlayback,
		),
		overdubEnabled: pickBool(src.overdubEnabled, fallback.overdubEnabled),
		loopPlayback: pickBool(src.loopPlayback, fallback.loopPlayback),
		mirrorPreview: pickBool(src.mirrorPreview, fallback.mirrorPreview),
		rawVocalMode: pickBool(src.rawVocalMode, fallback.rawVocalMode),
		recordingLatencyMs:
			typeof src.recordingLatencyMs === "number" &&
			Number.isFinite(src.recordingLatencyMs)
				? clampRecordingLatencyMs(src.recordingLatencyMs)
				: fallback.recordingLatencyMs,
		gridZoom:
			typeof src.gridZoom === "number" && Number.isFinite(src.gridZoom)
				? clampGridZoom(src.gridZoom)
				: fallback.gridZoom,
		videoDeviceId: pickStr(src.videoDeviceId, fallback.videoDeviceId),
		audioDeviceId: pickStr(src.audioDeviceId, fallback.audioDeviceId),
		videoAspectRatio: aspect ? aspect.value : fallback.videoAspectRatio,
		videoResolution: res ?? fallback.videoResolution,
		trackOutlineMode: outlineMode
			? outlineMode.value
			: fallback.trackOutlineMode,
		trackOutlineColor: normalizeHexColor(
			src.trackOutlineColor,
			fallback.trackOutlineColor,
		),
	};
}

const PROJECT_SETTING_KEY_SET = new Set<string>(PROJECT_SETTING_KEYS);

/** Extracts the 7 per-project settings from full studio settings. */
export function pickProjectSettings(settings: StudioSettings): ProjectSettings {
	return {
		bpm: settings.bpm,
		timeSignature: settings.timeSignature,
		metronomeSync: settings.metronomeSync,
		videoAspectRatio: settings.videoAspectRatio,
		videoResolution: settings.videoResolution,
		trackOutlineMode: settings.trackOutlineMode,
		trackOutlineColor: settings.trackOutlineColor,
	};
}

const DEFAULT_PROJECT_SETTINGS: ProjectSettings =
	pickProjectSettings(DEFAULT_SETTINGS);

/** Validates and clamps persisted ProjectSettings, falling back per field. */
export function sanitizeProjectSettings(
	raw?: Partial<ProjectSettings> | null,
	fallback: ProjectSettings = DEFAULT_PROJECT_SETTINGS,
): ProjectSettings {
	return pickProjectSettings(
		sanitizeSettings(raw, { ...DEFAULT_SETTINGS, ...fallback }),
	);
}

/** Returns true when a settings patch modifies any per-project setting. */
export function isProjectSettingPatch(patch: Partial<StudioSettings>): boolean {
	return PROJECT_SETTING_KEYS.some((key) => patch[key] !== undefined);
}

/** Splits a StudioSettings patch into global hardware/workflow vs per-project fields. */
export function splitSettingsPatch(patch: Partial<StudioSettings>): {
	globalPatch: Partial<StudioSettings>;
	projectPatch: Partial<ProjectSettings>;
} {
	const globalPatch: Partial<StudioSettings> = {};
	const projectPatch: Partial<ProjectSettings> = {};
	for (const [key, value] of Object.entries(patch) as [
		keyof StudioSettings,
		StudioSettings[keyof StudioSettings] | undefined,
	][]) {
		if (value === undefined) continue;
		if (PROJECT_SETTING_KEY_SET.has(key)) {
			(projectPatch as Record<ProjectSettingKey, unknown>)[
				key as ProjectSettingKey
			] = value;
		} else {
			(globalPatch as Record<string, unknown>)[key] = value;
		}
	}
	return { globalPatch, projectPatch };
}

/** Returns true when a track MIME type is an allowed audio or video media type. */
export function isAllowedTrackMimeType(value: unknown): value is string {
	if (typeof value !== "string") return false;
	return /^(video|audio)\/[a-z0-9.+-]+(\s*;[\x20-\x7e]*)?$/i.test(value.trim());
}

/** Validates and clamps persisted track metadata (excluding blob) for a slot. */
export function sanitizeTrackMetadata(
	slot: SlotIndex,
	raw: unknown,
): Omit<TrackRecord, "blob"> | null {
	if (!raw || typeof raw !== "object") return null;
	const src = raw as Partial<Record<keyof Omit<TrackRecord, "blob">, unknown>>;
	if (!isAllowedTrackMimeType(src.mimeType)) return null;
	if (
		typeof src.durationSec !== "number" ||
		!Number.isFinite(src.durationSec) ||
		src.durationSec <= 0 ||
		src.durationSec > MAX_TRACK_DURATION_SEC
	) {
		return null;
	}
	const durationSec = src.durationSec;
	const trimStartSec = clampTrimStart(
		typeof src.trimStartSec === "number" ? src.trimStartSec : 0,
		durationSec,
	);
	const trimEndSec = clampTrimEnd(
		typeof src.trimEndSec === "number" ? src.trimEndSec : durationSec,
		durationSec,
		trimStartSec,
	);
	return {
		id: slot,
		mimeType: src.mimeType.trim(),
		durationSec,
		trimStartSec,
		trimEndSec,
		volume: clampUnit(src.volume, 1),
		muted: typeof src.muted === "boolean" ? src.muted : false,
		syncOffsetMs: clampSyncOffsetMs(
			typeof src.syncOffsetMs === "number" ? src.syncOffsetMs : 0,
		),
		mirrored: typeof src.mirrored === "boolean" ? src.mirrored : true,
		effects: clampEffects(
			src.effects as Partial<TrackEffects> | null | undefined,
		),
	};
}

/** Trims whitespace, removes ASCII control chars, and enforces max project name length. */
export function sanitizeProjectName(
	raw: unknown,
	fallback = "Untitled Project",
): string {
	if (typeof raw !== "string") return fallback;
	let normalized = "";
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		normalized += code < 0x20 || code === 0x7f ? " " : raw[i];
	}
	const cleaned = normalized
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_PROJECT_NAME_LENGTH)
		.trim();
	return cleaned || fallback;
}

/** Formats byte counts into compact human-readable storage units. */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	const kb = bytes / 1024;
	if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
	const mb = kb / 1024;
	if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
	return `${(mb / 1024).toFixed(1)} GB`;
}
