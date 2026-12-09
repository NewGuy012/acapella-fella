import { useEffect, useId, useRef, useState } from "react";
import { sanitizeProjectName } from "../lib/timeline.ts";
import { MAX_PROJECT_NAME_LENGTH } from "../lib/types.ts";

interface SaveProjectModalProps {
	mode: "save" | "save-as" | null;
	initialName: string;
	isBusy: boolean;
	onConfirm: (name: string) => void;
	onCancel: () => void;
}

/** Modal dialog prompting for a project name on first Save or Save As. */
export function SaveProjectModal({
	mode,
	initialName,
	isBusy,
	onConfirm,
	onCancel,
}: SaveProjectModalProps) {
	const titleId = useId();
	const inputId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const onCancelRef = useRef(onCancel);
	const isBusyRef = useRef(isBusy);
	const initialNameRef = useRef(initialName);
	const [nameDraft, setNameDraft] = useState(initialName);

	useEffect(() => {
		onCancelRef.current = onCancel;
		isBusyRef.current = isBusy;
		initialNameRef.current = initialName;
	}, [onCancel, isBusy, initialName]);

	useEffect(() => {
		if (!mode) return;
		setNameDraft(initialNameRef.current);
		queueMicrotask(() => {
			inputRef.current?.focus();
			inputRef.current?.select();
		});
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (!isBusyRef.current) onCancelRef.current();
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [mode]);

	if (!mode) return null;

	const cleanName = sanitizeProjectName(nameDraft, "");
	const isSaveAs = mode === "save-as";

	return (
		<div
			className="info-modal-backdrop"
			onClick={(event) => {
				if (event.target === event.currentTarget && !isBusy) onCancel();
			}}
		>
			<div
				className="info-modal project-modal"
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
			>
				<div className="info-modal-header">
					<div>
						<h2 id={titleId} className="info-modal-title">
							{isSaveAs ? "Save Recording As" : "Save Recording"}
						</h2>
						<p className="info-modal-subtitle">
							Stores all recorded clips, vocal FX, trims, and tempo locally.
						</p>
					</div>
					<button
						type="button"
						className="info-modal-close"
						onClick={onCancel}
						disabled={isBusy}
						aria-label="Cancel saving recording"
					>
						×
					</button>
				</div>

				<form
					className="project-dialog-form"
					onSubmit={(event) => {
						event.preventDefault();
						if (!cleanName || isBusy) return;
						onConfirm(cleanName);
					}}
				>
					<div className="popover-field">
						<label htmlFor={inputId}>Recording Name</label>
						<input
							ref={inputRef}
							id={inputId}
							type="text"
							className="project-dialog-input"
							value={nameDraft}
							maxLength={MAX_PROJECT_NAME_LENGTH}
							placeholder="e.g. Amazing Grace SATB"
							onChange={(event) => setNameDraft(event.target.value)}
						/>
						{!cleanName && (
							<small className="popover-hint">Enter a recording name.</small>
						)}
					</div>

					<div className="project-dialog-actions">
						<button
							type="button"
							className="ghost-btn"
							onClick={onCancel}
							disabled={isBusy}
						>
							Cancel
						</button>
						<button
							type="submit"
							className="ghost-btn is-active"
							disabled={!cleanName || isBusy}
						>
							{isBusy ? "Saving..." : isSaveAs ? "Save Copy" : "Save Recording"}
						</button>
					</div>
				</form>
			</div>
		</div>
	);
}

interface UnsavedChangesModalProps {
	open: boolean;
	targetLabel: string;
	needsProjectName: boolean;
	defaultName: string;
	recordedCount: number;
	isBusy: boolean;
	onSaveAndContinue: (name?: string) => void;
	onDiscardAndContinue: () => void;
	onCancel: () => void;
}

/** Confirmation dialog when switching projects or clearing to a new project with unsaved changes. */
export function UnsavedChangesModal({
	open,
	targetLabel,
	needsProjectName,
	defaultName,
	recordedCount,
	isBusy,
	onSaveAndContinue,
	onDiscardAndContinue,
	onCancel,
}: UnsavedChangesModalProps) {
	const titleId = useId();
	const inputId = useId();
	const cancelBtnRef = useRef<HTMLButtonElement>(null);
	const onCancelRef = useRef(onCancel);
	const isBusyRef = useRef(isBusy);
	const defaultNameRef = useRef(defaultName);
	const [nameDraft, setNameDraft] = useState(defaultName);

	useEffect(() => {
		onCancelRef.current = onCancel;
		isBusyRef.current = isBusy;
		defaultNameRef.current = defaultName;
	}, [onCancel, isBusy, defaultName]);

	useEffect(() => {
		if (!open) return;
		setNameDraft(defaultNameRef.current);
		queueMicrotask(() => cancelBtnRef.current?.focus());
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (!isBusyRef.current) onCancelRef.current();
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [open]);

	if (!open) return null;

	const cleanName = sanitizeProjectName(nameDraft, "");
	const canSave =
		recordedCount > 0 && !isBusy && (!needsProjectName || Boolean(cleanName));

	return (
		<div
			className="info-modal-backdrop"
			onClick={(event) => {
				if (event.target === event.currentTarget && !isBusy) onCancel();
			}}
		>
			<div
				className="info-modal project-modal"
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
			>
				<div className="info-modal-header">
					<div>
						<h2 id={titleId} className="info-modal-title">
							Unsaved Changes
						</h2>
						<p className="info-modal-subtitle">
							Save your current changes before you {targetLabel}?
						</p>
					</div>
					<button
						type="button"
						className="info-modal-close"
						onClick={onCancel}
						disabled={isBusy}
						aria-label="Cancel switching recording"
					>
						×
					</button>
				</div>

				{needsProjectName && recordedCount > 0 && (
					<div className="popover-field">
						<label htmlFor={inputId}>Recording Name</label>
						<input
							id={inputId}
							type="text"
							className="project-dialog-input"
							value={nameDraft}
							maxLength={MAX_PROJECT_NAME_LENGTH}
							onChange={(event) => setNameDraft(event.target.value)}
						/>
					</div>
				)}

				{recordedCount === 0 && (
					<small className="popover-hint">
						Record at least 1 track to save changes, or discard to switch.
					</small>
				)}

				<div className="project-dialog-actions">
					<button
						ref={cancelBtnRef}
						type="button"
						className="ghost-btn"
						onClick={onCancel}
						disabled={isBusy}
					>
						Cancel
					</button>
					<button
						type="button"
						className="ghost-btn is-danger"
						onClick={onDiscardAndContinue}
						disabled={isBusy}
					>
						Discard &amp; Switch
					</button>
					<button
						type="button"
						className="ghost-btn is-active"
						onClick={() =>
							onSaveAndContinue(needsProjectName ? cleanName : undefined)
						}
						disabled={!canSave}
					>
						{isBusy ? "Saving..." : "Save & Switch"}
					</button>
				</div>
			</div>
		</div>
	);
}
