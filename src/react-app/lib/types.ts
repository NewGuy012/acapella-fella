import type { TrackEffects } from "./effects.ts";

export type SlotIndex = 0 | 1 | 2 | 3;

export type TimeSignature = "4/4" | "3/4" | "6/8";

export interface TrackAccent {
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
}

export type TrackPatch = Partial<
	Pick<
		TrackRecord,
		"trimEndSec" | "volume" | "muted" | "syncOffsetMs" | "effects"
	>
>;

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
}

export const SLOT_INDICES: readonly SlotIndex[] = [0, 1, 2, 3];

export const TIME_SIGNATURES: readonly TimeSignature[] = ["4/4", "3/4", "6/8"];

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
export const SYNC_OFFSET_LIMIT_MS = 1000;
export const MAX_RECORDING_LATENCY_MS = 800;
export const MIN_GRID_ZOOM = 0.5;
export const MAX_GRID_ZOOM = 2;
export const DEFAULT_GRID_ZOOM = 1;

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
};
