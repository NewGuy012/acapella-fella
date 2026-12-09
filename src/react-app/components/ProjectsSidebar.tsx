import {
	type CSSProperties,
	type RefObject,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import type { StorageEstimate } from "../lib/storage.ts";
import { formatBytes, sanitizeProjectName } from "../lib/timeline.ts";
import {
	MAX_PROJECT_NAME_LENGTH,
	type ProjectRecord,
	SLOT_ACCENTS,
	SLOT_INDICES,
} from "../lib/types.ts";
import {
	CopyIcon,
	DownloadIcon,
	EditIcon,
	FolderIcon,
	PlusIcon,
	SaveIcon,
	SidebarIcon,
	TrashIcon,
	UploadIcon,
} from "./Icons.tsx";

interface ProjectsSidebarProps {
	open: boolean;
	projects: readonly ProjectRecord[];
	activeProjectId: string | null;
	activeProjectName: string;
	isDirty: boolean;
	recordedCount: number;
	isBusy: boolean;
	errorMessage?: string | null;
	storageEstimate: StorageEstimate | null;
	mobileReturnFocusRef?: RefObject<HTMLButtonElement | null>;
	onToggleOpen: () => void;
	onClose: () => void;
	onDismissError?: () => void;
	onNewProject: () => void;
	onSaveProject: () => void;
	onSaveAsProject: () => void;
	onLoadProject: (id: string) => void;
	onRenameProject: (id: string, name: string) => void;
	onDuplicateProject: (id: string) => void;
	onDeleteProject: (id: string) => void;
	onExportProjectZip: (id: string) => void;
	onImportProjectZip: (file: File) => void;
}

function formatSavedAt(timestampMs: number): string {
	const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
	if (diffSec < 60) return "Just now";
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m ago`;
	const diffHr = Math.floor(diffMin / 60);
	if (diffHr < 24) return `${diffHr}h ago`;
	return new Date(timestampMs).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
	});
}

/** Collapsible left sidebar navigation rail (56px collapsed) expanding to full saved-projects panel. */
export function ProjectsSidebar({
	open,
	projects,
	activeProjectId,
	activeProjectName,
	isDirty,
	recordedCount,
	isBusy,
	errorMessage,
	storageEstimate,
	mobileReturnFocusRef,
	onToggleOpen,
	onClose,
	onDismissError,
	onNewProject,
	onSaveProject,
	onSaveAsProject,
	onLoadProject,
	onRenameProject,
	onDuplicateProject,
	onDeleteProject,
	onExportProjectZip,
	onImportProjectZip,
}: ProjectsSidebarProps) {
	const titleId = useId();
	const collapseBtnRef = useRef<HTMLButtonElement>(null);
	const expandBtnRef = useRef<HTMLButtonElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const renameInputRef = useRef<HTMLInputElement>(null);
	const wasOpenRef = useRef(false);
	const onCloseRef = useRef(onClose);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

	useEffect(() => {
		onCloseRef.current = onClose;
	}, [onClose]);

	useEffect(() => {
		if (open) {
			wasOpenRef.current = true;
			collapseBtnRef.current?.focus();
			const onKeyDown = (event: KeyboardEvent) => {
				if (event.key === "Escape") onCloseRef.current();
			};
			document.addEventListener("keydown", onKeyDown);
			return () => document.removeEventListener("keydown", onKeyDown);
		}
		setRenamingId(null);
		setConfirmDeleteId(null);
		if (wasOpenRef.current) {
			wasOpenRef.current = false;
			if (expandBtnRef.current && expandBtnRef.current.offsetParent !== null) {
				expandBtnRef.current.focus();
			} else {
				mobileReturnFocusRef?.current?.focus();
			}
		}
	}, [open, mobileReturnFocusRef]);

	useEffect(() => {
		if (renamingId) {
			renameInputRef.current?.focus();
			renameInputRef.current?.select();
		}
	}, [renamingId]);

	useEffect(() => {
		if (!confirmDeleteId) return;
		if (isBusy) {
			setConfirmDeleteId(null);
			return;
		}
		const timer = setTimeout(() => setConfirmDeleteId(null), 3000);
		return () => clearTimeout(timer);
	}, [confirmDeleteId, isBusy]);

	const canSave = recordedCount > 0 && !isBusy;
	const usagePct =
		storageEstimate && storageEstimate.quotaBytes > 0
			? Math.min(
					100,
					Math.round(
						(storageEstimate.usageBytes / storageEstimate.quotaBytes) * 100,
					),
				)
			: 0;
	const saveTitle =
		recordedCount === 0
			? "Record at least 1 track before saving"
			: activeProjectId
				? `Save changes to "${activeProjectName}"`
				: "Save current scratchpad as a local project";

	return (
		<>
			{open && (
				<div
					className="projects-backdrop"
					aria-hidden="true"
					onClick={onClose}
				/>
			)}

			<aside
				className={`projects-sidebar ${open ? "is-expanded" : "is-collapsed"}`}
				aria-label={open ? undefined : "Projects navigation"}
				aria-labelledby={open ? titleId : undefined}
			>
				<input
					ref={fileInputRef}
					type="file"
					accept=".zip,application/zip"
					hidden
					aria-label="Import .acapella.zip backup"
					onChange={(event) => {
						const file = event.target.files?.[0];
						event.target.value = "";
						if (file) onImportProjectZip(file);
					}}
				/>

				{!open ? (
					<nav className="projects-rail" aria-label="Projects sidebar controls">
						<div className="projects-rail-top">
							<button
								ref={expandBtnRef}
								type="button"
								className="projects-rail-btn"
								onClick={onToggleOpen}
								aria-expanded={false}
								aria-label="Expand projects sidebar"
								title="Expand projects sidebar"
							>
								<SidebarIcon width={17} height={17} />
							</button>
						</div>

						<div className="projects-rail-nav">
							<button
								type="button"
								className="projects-rail-btn"
								onClick={onToggleOpen}
								aria-label={`Projects (${projects.length} saved)`}
								title={
									activeProjectId
										? `Projects — Active: ${activeProjectName}${isDirty ? " (unsaved)" : ""}`
										: `Projects (${projects.length} saved)`
								}
							>
								<FolderIcon width={17} height={17} />
								{projects.length > 0 && (
									<span className="projects-rail-badge" aria-hidden="true">
										{projects.length}
									</span>
								)}
							</button>

							<button
								type="button"
								className="projects-rail-btn"
								onClick={onNewProject}
								disabled={isBusy}
								aria-label="New blank project"
								title="Start a new blank scratchpad"
							>
								<PlusIcon width={17} height={17} />
							</button>

							<button
								type="button"
								className={`projects-rail-btn ${isDirty && canSave ? "is-highlight" : ""}`}
								onClick={onSaveProject}
								disabled={!canSave}
								aria-label="Save project"
								title={saveTitle}
							>
								<SaveIcon width={17} height={17} />
								{isDirty && canSave && (
									<span
										className="projects-rail-dirty-dot"
										aria-hidden="true"
									/>
								)}
							</button>

							<button
								type="button"
								className="projects-rail-btn"
								onClick={() => fileInputRef.current?.click()}
								disabled={isBusy}
								aria-label="Import .acapella.zip backup"
								title="Import a .acapella.zip backup archive"
							>
								<UploadIcon width={17} height={17} />
							</button>
						</div>
					</nav>
				) : (
					<div className="projects-drawer-body">
						<div className="projects-drawer-header">
							<h2 id={titleId} className="projects-drawer-title">
								Projects
							</h2>
							<button
								ref={collapseBtnRef}
								type="button"
								className="projects-rail-btn compact"
								onClick={onClose}
								aria-expanded={true}
								aria-label="Collapse projects sidebar"
								title="Collapse projects sidebar"
							>
								<SidebarIcon width={16} height={16} />
							</button>
						</div>

						<div className="projects-top-actions">
							<button
								type="button"
								className="ghost-btn compact"
								onClick={onNewProject}
								disabled={isBusy}
								title="Start a blank scratchpad"
							>
								<PlusIcon width={14} height={14} />
								<span>New</span>
							</button>
							<button
								type="button"
								className="ghost-btn compact"
								onClick={() => fileInputRef.current?.click()}
								disabled={isBusy}
								title="Import a .acapella.zip backup archive"
							>
								<UploadIcon width={14} height={14} />
								<span>Import .zip</span>
							</button>
						</div>

						{errorMessage && (
							<div className="error-banner projects-error-banner" role="alert">
								<span>{errorMessage}</span>
								{onDismissError && (
									<button
										type="button"
										className="banner-close"
										onClick={onDismissError}
										aria-label="Dismiss message"
									>
										×
									</button>
								)}
							</div>
						)}

						<div className="projects-session-strip">
							<div className="projects-session-meta">
								<span className="projects-session-label">
									{activeProjectId ? activeProjectName : "Unsaved Scratchpad"}
								</span>
								<span
									className={`projects-session-badge ${isDirty ? "is-dirty" : ""}`}
								>
									{activeProjectId
										? isDirty
											? "Unsaved edits"
											: "Saved"
										: recordedCount > 0
											? "Unsaved"
											: "Empty"}
								</span>
							</div>
							<div className="projects-session-buttons">
								<button
									type="button"
									className={`ghost-btn compact ${isDirty && canSave ? "is-active" : ""}`}
									onClick={onSaveProject}
									disabled={!canSave}
									title={saveTitle}
								>
									<SaveIcon width={14} height={14} />
									<span>Save</span>
								</button>
								{activeProjectId !== null && (
									<button
										type="button"
										className="ghost-btn compact"
										onClick={onSaveAsProject}
										disabled={!canSave}
										title="Save a separate copy of this project"
									>
										<span>Save As</span>
									</button>
								)}
							</div>
						</div>

						<div className="projects-list" role="list">
							{projects.length === 0 ? (
								<div className="projects-empty">
									<p>No saved projects yet.</p>
									<small>
										Recorded takes stay in your scratchpad until you click{" "}
										<strong>Save</strong>.
									</small>
								</div>
							) : (
								projects.map((project) => {
									const isActive = project.id === activeProjectId;
									const isRenaming = renamingId === project.id;
									const isConfirmDelete = confirmDeleteId === project.id;
									const cleanRename = sanitizeProjectName(renameDraft, "");

									return (
										<div
											key={project.id}
											className={`project-card ${isActive ? "is-active" : ""}`}
											role="listitem"
										>
											{isRenaming ? (
												<form
													className="project-rename-form"
													onSubmit={(event) => {
														event.preventDefault();
														if (!cleanRename) return;
														onRenameProject(project.id, cleanRename);
														setRenamingId(null);
													}}
												>
													<input
														ref={renameInputRef}
														type="text"
														className="project-rename-input"
														value={renameDraft}
														maxLength={MAX_PROJECT_NAME_LENGTH}
														aria-label="Project name"
														onChange={(event) =>
															setRenameDraft(event.target.value)
														}
														onKeyDown={(event) => {
															if (event.key === "Escape") {
																event.stopPropagation();
																setRenamingId(null);
															}
														}}
													/>
													<div className="project-rename-actions">
														<button
															type="submit"
															className="mini-btn is-selected"
															disabled={!cleanRename || isBusy}
														>
															Save
														</button>
														<button
															type="button"
															className="mini-btn"
															onClick={() => setRenamingId(null)}
														>
															Cancel
														</button>
													</div>
												</form>
											) : (
												<button
													type="button"
													className="project-card-load"
													onClick={() => onLoadProject(project.id)}
													disabled={isBusy}
													aria-current={isActive ? "true" : undefined}
												>
													<div className="project-card-top">
														<span className="project-card-name">
															{project.name}
														</span>
														<span
															className="project-satb-dots"
															aria-label={`${project.tracks.filter(Boolean).length} of 4 SATB tracks`}
														>
															{SLOT_INDICES.map((slot) => {
																const populated = project.tracks[slot] !== null;
																return (
																	<span
																		key={slot}
																		className={`project-satb-dot ${populated ? "is-filled" : ""}`}
																		style={
																			{
																				"--dot-color": SLOT_ACCENTS[slot].color,
																			} as CSSProperties
																		}
																		title={`${SLOT_ACCENTS[slot].label}: ${populated ? "Recorded" : "Empty"}`}
																	/>
																);
															})}
														</span>
													</div>
													<div className="project-meta-row">
														<span>
															{project.settings.bpm} BPM ·{" "}
															{project.settings.timeSignature}
														</span>
														<span>
															{formatBytes(project.totalSizeBytes)} ·{" "}
															{formatSavedAt(project.updatedAt)}
														</span>
													</div>
												</button>
											)}

											<div className="project-card-actions">
												<button
													type="button"
													className="mini-btn"
													disabled={isBusy}
													title="Rename project"
													aria-label={`Rename ${project.name}`}
													onClick={() => {
														setConfirmDeleteId(null);
														setRenamingId(project.id);
														setRenameDraft(project.name);
													}}
												>
													<EditIcon width={12} height={12} />
												</button>
												<button
													type="button"
													className="mini-btn"
													disabled={isBusy}
													title="Duplicate project"
													aria-label={`Duplicate ${project.name}`}
													onClick={() => {
														setConfirmDeleteId(null);
														onDuplicateProject(project.id);
													}}
												>
													<CopyIcon width={12} height={12} />
												</button>
												<button
													type="button"
													className="mini-btn"
													disabled={isBusy}
													title="Export .acapella.zip backup"
													aria-label={`Export ${project.name} as .acapella.zip`}
													onClick={() => {
														setConfirmDeleteId(null);
														onExportProjectZip(project.id);
													}}
												>
													<DownloadIcon width={12} height={12} />
												</button>
												<button
													type="button"
													className={`mini-btn ${isConfirmDelete ? "is-danger" : ""}`}
													disabled={isBusy}
													title={
														isConfirmDelete
															? "Click again to permanently delete"
															: "Delete project"
													}
													aria-label={
														isConfirmDelete
															? `Confirm delete ${project.name}`
															: `Delete ${project.name}`
													}
													onClick={() => {
														if (!isConfirmDelete) {
															setConfirmDeleteId(project.id);
															return;
														}
														setConfirmDeleteId(null);
														onDeleteProject(project.id);
													}}
												>
													<TrashIcon width={12} height={12} />
													{isConfirmDelete && <span>Delete?</span>}
												</button>
											</div>
										</div>
									);
								})
							)}
						</div>

						<div className="projects-storage-footer">
							<div className="projects-storage-row">
								<span>
									{storageEstimate
										? `${formatBytes(storageEstimate.usageBytes)} used locally`
										: "Browser-local storage"}
								</span>
								{storageEstimate && storageEstimate.quotaBytes > 0 && (
									<span>{usagePct}%</span>
								)}
							</div>
							{storageEstimate && storageEstimate.quotaBytes > 0 && (
								<div className="projects-storage-bar" aria-hidden="true">
									<div
										className="projects-storage-fill"
										style={{ width: `${usagePct}%` }}
									/>
								</div>
							)}
							<small>
								Clearing browser site data removes local projects. Export{" "}
								<code>.acapella.zip</code> for permanent backups.
							</small>
						</div>
					</div>
				)}
			</aside>
		</>
	);
}
