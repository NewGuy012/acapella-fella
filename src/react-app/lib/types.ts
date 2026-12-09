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
	trimEndSec: number;
	volume: number;
	muted: boolean;
	syncOffsetMs: number;
	mirrored: boolean;
	createdAt: number;
}

export interface TrackItem extends TrackRecord {
	url: string;
}

export type TrackPatch = Partial<
	Pick<
		TrackRecord,
		| "durationSec"
		| "trimEndSec"
		| "volume"
		| "muted"
		| "syncOffsetMs"
		| "mirrored"
	>
>;

export interface StudioSettings {
	bpm: number;
	timeSignature: TimeSignature;
	metronomeEnabled: boolean;
	metronomeDuringPlayback: boolean;
	overdubEnabled: boolean;
	loopPlayback: boolean;
	mirrorPreview: boolean;
	rawVocalMode: boolean;
	videoDeviceId: string;
	audioDeviceId: string;
}

export const SLOT_INDICES: readonly SlotIndex[] = [0, 1, 2, 3];

export const SLOT_ACCENTS: readonly TrackAccent[] = [
	{
		index: 0,
		label: "Track 1",
		partHint: "Lead",
		color: "#22d3ee",
		glow: "rgba(34, 211, 238, 0.35)",
	},
	{
		index: 1,
		label: "Track 2",
		partHint: "Harmony",
		color: "#fb7185",
		glow: "rgba(251, 113, 133, 0.35)",
	},
	{
		index: 2,
		label: "Track 3",
		partHint: "Bass",
		color: "#fbbf24",
		glow: "rgba(251, 191, 36, 0.35)",
	},
	{
		index: 3,
		label: "Track 4",
		partHint: "Percussion",
		color: "#a78bfa",
		glow: "rgba(167, 139, 250, 0.35)",
	},
];

export const MIN_BPM = 40;
export const MAX_BPM = 220;
export const MIN_TRIM_SEC = 0.5;
export const SYNC_OFFSET_LIMIT_MS = 500;

export const DEFAULT_SETTINGS: StudioSettings = {
	bpm: 100,
	timeSignature: "4/4",
	metronomeEnabled: true,
	metronomeDuringPlayback: false,
	overdubEnabled: true,
	loopPlayback: false,
	mirrorPreview: true,
	rawVocalMode: true,
	videoDeviceId: "",
	audioDeviceId: "",
};
