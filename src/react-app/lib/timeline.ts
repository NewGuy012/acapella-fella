import {
	MAX_BPM,
	MIN_BPM,
	MIN_TRIM_SEC,
	SYNC_OFFSET_LIMIT_MS,
	type TimeSignature,
	type TrackRecord,
} from "./types.ts";

export type TimelineTrack = Pick<TrackRecord, "trimEndSec" | "syncOffsetMs">;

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

/** Returns beat duration in seconds for a given BPM. */
export function getBeatIntervalSec(bpm: number): number {
	return 60 / clampBpm(bpm);
}

/** Clamps a non-destructive end trim within [minTrim, durationSec]. */
export function clampTrimEnd(trimEndSec: number, durationSec: number): number {
	if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
	const minEnd = Math.min(MIN_TRIM_SEC, durationSec);
	if (!Number.isFinite(trimEndSec)) return durationSec;
	return Math.min(durationSec, Math.max(minEnd, trimEndSec));
}

/** Clamps per-track sync latency offset to [-500ms, +500ms]. */
export function clampSyncOffsetMs(offsetMs: number): number {
	if (!Number.isFinite(offsetMs)) return 0;
	return Math.round(
		Math.min(SYNC_OFFSET_LIMIT_MS, Math.max(-SYNC_OFFSET_LIMIT_MS, offsetMs)),
	);
}

/** Maps a master timeline timestamp to a track's local video currentTime. */
export function getTrackVideoTime(
	masterTimeSec: number,
	syncOffsetMs: number,
): number {
	return masterTimeSec - syncOffsetMs / 1000;
}

/** Returns whether a track is actively audible/playing at the given master timestamp. */
export function isTrackActiveAt(
	masterTimeSec: number,
	track: TimelineTrack,
): boolean {
	const videoTime = getTrackVideoTime(masterTimeSec, track.syncOffsetMs);
	return videoTime >= 0 && videoTime < track.trimEndSec;
}

/** Returns when a track finishes on the master timeline after applying trim and sync offset. */
export function getTrackTimelineEnd(track: TimelineTrack): number {
	return Math.max(0, track.trimEndSec + track.syncOffsetMs / 1000);
}

/** Computes the total master duration across all recorded tracks. */
export function getMasterDuration(tracks: readonly TimelineTrack[]): number {
	let maxEnd = 0;
	for (const track of tracks) {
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
