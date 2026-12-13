import { describe, expect, test } from "bun:test";
import { DEFAULT_EFFECTS } from "./effects.ts";
import { exportProjectZip, importProjectZip } from "./projectZip.ts";
import { pickProjectSettings } from "./timeline.ts";
import {
	DEFAULT_SETTINGS,
	MAX_TRACK_DURATION_SEC,
	type TrackRecord,
} from "./types.ts";

function crc32Bytes(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < data.length; i++) {
		crc ^= data[i];
		for (let bit = 0; bit < 8; bit++) {
			crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function buildCustomZip(
	entries: {
		name: string;
		payload: Uint8Array;
		uncompressedSize?: number;
		crcOverride?: number;
		method?: number;
	}[],
	comment: Uint8Array = new Uint8Array(0),
): Blob {
	const encoder = new TextEncoder();
	const parts: BlobPart[] = [];
	const central: Uint8Array<ArrayBuffer>[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBytes = new Uint8Array(encoder.encode(entry.name));
		const data = new Uint8Array(entry.payload);
		const method = entry.method ?? 0;
		const crc = entry.crcOverride ?? crc32Bytes(data);
		const compSize = data.byteLength;
		const uncompSize = entry.uncompressedSize ?? compSize;

		const local = new Uint8Array(30 + nameBytes.byteLength);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(6, 0x0800, true);
		lv.setUint16(8, method, true);
		lv.setUint32(14, crc, true);
		lv.setUint32(18, compSize, true);
		lv.setUint32(22, uncompSize, true);
		lv.setUint16(26, nameBytes.byteLength, true);
		local.set(nameBytes, 30);

		const cd = new Uint8Array(46 + nameBytes.byteLength);
		const cv = new DataView(cd.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(8, 0x0800, true);
		cv.setUint16(10, method, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, compSize, true);
		cv.setUint32(24, uncompSize, true);
		cv.setUint16(28, nameBytes.byteLength, true);
		cv.setUint32(42, offset, true);
		cd.set(nameBytes, 46);

		parts.push(local, data);
		central.push(cd);
		offset += local.byteLength + compSize;
	}

	let cdSize = 0;
	for (const rec of central) {
		parts.push(rec);
		cdSize += rec.byteLength;
	}
	const eocd = new Uint8Array(22 + comment.byteLength);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, entries.length, true);
	ev.setUint16(10, entries.length, true);
	ev.setUint32(12, cdSize, true);
	ev.setUint32(16, offset, true);
	ev.setUint16(20, comment.byteLength, true);
	eocd.set(comment, 22);
	parts.push(eocd);

	return new Blob(parts, { type: "application/zip" });
}

async function deflateRaw(
	data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
	const compressedStream = new Blob([data])
		.stream()
		.pipeThrough(new CompressionStream("deflate-raw"));
	const buf = await new Response(compressedStream).arrayBuffer();
	return new Uint8Array(buf);
}

describe("projectZip archive codec", () => {
	test("round-trips STORE .acapella.zip preserving settings, FX, metadata, and exact binary bytes", async () => {
		const sopranoBytes = new Uint8Array([1, 2, 3, 4, 255, 128, 0, 42]);
		const bassBytes = new Uint8Array([9, 8, 7, 6, 5, 4]);
		const settings = pickProjectSettings({
			...DEFAULT_SETTINGS,
			bpm: 138,
			timeSignature: "3/4",
			videoAspectRatio: "9:16",
			trackOutlineMode: "custom",
			trackOutlineColor: "#ff00aa",
		});

		const soprano: TrackRecord = {
			id: 0,
			blob: new Blob([sopranoBytes], { type: "video/webm;codecs=vp9,opus" }),
			mimeType: "video/webm;codecs=vp9,opus",
			durationSec: 10.5,
			trimStartSec: 0.45,
			trimEndSec: 9.25,
			volume: 0.72,
			muted: false,
			syncOffsetMs: -85,
			mirrored: true,
			effects: {
				reverb: 0.5,
				echo: 0.25,
				echoTimeMs: 320,
				tone: "bright",
				compressor: true,
				eqBassDb: -3,
				eqMidDb: 2,
				eqHighDb: 5,
			},
		};
		const bass: TrackRecord = {
			id: 3,
			blob: new Blob([bassBytes], { type: "video/mp4" }),
			mimeType: "video/mp4",
			durationSec: 8,
			trimStartSec: 0,
			trimEndSec: 8,
			volume: 1,
			muted: true,
			syncOffsetMs: 40,
			mirrored: false,
			effects: { ...DEFAULT_EFFECTS },
		};

		const { blob, filename } = await exportProjectZip({
			name: "Sunday Morning Hymn!",
			settings,
			tracks: [soprano, null, null, bass],
		});
		expect(filename).toBe("sunday-morning-hymn.acapella.zip");

		const imported = await importProjectZip(blob);
		expect(imported.name).toBe("Sunday Morning Hymn!");
		expect(imported.settings).toEqual(settings);
		expect(imported.tracks[1]).toBeNull();
		expect(imported.tracks[2]).toBeNull();

		expect(imported.tracks[0]?.effects).toEqual(soprano.effects);
		expect(imported.tracks[0]?.syncOffsetMs).toBe(-85);
		expect(imported.tracks[0]?.trimStartSec).toBe(0.45);
		expect(imported.tracks[0]?.trimEndSec).toBe(9.25);
		expect(
			new Uint8Array(
				await (imported.tracks[0]?.blob.arrayBuffer() ?? new ArrayBuffer(0)),
			),
		).toEqual(sopranoBytes);

		expect(imported.tracks[3]?.muted).toBe(true);
		expect(imported.tracks[3]?.mimeType).toBe("video/mp4");
		expect(
			new Uint8Array(
				await (imported.tracks[3]?.blob.arrayBuffer() ?? new ArrayBuffer(0)),
			),
		).toEqual(bassBytes);
	});

	test("imports DEFLATE-compressed archives re-zipped externally", async () => {
		const encoder = new TextEncoder();
		const audioBytes = new Uint8Array([11, 22, 33, 44, 55, 66]);
		const manifestJson = new Uint8Array(
			encoder.encode(
				JSON.stringify({
					schemaVersion: 1,
					name: "Rezipped Choir",
					exportedAt: "2026-01-01T00:00:00.000Z",
					settings: pickProjectSettings(DEFAULT_SETTINGS),
					tracks: [
						{
							id: 1,
							file: "tracks/alto.webm",
							mimeType: "video/webm",
							durationSec: 4,
							trimStartSec: 0,
							trimEndSec: 4,
							volume: 0.8,
							muted: false,
							syncOffsetMs: 0,
							mirrored: true,
							effects: DEFAULT_EFFECTS,
						},
					],
				}),
			),
		);

		const zip = buildCustomZip([
			{
				name: "Rezipped/manifest.json",
				payload: await deflateRaw(manifestJson),
				uncompressedSize: manifestJson.byteLength,
				crcOverride: crc32Bytes(manifestJson),
				method: 8,
			},
			{
				name: "Rezipped/tracks/alto.webm",
				payload: await deflateRaw(audioBytes),
				uncompressedSize: audioBytes.byteLength,
				crcOverride: crc32Bytes(audioBytes),
				method: 8,
			},
		]);

		const imported = await importProjectZip(zip);
		expect(imported.name).toBe("Rezipped Choir");
		expect(
			new Uint8Array(
				await (imported.tracks[1]?.blob.arrayBuffer() ?? new ArrayBuffer(0)),
			),
		).toEqual(audioBytes);
	});

	test("rejects corrupt headers, CRC mismatches, path traversal, oversized manifests, 0-track zips, and bad MIME types", async () => {
		// Corrupt magic header
		await expect(
			importProjectZip(new Blob([new Uint8Array(32).fill(1)])),
		).rejects.toThrow("missing ZIP end header");

		const encoder = new TextEncoder();
		const validManifest = encoder.encode(
			JSON.stringify({
				schemaVersion: 1,
				name: "Valid",
				settings: pickProjectSettings(DEFAULT_SETTINGS),
				tracks: [
					{
						id: 0,
						file: "tracks/soprano.webm",
						mimeType: "video/webm",
						durationSec: 5,
					},
				],
			}),
		);

		// CRC32 mismatch
		const badCrcZip = buildCustomZip([
			{
				name: "manifest.json",
				payload: validManifest,
				crcOverride: 0xdeadbeef,
			},
			{ name: "tracks/soprano.webm", payload: new Uint8Array([1, 2, 3]) },
		]);
		await expect(importProjectZip(badCrcZip)).rejects.toThrow(
			"Checksum mismatch",
		);

		// Path traversal
		const traversalZip = buildCustomZip([
			{ name: "../evil.txt", payload: new Uint8Array([1]) },
		]);
		await expect(importProjectZip(traversalZip)).rejects.toThrow(
			"Unsafe archive entry path",
		);

		// Oversized manifest (> 64 KiB)
		const hugeManifest = new Uint8Array(65 * 1024).fill(0x20);
		const hugeZip = buildCustomZip([
			{ name: "manifest.json", payload: hugeManifest },
		]);
		await expect(importProjectZip(hugeZip)).rejects.toThrow(
			"exceeds the maximum allowed size",
		);

		// Zero tracks
		const emptyManifest = encoder.encode(
			JSON.stringify({
				schemaVersion: 1,
				name: "Empty",
				settings: pickProjectSettings(DEFAULT_SETTINGS),
				tracks: [],
			}),
		);
		const zeroTrackZip = buildCustomZip([
			{ name: "manifest.json", payload: emptyManifest },
		]);
		await expect(importProjectZip(zeroTrackZip)).rejects.toThrow(
			"contains no recorded tracks",
		);

		// Invalid MIME type
		const badMimeManifest = encoder.encode(
			JSON.stringify({
				schemaVersion: 1,
				name: "XSS",
				settings: pickProjectSettings(DEFAULT_SETTINGS),
				tracks: [
					{
						id: 0,
						file: "tracks/soprano.html",
						mimeType: "text/html",
						durationSec: 5,
					},
				],
			}),
		);
		const badMimeZip = buildCustomZip([
			{ name: "manifest.json", payload: badMimeManifest },
			{
				name: "tracks/soprano.html",
				payload: new Uint8Array([60, 104, 49, 62]),
			},
		]);
		await expect(importProjectZip(badMimeZip)).rejects.toThrow(
			"Unsupported media MIME type",
		);

		// EOCD signature bytes inside a trailing ZIP comment must not shadow the real EOCD
		const commentWithFakeEocd = new Uint8Array([
			0x01, 0x50, 0x4b, 0x05, 0x06, 0x00, 0x00,
		]);
		const commentedZip = buildCustomZip(
			[
				{ name: "manifest.json", payload: validManifest },
				{ name: "tracks/soprano.webm", payload: new Uint8Array([1, 2, 3]) },
			],
			commentWithFakeEocd,
		);
		expect((await importProjectZip(commentedZip)).name).toBe("Valid");

		// Excessive track durationSec
		const longTrackManifest = encoder.encode(
			JSON.stringify({
				schemaVersion: 1,
				name: "Too Long",
				settings: pickProjectSettings(DEFAULT_SETTINGS),
				tracks: [
					{
						id: 0,
						file: "tracks/soprano.webm",
						mimeType: "video/webm",
						durationSec: MAX_TRACK_DURATION_SEC + 1,
					},
				],
			}),
		);
		const longTrackZip = buildCustomZip([
			{ name: "manifest.json", payload: longTrackManifest },
			{ name: "tracks/soprano.webm", payload: new Uint8Array([1, 2, 3]) },
		]);
		await expect(importProjectZip(longTrackZip)).rejects.toThrow(
			"Invalid track metadata",
		);

		// Aggregate declared uncompressed size exceeding 2 GiB across multiple < 512 MiB entries
		const perEntryDeclared = 450 * 1024 * 1024;
		const aggregateBombZip = buildCustomZip(
			Array.from({ length: 5 }, (_, i) => ({
				name: `tracks/part-${i}.webm`,
				payload: new Uint8Array([1]),
				uncompressedSize: perEntryDeclared,
				method: 8,
			})),
		);
		await expect(importProjectZip(aggregateBombZip)).rejects.toThrow(
			"exceeds the maximum allowed size",
		);

		// Forged small uncompressedSize in DEFLATE header aborts stream at declared limit
		const actualDeflateData = new Uint8Array(1024).fill(0x41);
		const forgedDeflateZip = buildCustomZip([
			{
				name: "tracks/soprano.webm",
				payload: await deflateRaw(actualDeflateData),
				uncompressedSize: 8,
				crcOverride: crc32Bytes(actualDeflateData),
				method: 8,
			},
		]);
		await expect(importProjectZip(forgedDeflateZip)).rejects.toThrow(
			"exceeds the maximum allowed file size",
		);
	});
});
