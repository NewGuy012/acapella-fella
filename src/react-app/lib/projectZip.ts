import { clampEffects } from "./effects.ts";
import { extensionForMimeType } from "./media.ts";
import {
	isAllowedTrackMimeType,
	sanitizeProjectName,
	sanitizeProjectSettings,
	sanitizeTrackMetadata,
} from "./timeline.ts";
import {
	type ProjectSettings,
	SLOT_ACCENTS,
	SLOT_INDICES,
	type SlotIndex,
	type TrackRecord,
} from "./types.ts";

const LOCAL_FILE_SIG = 0x04034b50;
const CENTRAL_DIR_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const FLAG_UTF8 = 0x0800;
const FLAG_ENCRYPTED = 0x0001;

const MAX_ZIP_ENTRIES = 16;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_TRACK_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_FILE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_TOTAL_EXTRACTED_BYTES = MAX_ZIP_FILE_BYTES;

interface ManifestTrackEntry {
	id: SlotIndex;
	file: string;
	mimeType: string;
	durationSec: number;
	trimStartSec: number;
	trimEndSec: number;
	volume: number;
	muted: boolean;
	syncOffsetMs: number;
	mirrored: boolean;
	effects: TrackRecord["effects"];
}

interface ProjectZipManifest {
	schemaVersion: 1;
	name: string;
	exportedAt: string;
	settings: ProjectSettings;
	tracks: ManifestTrackEntry[];
}

interface ExportProjectZipInput {
	name: string;
	settings: ProjectSettings;
	tracks: readonly (TrackRecord | null)[];
}

interface ImportedProjectData {
	name: string;
	settings: ProjectSettings;
	tracks: [
		TrackRecord | null,
		TrackRecord | null,
		TrackRecord | null,
		TrackRecord | null,
	];
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let bit = 0; bit < 8; bit++) {
			c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

function crc32(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < data.length; i++) {
		crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
	const year = Math.max(1980, Math.min(2107, date.getFullYear()));
	const dosTime =
		((date.getHours() & 0x1f) << 11) |
		((date.getMinutes() & 0x3f) << 5) |
		((date.getSeconds() >> 1) & 0x1f);
	const dosDate =
		(((year - 1980) & 0x7f) << 9) |
		(((date.getMonth() + 1) & 0x0f) << 5) |
		(date.getDate() & 0x1f);
	return { dosTime, dosDate };
}

/** Formats a safe download filename ending in `.acapella.zip`. */
function slugifyProjectFilename(name: string): string {
	const slug = sanitizeProjectName(name)
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return `${slug || "acapella-project"}.acapella.zip`;
}

/** Exports a project and its media tracks into a portable STORE-mode `.acapella.zip` archive. */
export async function exportProjectZip(
	input: ExportProjectZipInput,
): Promise<{ blob: Blob; filename: string }> {
	if (!input.tracks.some(Boolean)) {
		throw new Error("Record at least one track before exporting a project.");
	}

	const name = sanitizeProjectName(input.name);
	const settings = sanitizeProjectSettings(input.settings);
	const encoder = new TextEncoder();
	const manifestTracks: ManifestTrackEntry[] = [];
	const fileEntries: {
		nameBytes: Uint8Array<ArrayBuffer>;
		data: Uint8Array<ArrayBuffer>;
	}[] = [];

	for (const slot of SLOT_INDICES) {
		const track = input.tracks[slot];
		if (!track) continue;
		const ext = extensionForMimeType(track.mimeType);
		const file = `tracks/${SLOT_ACCENTS[slot].label.toLowerCase()}.${ext}`;
		const data = new Uint8Array(await track.blob.arrayBuffer());
		manifestTracks.push({
			id: slot,
			file,
			mimeType: track.mimeType,
			durationSec: track.durationSec,
			trimStartSec: track.trimStartSec,
			trimEndSec: track.trimEndSec,
			volume: track.volume,
			muted: track.muted,
			syncOffsetMs: track.syncOffsetMs,
			mirrored: track.mirrored,
			effects: clampEffects(track.effects),
		});
		fileEntries.push({
			nameBytes: new Uint8Array(encoder.encode(file)),
			data,
		});
	}

	const manifest: ProjectZipManifest = {
		schemaVersion: 1,
		name,
		exportedAt: new Date().toISOString(),
		settings,
		tracks: manifestTracks,
	};
	const manifestBytes = new Uint8Array(
		encoder.encode(JSON.stringify(manifest, null, 2)),
	);
	const allEntries = [
		{
			nameBytes: new Uint8Array(encoder.encode("manifest.json")),
			data: manifestBytes,
		},
		...fileEntries,
	];

	const { dosTime, dosDate } = toDosTimeDate(new Date());
	const parts: BlobPart[] = [];
	const centralRecords: Uint8Array<ArrayBuffer>[] = [];
	let offset = 0;

	for (const entry of allEntries) {
		const crc = crc32(entry.data);
		const size = entry.data.byteLength;
		const nameLen = entry.nameBytes.byteLength;

		if (offset + 30 + nameLen + size > 0xffffffff) {
			throw new Error("Project exceeds the 4 GB ZIP32 archive limit.");
		}

		const localHeader = new Uint8Array(30 + nameLen);
		const lv = new DataView(localHeader.buffer);
		lv.setUint32(0, LOCAL_FILE_SIG, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(6, FLAG_UTF8, true);
		lv.setUint16(8, METHOD_STORE, true);
		lv.setUint16(10, dosTime, true);
		lv.setUint16(12, dosDate, true);
		lv.setUint32(14, crc, true);
		lv.setUint32(18, size, true);
		lv.setUint32(22, size, true);
		lv.setUint16(26, nameLen, true);
		lv.setUint16(28, 0, true);
		localHeader.set(entry.nameBytes, 30);

		const cdHeader = new Uint8Array(46 + nameLen);
		const cv = new DataView(cdHeader.buffer);
		cv.setUint32(0, CENTRAL_DIR_SIG, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(8, FLAG_UTF8, true);
		cv.setUint16(10, METHOD_STORE, true);
		cv.setUint16(12, dosTime, true);
		cv.setUint16(14, dosDate, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, size, true);
		cv.setUint32(24, size, true);
		cv.setUint16(28, nameLen, true);
		cv.setUint16(30, 0, true);
		cv.setUint16(32, 0, true);
		cv.setUint16(34, 0, true);
		cv.setUint16(36, 0, true);
		cv.setUint32(38, 0, true);
		cv.setUint32(42, offset, true);
		cdHeader.set(entry.nameBytes, 46);

		parts.push(localHeader, entry.data);
		centralRecords.push(cdHeader);
		offset += localHeader.byteLength + size;
	}

	let cdSize = 0;
	for (const rec of centralRecords) {
		parts.push(rec);
		cdSize += rec.byteLength;
	}

	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, EOCD_SIG, true);
	ev.setUint16(4, 0, true);
	ev.setUint16(6, 0, true);
	ev.setUint16(8, allEntries.length, true);
	ev.setUint16(10, allEntries.length, true);
	ev.setUint32(12, cdSize, true);
	ev.setUint32(16, offset, true);
	ev.setUint16(20, 0, true);
	parts.push(eocd);

	return {
		blob: new Blob(parts, { type: "application/zip" }),
		filename: slugifyProjectFilename(name),
	};
}

function assertSafeEntryPath(rawPath: string): string {
	if (
		!rawPath ||
		rawPath.includes("\0") ||
		rawPath.includes("\\") ||
		rawPath.startsWith("/") ||
		/^[a-zA-Z]:/.test(rawPath)
	) {
		throw new Error(`Invalid archive entry path: ${rawPath}`);
	}
	const trimmed = rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
	const segments = trimmed.split("/");
	if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
		throw new Error(`Unsafe archive entry path: ${rawPath}`);
	}
	return rawPath;
}

function isMacOsMetadataPath(path: string): boolean {
	return (
		path.startsWith("__MACOSX/") ||
		path === "__MACOSX" ||
		path === ".DS_Store" ||
		path.endsWith("/.DS_Store")
	);
}

async function inflateWithLimit(
	compressed: Uint8Array<ArrayBuffer>,
	maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
	if (typeof DecompressionStream === "undefined") {
		throw new Error("Deflate-compressed ZIP archives are unsupported here.");
	}
	const stream = new Blob([compressed])
		.stream()
		.pipeThrough(new DecompressionStream("deflate-raw"));
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel().catch(() => undefined);
				throw new Error("Archive entry exceeds the maximum allowed file size.");
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	const output = new Uint8Array(totalBytes);
	let cursor = 0;
	for (const chunk of chunks) {
		output.set(chunk, cursor);
		cursor += chunk.byteLength;
	}
	return output;
}

function findEocdOffset(view: DataView, byteLength: number): number {
	const minOffset = Math.max(0, byteLength - 22 - 0xffff);
	for (let pos = byteLength - 22; pos >= minOffset; pos--) {
		if (
			view.getUint32(pos, true) === EOCD_SIG &&
			pos + 22 + view.getUint16(pos + 20, true) === byteLength
		) {
			return pos;
		}
	}
	return -1;
}

/** Parses and strictly validates a `.acapella.zip` backup archive (STORE and DEFLATE). */
export async function importProjectZip(
	blob: Blob,
): Promise<ImportedProjectData> {
	if (blob.size < 22) {
		throw new Error("Invalid .acapella.zip file (archive is too small).");
	}
	if (blob.size > MAX_ZIP_FILE_BYTES) {
		throw new Error("Archive exceeds the 2 GB maximum import size.");
	}

	const bytes = new Uint8Array(await blob.arrayBuffer());
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const eocdOffset = findEocdOffset(view, bytes.byteLength);
	if (eocdOffset < 0) {
		throw new Error("Invalid .acapella.zip file (missing ZIP end header).");
	}

	const diskNumber = view.getUint16(eocdOffset + 4, true);
	const cdDisk = view.getUint16(eocdOffset + 6, true);
	const entryCount = view.getUint16(eocdOffset + 8, true);
	const totalEntries = view.getUint16(eocdOffset + 10, true);
	const cdSize = view.getUint32(eocdOffset + 12, true);
	const cdOffset = view.getUint32(eocdOffset + 16, true);

	if (diskNumber !== 0 || cdDisk !== 0 || entryCount !== totalEntries) {
		throw new Error("Multi-disk ZIP archives are not supported.");
	}
	if (entryCount === 0 || entryCount > MAX_ZIP_ENTRIES) {
		throw new Error(
			`Archive must contain 1 to ${MAX_ZIP_ENTRIES} entries (found ${entryCount}).`,
		);
	}
	if (cdOffset + cdSize > eocdOffset) {
		throw new Error("Corrupt ZIP central directory bounds.");
	}

	const decoder = new TextDecoder("utf-8", { fatal: true });
	const pendingEntries: {
		safeName: string;
		method: number;
		expectedCrc: number;
		compressedSize: number;
		uncompressedSize: number;
		localOffset: number;
		maxSize: number;
	}[] = [];
	const seenNames = new Set<string>();
	let totalDeclaredBytes = 0;
	let cursor = cdOffset;

	for (let i = 0; i < entryCount; i++) {
		if (cursor + 46 > cdOffset + cdSize) {
			throw new Error("Truncated ZIP central directory entry.");
		}
		if (view.getUint32(cursor, true) !== CENTRAL_DIR_SIG) {
			throw new Error("Invalid ZIP central directory signature.");
		}

		const flags = view.getUint16(cursor + 8, true);
		const method = view.getUint16(cursor + 10, true);
		const expectedCrc = view.getUint32(cursor + 16, true);
		const compressedSize = view.getUint32(cursor + 20, true);
		const uncompressedSize = view.getUint32(cursor + 24, true);
		const nameLen = view.getUint16(cursor + 28, true);
		const extraLen = view.getUint16(cursor + 30, true);
		const commentLen = view.getUint16(cursor + 32, true);
		const localOffset = view.getUint32(cursor + 42, true);

		if ((flags & FLAG_ENCRYPTED) !== 0) {
			throw new Error("Encrypted ZIP archives are not supported.");
		}
		if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
			throw new Error(`Unsupported ZIP compression method (${method}).`);
		}
		const nameStart = cursor + 46;
		const nextCursor = nameStart + nameLen + extraLen + commentLen;
		if (nextCursor > cdOffset + cdSize) {
			throw new Error("Corrupt ZIP entry header lengths.");
		}

		let rawName: string;
		try {
			rawName = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
		} catch {
			throw new Error("Archive contains invalid UTF-8 entry names.");
		}
		cursor = nextCursor;

		const safeName = assertSafeEntryPath(rawName);
		if (safeName.endsWith("/") || isMacOsMetadataPath(safeName)) {
			continue;
		}
		if (seenNames.has(safeName)) {
			throw new Error(`Duplicate archive entry: ${safeName}`);
		}
		seenNames.add(safeName);

		const isManifest =
			safeName === "manifest.json" || safeName.endsWith("/manifest.json");
		const maxSize = isManifest ? MAX_MANIFEST_BYTES : MAX_TRACK_BYTES;
		totalDeclaredBytes += uncompressedSize;
		if (
			uncompressedSize > maxSize ||
			compressedSize > maxSize ||
			totalDeclaredBytes > MAX_TOTAL_EXTRACTED_BYTES
		) {
			throw new Error(
				`Archive entry "${safeName}" exceeds the maximum allowed size.`,
			);
		}

		pendingEntries.push({
			safeName,
			method,
			expectedCrc,
			compressedSize,
			uncompressedSize,
			localOffset,
			maxSize,
		});
	}

	const extracted = new Map<string, Uint8Array<ArrayBuffer>>();
	let totalExtractedBytes = 0;

	for (const entry of pendingEntries) {
		const {
			safeName,
			method,
			expectedCrc,
			compressedSize,
			uncompressedSize,
			localOffset,
			maxSize,
		} = entry;
		const entryBudget = Math.min(
			maxSize,
			MAX_TOTAL_EXTRACTED_BYTES - totalExtractedBytes,
		);

		if (localOffset + 30 > cdOffset) {
			throw new Error("Corrupt ZIP local header offset.");
		}
		if (view.getUint32(localOffset, true) !== LOCAL_FILE_SIG) {
			throw new Error("Invalid ZIP local file header signature.");
		}
		const localNameLen = view.getUint16(localOffset + 26, true);
		const localExtraLen = view.getUint16(localOffset + 28, true);
		const dataStart = localOffset + 30 + localNameLen + localExtraLen;
		const dataEnd = dataStart + compressedSize;
		if (dataEnd > cdOffset) {
			throw new Error("Truncated ZIP file payload.");
		}

		const compressedSlice = bytes.subarray(dataStart, dataEnd);
		let payload: Uint8Array<ArrayBuffer>;
		if (method === METHOD_STORE) {
			if (compressedSize !== uncompressedSize) {
				throw new Error(`Corrupt STORE entry size for "${safeName}".`);
			}
			payload = compressedSlice;
		} else {
			payload = await inflateWithLimit(
				compressedSlice,
				Math.min(uncompressedSize, entryBudget),
			);
			if (payload.byteLength !== uncompressedSize) {
				throw new Error(`Corrupt DEFLATE entry size for "${safeName}".`);
			}
		}

		if (crc32(payload) !== expectedCrc) {
			throw new Error(`Checksum mismatch for "${safeName}".`);
		}
		totalExtractedBytes += payload.byteLength;
		extracted.set(safeName, payload);
	}

	let rootPrefix = "";
	let manifestBytes = extracted.get("manifest.json");
	if (!manifestBytes) {
		const wrappedManifestKey = [...extracted.keys()].find((key) =>
			/^[^/]+\/manifest\.json$/.test(key),
		);
		if (wrappedManifestKey) {
			rootPrefix = wrappedManifestKey.slice(
				0,
				wrappedManifestKey.length - "manifest.json".length,
			);
			manifestBytes = extracted.get(wrappedManifestKey);
		}
	}
	if (!manifestBytes) {
		throw new Error('Archive is missing "manifest.json".');
	}

	let parsedManifest: unknown;
	try {
		parsedManifest = JSON.parse(decoder.decode(manifestBytes));
	} catch {
		throw new Error('Archive "manifest.json" is not valid JSON.');
	}

	if (!parsedManifest || typeof parsedManifest !== "object") {
		throw new Error("Invalid project manifest format.");
	}
	const manifest = parsedManifest as Partial<ProjectZipManifest>;
	if (manifest.schemaVersion !== 1) {
		throw new Error("Unsupported project archive schema version.");
	}
	if (!Array.isArray(manifest.tracks)) {
		throw new Error("Project manifest is missing tracks.");
	}

	const tracks: ImportedProjectData["tracks"] = [null, null, null, null];
	const seenSlots = new Set<SlotIndex>();
	let trackCount = 0;

	for (const rawTrack of manifest.tracks) {
		if (!rawTrack || typeof rawTrack !== "object") {
			throw new Error("Invalid track entry in manifest.");
		}
		const entry = rawTrack as Partial<ManifestTrackEntry>;
		const slot = entry.id;
		if (slot !== 0 && slot !== 1 && slot !== 2 && slot !== 3) {
			throw new Error("Invalid SATB track slot in manifest.");
		}
		if (seenSlots.has(slot)) {
			throw new Error(`Duplicate track slot ${slot} in manifest.`);
		}
		seenSlots.add(slot);

		if (typeof entry.file !== "string" || !entry.file) {
			throw new Error(`Missing media file reference for slot ${slot}.`);
		}
		const safeFile = assertSafeEntryPath(entry.file);
		const trackBytes =
			extracted.get(`${rootPrefix}${safeFile}`) ?? extracted.get(safeFile);
		if (!trackBytes || trackBytes.byteLength === 0) {
			throw new Error(`Archive is missing track file "${safeFile}".`);
		}
		if (!isAllowedTrackMimeType(entry.mimeType)) {
			throw new Error(`Unsupported media MIME type for "${safeFile}".`);
		}
		const sanitizedMeta = sanitizeTrackMetadata(slot, entry);
		if (!sanitizedMeta) {
			throw new Error(`Invalid track metadata for "${safeFile}".`);
		}

		tracks[slot] = {
			...sanitizedMeta,
			blob: new Blob([trackBytes], { type: sanitizedMeta.mimeType }),
		};
		trackCount++;
	}

	if (trackCount === 0) {
		throw new Error("Project archive contains no recorded tracks.");
	}

	return {
		name: sanitizeProjectName(manifest.name),
		settings: sanitizeProjectSettings(manifest.settings),
		tracks,
	};
}
