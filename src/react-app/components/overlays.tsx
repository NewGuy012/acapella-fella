import {
	type ReactNode,
	type RefObject,
	useEffect,
	useId,
	useRef,
} from "react";

interface EscapeEntry {
	handler: () => void;
}

const escapeStack: EscapeEntry[] = [];
let attachedEscapeListener = false;

function handleGlobalKeyDown(event: KeyboardEvent) {
	if (event.key !== "Escape" || escapeStack.length === 0) return;
	const top = escapeStack[escapeStack.length - 1];
	event.preventDefault();
	top.handler();
}

function syncGlobalEscapeListener() {
	if (typeof document === "undefined") return;
	if (escapeStack.length > 0 && !attachedEscapeListener) {
		document.addEventListener("keydown", handleGlobalKeyDown);
		attachedEscapeListener = true;
	} else if (escapeStack.length === 0 && attachedEscapeListener) {
		document.removeEventListener("keydown", handleGlobalKeyDown);
		attachedEscapeListener = false;
	}
}

/** Registers a LIFO Escape handler on document (bubble phase so child inputs can stopPropagation). */
export function registerEscapeHandler(handler: () => void): () => void {
	const entry: EscapeEntry = { handler };
	escapeStack.push(entry);
	syncGlobalEscapeListener();
	return () => {
		const idx = escapeStack.lastIndexOf(entry);
		if (idx >= 0) escapeStack.splice(idx, 1);
		syncGlobalEscapeListener();
	};
}

/** React hook wrapper around registerEscapeHandler. */
export function useEscapeLayer(active: boolean, onEscape: () => void): void {
	const onEscapeRef = useRef(onEscape);
	useEffect(() => {
		onEscapeRef.current = onEscape;
	}, [onEscape]);

	useEffect(() => {
		if (!active) return;
		return registerEscapeHandler(() => onEscapeRef.current());
	}, [active]);
}

/** Handles LIFO Escape and outside pointerdown dismissal for floating popovers and menus. */
export function useDismissablePopover(
	open: boolean,
	containerRef: RefObject<HTMLElement | null>,
	onClose: () => void,
	returnFocusRef?: RefObject<HTMLElement | null>,
): void {
	const onCloseRef = useRef(onClose);
	useEffect(() => {
		onCloseRef.current = onClose;
	}, [onClose]);

	useEscapeLayer(open, () => {
		onCloseRef.current();
		returnFocusRef?.current?.focus();
	});

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!containerRef.current?.contains(event.target as Node)) {
				onCloseRef.current();
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [open, containerRef]);
}

interface ModalDialogProps {
	open: boolean;
	title: string;
	subtitle: string;
	closeLabel: string;
	isBusy?: boolean;
	className?: string;
	closeBtnRef?: RefObject<HTMLButtonElement | null>;
	onClose: () => void;
	children: ReactNode;
}

/** Accessible centered modal dialog with LIFO Escape handling and drag-safe backdrop dismissal. */
export function ModalDialog({
	open,
	title,
	subtitle,
	closeLabel,
	isBusy = false,
	className,
	closeBtnRef,
	onClose,
	children,
}: ModalDialogProps) {
	const titleId = useId();
	const pointerStartedOnBackdropRef = useRef(false);
	const isBusyRef = useRef(isBusy);
	const onCloseRef = useRef(onClose);

	useEffect(() => {
		isBusyRef.current = isBusy;
		onCloseRef.current = onClose;
	}, [isBusy, onClose]);

	useEscapeLayer(open, () => {
		if (!isBusyRef.current) onCloseRef.current();
	});

	if (!open) return null;

	return (
		<div
			className="info-modal-backdrop"
			onPointerDown={(event) => {
				pointerStartedOnBackdropRef.current =
					event.target === event.currentTarget;
			}}
			onClick={(event) => {
				const startedOnBackdrop = pointerStartedOnBackdropRef.current;
				pointerStartedOnBackdropRef.current = false;
				if (
					(startedOnBackdrop || event.detail === 0) &&
					event.target === event.currentTarget &&
					!isBusy
				) {
					onClose();
				}
			}}
		>
			<div
				className={className ? `info-modal ${className}` : "info-modal"}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
			>
				<div className="info-modal-header">
					<div>
						<h2 id={titleId} className="info-modal-title">
							{title}
						</h2>
						<p className="info-modal-subtitle">{subtitle}</p>
					</div>
					<button
						ref={closeBtnRef}
						type="button"
						className="info-modal-close"
						onClick={onClose}
						disabled={isBusy}
						aria-label={closeLabel}
					>
						×
					</button>
				</div>
				{children}
			</div>
		</div>
	);
}
