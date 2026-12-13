import { useEffect, useId, useRef, useState } from "react";
import { sanitizeProjectName } from "../lib/timeline.ts";
import { MAX_PROJECT_NAME_LENGTH } from "../lib/types.ts";
import { ModalDialog } from "./overlays.tsx";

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
	const inputId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const initialNameRef = useRef(initialName);
	const [nameDraft, setNameDraft] = useState(initialName);

	useEffect(() => {
		initialNameRef.current = initialName;
	}, [initialName]);

	useEffect(() => {
		if (!mode) return;
		setNameDraft(initialNameRef.current);
		queueMicrotask(() => {
			inputRef.current?.focus();
			inputRef.current?.select();
		});
	}, [mode]);

	const cleanName = sanitizeProjectName(nameDraft, "");
	const isSaveAs = mode === "save-as";

	return (
		<ModalDialog
			open={mode !== null}
			className="project-modal"
			title={isSaveAs ? "Save Recording As" : "Save Recording"}
			subtitle="Stores all recorded clips, vocal FX, trims, and tempo locally."
			closeLabel="Cancel saving recording"
			isBusy={isBusy}
			onClose={onCancel}
		>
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
		</ModalDialog>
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
	const inputId = useId();
	const cancelBtnRef = useRef<HTMLButtonElement>(null);
	const defaultNameRef = useRef(defaultName);
	const [nameDraft, setNameDraft] = useState(defaultName);

	useEffect(() => {
		defaultNameRef.current = defaultName;
	}, [defaultName]);

	useEffect(() => {
		if (!open) return;
		setNameDraft(defaultNameRef.current);
		queueMicrotask(() => cancelBtnRef.current?.focus());
	}, [open]);

	const cleanName = sanitizeProjectName(nameDraft, "");
	const canSave =
		recordedCount > 0 && !isBusy && (!needsProjectName || Boolean(cleanName));

	return (
		<ModalDialog
			open={open}
			className="project-modal"
			title="Unsaved Changes"
			subtitle={`Save your current changes before you ${targetLabel}?`}
			closeLabel="Cancel switching recording"
			isBusy={isBusy}
			onClose={onCancel}
		>
			<form
				className="project-dialog-form"
				onSubmit={(event) => {
					event.preventDefault();
					if (!canSave) return;
					onSaveAndContinue(needsProjectName ? cleanName : undefined);
				}}
			>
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
						{!cleanName && (
							<small className="popover-hint">Enter a recording name.</small>
						)}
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
						type="submit"
						className="ghost-btn is-active"
						disabled={!canSave}
					>
						{isBusy ? "Saving..." : "Save & Switch"}
					</button>
				</div>
			</form>
		</ModalDialog>
	);
}
