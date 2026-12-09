import type { TrackEffects } from "./effects.ts";

export type SlotIndex = 0 | 1 | 2 | 3;

export type TimeSignature = "4/4" | "3/4" | "6/8";

export type VideoAspectRatio = "16:9" | "4:3" | "1:1" | "9:16";

export type VideoResolution = "480p" | "720p" | "1080p";

export type TrackOutlineMode = "part" | "custom" | "none";

interface TrackAccent {
	index: SlotIndex;
	label: string;
	partHint: string;
	color: string;
	glow: string;
}

export interface TrackRecord {
	id: SlotIndex;
	blob: Blob;
	mimeType: string;
	durationSec: number;
	trimStartSec: number;
	trimEndSec: number;
	volume: number;
	muted: boolean;
	syncOffsetMs: number;
	mirrored: boolean;
	effects: TrackEffects;
}

export interface TrackItem extends TrackRecord {
	url: string;
	persistedBlobKey?: string;
}

export type TrackPatch = Partial<
	Pick<
		TrackRecord,
		"trimEndSec" | "volume" | "muted" | "syncOffsetMs" | "effects"
	>
>;

export type ProjectSettingKey =
	| "bpm"
	| "timeSignature"
	| "metronomeSync"
	| "videoAspectRatio"
	| "videoResolution"
	| "trackOutlineMode"
	| "trackOutlineColor";

export const PROJECT_SETTING_KEYS: readonly ProjectSettingKey[] = [
	"bpm",
	"timeSignature",
	"metronomeSync",
	"videoAspectRatio",
	"videoResolution",
	"trackOutlineMode",
	"trackOutlineColor",
];

export type ProjectSettings = Pick<StudioSettings, ProjectSettingKey>;

export interface SavedTrackMeta extends Omit<TrackRecord, "blob"> {
	blobKey: string;
	sizeBytes: number;
}

export type SavedTrackSlots = [
	SavedTrackMeta | null,
	SavedTrackMeta | null,
	SavedTrackMeta | null,
	SavedTrackMeta | null,
];

export interface ProjectRecord {
	id: string;
	name: string;
	createdAt: number;
	updatedAt: number;
	totalSizeBytes: number;
	settings: ProjectSettings;
	tracks: SavedTrackSlots;
}

export interface StudioSettings {
	bpm: number;
	timeSignature: TimeSignature;
	metronomeEnabled: boolean;
	metronomeSync: boolean;
	metronomeDuringPlayback: boolean;
	overdubEnabled: boolean;
	loopPlayback: boolean;
	mirrorPreview: boolean;
	rawVocalMode: boolean;
	recordingLatencyMs: number;
	gridZoom: number;
	videoDeviceId: string;
	audioDeviceId: string;
	videoAspectRatio: VideoAspectRatio;
	videoResolution: VideoResolution;
	trackOutlineMode: TrackOutlineMode;
	trackOutlineColor: string;
}

export const SLOT_INDICES: readonly SlotIndex[] = [0, 1, 2, 3];

export const TIME_SIGNATURES: readonly TimeSignature[] = ["4/4", "3/4", "6/8"];

export const VIDEO_ASPECT_RATIOS: readonly {
	value: VideoAspectRatio;
	label: string;
	cssAspect: string;
	ratio: number;
}[] = [
	{
		value: "16:9",
		label: "16:9 (Landscape)",
		cssAspect: "16 / 9",
		ratio: 16 / 9,
	},
	{ value: "4:3", label: "4:3 (Classic)", cssAspect: "4 / 3", ratio: 4 / 3 },
	{ value: "1:1", label: "1:1 (Square)", cssAspect: "1 / 1", ratio: 1 },
	{
		value: "9:16",
		label: "9:16 (Portrait)",
		cssAspect: "9 / 16",
		ratio: 9 / 16,
	},
];

export const VIDEO_RESOLUTIONS: readonly VideoResolution[] = [
	"480p",
	"720p",
	"1080p",
];

export const TRACK_OUTLINE_MODES: readonly {
	value: TrackOutlineMode;
	label: string;
}[] = [
	{ value: "part", label: "Part Colors" },
	{ value: "custom", label: "Custom Color" },
	{ value: "none", label: "None" },
];

const DEFAULT_TRACK_OUTLINE_COLOR = "#22d3ee";

const RESOLUTION_SHORT_SIDE: Record<VideoResolution, number> = {
	"480p": 480,
	"720p": 720,
	"1080p": 1080,
};

function roundEven(value: number): number {
	return Math.max(2, Math.round(value / 2) * 2);
}

/** Returns even pixel dimensions for a video aspect ratio and resolution preset. */
export function getVideoDimensions(
	aspectRatio: VideoAspectRatio = "16:9",
	resolution: VideoResolution = "720p",
): { width: number; height: number } {
	const shortSide = RESOLUTION_SHORT_SIDE[resolution] ?? 720;
	const entry =
		VIDEO_ASPECT_RATIOS.find((item) => item.value === aspectRatio) ??
		VIDEO_ASPECT_RATIOS[0];
	if (entry.ratio >= 1) {
		return {
			width: roundEven(shortSide * entry.ratio),
			height: shortSide,
		};
	}
	return {
		width: shortSide,
		height: roundEven(shortSide / entry.ratio),
	};
}

/** Normalizes a persisted `#rrggbb` color string, falling back when invalid. */
export function normalizeHexColor(
	value: unknown,
	fallback = DEFAULT_TRACK_OUTLINE_COLOR,
): string {
	return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
		? value.toLowerCase()
		: fallback;
}

export const SLOT_ACCENTS: readonly TrackAccent[] = [
	{
		index: 0,
		label: "Soprano",
		partHint: "Track 1",
		color: "#22d3ee",
		glow: "rgba(34, 211, 238, 0.35)",
	},
	{
		index: 1,
		label: "Alto",
		partHint: "Track 2",
		color: "#fb7185",
		glow: "rgba(251, 113, 133, 0.35)",
	},
	{
		index: 2,
		label: "Tenor",
		partHint: "Track 3",
		color: "#fbbf24",
		glow: "rgba(251, 191, 36, 0.35)",
	},
	{
		index: 3,
		label: "Bass",
		partHint: "Track 4",
		color: "#a78bfa",
		glow: "rgba(167, 139, 250, 0.35)",
	},
];

export const MIN_BPM = 40;
export const MAX_BPM = 220;
export const MIN_TRIM_SEC = 0.5;
export const MAX_TRACK_DURATION_SEC = 1800;
export const SYNC_OFFSET_LIMIT_MS = 1000;
export const MAX_RECORDING_LATENCY_MS = 800;
export const MIN_GRID_ZOOM = 0.5;
export const MAX_GRID_ZOOM = 2;
export const DEFAULT_GRID_ZOOM = 1;
export const MAX_PROJECT_NAME_LENGTH = 80;

export const DEFAULT_SETTINGS: StudioSettings = {
	bpm: 100,
	timeSignature: "4/4",
	metronomeEnabled: true,
	metronomeSync: true,
	metronomeDuringPlayback: false,
	overdubEnabled: true,
	loopPlayback: false,
	mirrorPreview: true,
	rawVocalMode: true,
	recordingLatencyMs: 0,
	gridZoom: DEFAULT_GRID_ZOOM,
	videoDeviceId: "",
	audioDeviceId: "",
	videoAspectRatio: "16:9",
	videoResolution: "720p",
	trackOutlineMode: "part",
	trackOutlineColor: DEFAULT_TRACK_OUTLINE_COLOR,
};
