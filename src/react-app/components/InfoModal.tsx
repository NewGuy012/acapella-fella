import { type RefObject, useEffect, useId, useRef } from "react";
import {
	FX_PRESETS,
	MAX_ECHO_MS,
	MAX_EQ_DB,
	MIN_ECHO_MS,
	MIN_EQ_DB,
	TONE_PRESETS,
} from "../lib/effects.ts";
import { ChevronDownIcon, InfoIcon } from "./Icons.tsx";

interface GuideItem {
	label: string;
	description: string;
}

interface GuideSection {
	title: string;
	items: readonly GuideItem[];
}

const FX_PRESET_NAMES = FX_PRESETS.map((preset) => preset.label).join(", ");
const TONE_NAMES = TONE_PRESETS.map((tone) => tone.label).join(", ");

const STUDIO_GUIDE_SECTIONS: readonly GuideSection[] = [
	{
		title: "Overdub",
		items: [
			{
				label: "Overdub On / Off",
				description:
					"Plays existing tracks while recording a new part. Use headphones to prevent bleed.",
			},
		],
	},
	{
		title: "Metronome",
		items: [
			{
				label: "Metronome On / Off",
				description:
					"Default On. Toggles count-in and recording click in the metronome dropdown; beat LEDs still run when Off.",
			},
			{
				label: "Tap",
				description:
					"Sets BPM in the metronome dropdown by averaging consecutive taps (gaps over 2s reset).",
			},
			{
				label: "Test / Stop Click",
				description:
					"Plays a standalone click in the metronome dropdown to check BPM and time signature.",
			},
			{
				label: "Play Click During Playback?",
				description:
					"Adds the click to Play All and Solo playback (excluded from exports).",
			},
			{
				label: "Metronome Sync On / Off",
				description:
					"Default On. Locks tempo once tracks exist and aligns non-overdub takes to one audio clock (Overdub always aligns tracks).",
			},
			{
				label: "Calibrate Sync",
				description:
					"Measures camera, mic, and speaker delay with 4 clicks in Settings (or fine-tune -10ms/+10ms for headphones) to align new recordings.",
			},
		],
	},
	{
		title: "Sound Effects (Track FX)",
		items: [
			{
				label: `Effect (${FX_PRESET_NAMES})`,
				description:
					"Vocal effect chains in the Effect dropdown. Choose Dry to disable all FX, or Add to All to apply a track's effects to every recorded track.",
			},
			{
				label: "Reverb",
				description: "Room ambiance and sustain (0–100%).",
			},
			{
				label: "Echo (Mix & Delay)",
				description: `Repeat volume (0–100%) and delay spacing (${MIN_ECHO_MS}–${MAX_ECHO_MS} ms).`,
			},
			{
				label: `Tone (${TONE_NAMES})`,
				description: "EQ curve: Natural, Warm, Bright, or Lo-Fi Radio.",
			},
			{
				label: "Leveler On / Off",
				description: "Gentle compressor that evens out soft and loud singing.",
			},
			{
				label: "EQ (High, Mid, Bass)",
				description: `Per-track 3-band equalizer (${MIN_EQ_DB} to +${MAX_EQ_DB} dB) in the EQ tab with Reset and Add to All.`,
			},
		],
	},
	{
		title: "Recordings & Backups",
		items: [
			{
				label: "Session & Save",
				description:
					"New takes stay in memory until you click Save to store clips, FX, trims, and tempo/layout settings locally.",
			},
			{
				label: "Recordings Sidebar",
				description:
					"Switch between saved recordings, rename, duplicate, or start a new recording without losing saved work.",
			},
			{
				label: ".acapella.zip Archives",
				description:
					"Export portable .acapella.zip backups to survive full browser site-data resets or restore recordings later.",
			},
		],
	},
];

interface InfoModalProps {
	open: boolean;
	onClose: () => void;
	returnFocusRef?: RefObject<HTMLButtonElement | null>;
}

/** Modal reference guide explaining metronome toggles, overdub, and per-track vocal FX. */
export function InfoModal({ open, onClose, returnFocusRef }: InfoModalProps) {
	const titleId = useId();
	const closeBtnRef = useRef<HTMLButtonElement>(null);
	const wasOpenRef = useRef(false);
	const onCloseRef = useRef(onClose);
	useEffect(() => {
		onCloseRef.current = onClose;
	}, [onClose]);

	useEffect(() => {
		if (open) {
			wasOpenRef.current = true;
			closeBtnRef.current?.focus();
			const onKeyDown = (event: KeyboardEvent) => {
				if (event.key !== "Escape") return;
				event.preventDefault();
				event.stopImmediatePropagation();
				onCloseRef.current();
			};
			document.addEventListener("keydown", onKeyDown, true);
			return () => document.removeEventListener("keydown", onKeyDown, true);
		}
		if (wasOpenRef.current) {
			wasOpenRef.current = false;
			returnFocusRef?.current?.focus();
		}
	}, [open, returnFocusRef]);

	if (!open) return null;

	return (
		<div
			className="info-modal-backdrop"
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				className="info-modal"
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
			>
				<div className="info-modal-header">
					<div>
						<h2 id={titleId} className="info-modal-title">
							Studio Settings Guide
						</h2>
						<p className="info-modal-subtitle">
							Quick reference for controls, FX, and storage.
						</p>
					</div>
					<button
						ref={closeBtnRef}
						type="button"
						className="info-modal-close"
						onClick={onClose}
						aria-label="Close studio settings guide"
					>
						×
					</button>
				</div>

				<div className="info-storage-banner">
					<InfoIcon className="info-storage-icon" width={16} height={16} />
					<div className="info-storage-content">
						<strong>Local-Only Storage</strong>
						<p>
							Nothing is uploaded. Scratchpad takes stay in memory for the
							current session until you click <strong>Save</strong> (stored
							locally in OPFS and IndexedDB) or <strong>Export</strong>. Back up
							with <code>.acapella.zip</code> to survive browser data resets.
						</p>
					</div>
				</div>

				{STUDIO_GUIDE_SECTIONS.map((section) => (
					<details key={section.title} className="info-section" open>
						<summary className="info-section-summary">
							<span className="info-section-title">{section.title}</span>
							<ChevronDownIcon
								className="info-section-chevron"
								width={14}
								height={14}
							/>
						</summary>
						<ul className="info-list">
							{section.items.map((item) => (
								<li key={item.label} className="info-item">
									<strong>{item.label}:</strong> {item.description}
								</li>
							))}
						</ul>
					</details>
				))}
			</div>
		</div>
	);
}
