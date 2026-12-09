import { type RefObject, useEffect, useId, useRef } from "react";
import {
	FX_PRESETS,
	MAX_ECHO_MS,
	MIN_ECHO_MS,
	TONE_PRESETS,
} from "../lib/effects.ts";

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
		title: "Metronome",
		items: [
			{
				label: "Metronome On / Off",
				description:
					"Plays an audible click during the 1-bar count-in and recording. Visual beat LEDs and the count-in still run when Off.",
			},
			{
				label: "Test / Stop Click",
				description:
					"Toggles a standalone click so you can check your BPM and time signature before recording.",
			},
			{
				label: "Play Click",
				description:
					"Plays the metronome click alongside tracks during Play All and Solo playback (never included in video or audio exports).",
			},
			{
				label: "Metronome Sync On / Off",
				description:
					"Default On. Locks BPM and time signature once tracks exist, syncs overdubs and Play Click to one sample-accurate audio clock, pre-rolls recording start, and pre-fills device latency compensation.",
			},
			{
				label: "Calibrate Sync (Audio / Cam)",
				description:
					"Plays 4 short clicks into your mic to measure speaker, headphone, or Bluetooth round-trip latency and auto-compensate new recordings.",
			},
		],
	},
	{
		title: "Overdub",
		items: [
			{
				label: "Overdub On / Off",
				description:
					"Plays existing recorded tracks in sync while you record a new part so you can harmonize along. Turn Off to record alone; use headphones when On to prevent mic bleed.",
			},
		],
	},
	{
		title: "Sound Effects (Track FX)",
		items: [
			{
				label: `Presets (${FX_PRESET_NAMES})`,
				description:
					"One-click combinations of Reverb, Echo, Tone, and Leveler. Choose Dry to turn all effects off.",
			},
			{
				label: "Reverb",
				description:
					"Adds room ambiance and vocal sustain behind your voice (0% dry to 100% spacious hall).",
			},
			{
				label: "Echo (Mix & Delay)",
				description: `Left slider sets repeating echo volume (0–100%); right slider sets delay spacing (${MIN_ECHO_MS}–${MAX_ECHO_MS} ms) when Echo is above 0%.`,
			},
			{
				label: `Tone (${TONE_NAMES})`,
				description:
					"Shapes vocal EQ: Natural (flat), Warm (fuller lows, softer highs), Bright (crisp vocal presence), or Lo-Fi Radio (vintage midrange).",
			},
			{
				label: "Leveler On / Off",
				description:
					"Gentle vocal compressor that evens out volume differences between soft and loud phrases.",
			},
		],
	},
	{
		title: "Local-Only Storage",
		items: [
			{
				label: "Saved in This Browser Only (IndexedDB)",
				description:
					"Recordings, mixes, FX, and settings stay locally on your device—nothing is uploaded to a server. Clearing browser site data deletes tracks and nothing syncs across devices, so download clips or Export 2x2 to keep copies.",
			},
		],
	},
];

export interface InfoModalProps {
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
	onCloseRef.current = onClose;

	useEffect(() => {
		if (open) {
			wasOpenRef.current = true;
			closeBtnRef.current?.focus();
			const onKeyDown = (event: KeyboardEvent) => {
				if (event.key === "Escape") onCloseRef.current();
			};
			document.addEventListener("keydown", onKeyDown);
			return () => document.removeEventListener("keydown", onKeyDown);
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
							What each metronome toggle, overdub, FX, and storage setting does.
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

				{STUDIO_GUIDE_SECTIONS.map((section) => (
					<section key={section.title} className="info-section">
						<h3 className="info-section-title">{section.title}</h3>
						<dl className="info-list">
							{section.items.map((item) => (
								<div key={item.label} className="info-item">
									<dt>{item.label}</dt>
									<dd>{item.description}</dd>
								</div>
							))}
						</dl>
					</section>
				))}
			</div>
		</div>
	);
}
