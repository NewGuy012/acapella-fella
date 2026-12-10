import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import type { StorageEstimate } from "../lib/storage.ts";
import { formatBytes, sanitizeProjectName } from "../lib/timeline.ts";
import {
	MAX_PROJECT_NAME_LENGTH,
	type ProjectRecord,
	SLOT_ACCENTS,
	SLOT_INDICES,
} from "../lib/types.ts";
import {
	ArrowUpDownIcon,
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
	if (diffSec < 60) return "now";
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m`;
	const diffHr = Math.floor(diffMin / 60);
	if (diffHr < 24) return `${diffHr}h`;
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
	const savedTitleId = useId();
	const collapseBtnRef = useRef<HTMLButtonElement>(null);
	const expandBtnRef = useRef<HTMLButtonElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const renameInputRef = useRef<HTMLInputElement>(null);
	const wasOpenRef = useRef(false);
	const onCloseRef = useRef(onClose);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");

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
			expandBtnRef.current?.focus();
		}
	}, [open]);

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
	const cleanRename = renamingId ? sanitizeProjectName(renameDraft, "") : "";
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
				: "Save current recording locally";
	const titleColorById = open
		? new Map(
				projects
					.map((project, index) => ({ project, index }))
					.sort(
						(a, b) =>
							a.project.createdAt - b.project.createdAt || b.index - a.index,
					)
					.map(({ project }, order) => [
						project.id,
						SLOT_ACCENTS[order % SLOT_ACCENTS.length].color,
					]),
			)
		: null;
	const displayedProjects =
		sortOrder === "oldest" ? [...projects].reverse() : projects;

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
				aria-label={open ? undefined : "Recordings navigation"}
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
					<nav
						className="projects-rail"
						aria-label="Recordings sidebar controls"
					>
						<div className="projects-rail-top">
							<button
								ref={expandBtnRef}
								type="button"
								className="projects-rail-btn"
								onClick={onToggleOpen}
								aria-expanded={false}
								aria-label="Expand recordings sidebar"
								title="Expand recordings sidebar"
							>
								<SidebarIcon width={17} height={17} />
							</button>
						</div>

						<div className="projects-rail-nav">
							<button
								type="button"
								className="projects-rail-btn"
								onClick={onToggleOpen}
								aria-label={`Recordings (${projects.length} saved)`}
								title={
									activeProjectId
										? `Recordings — Active: ${activeProjectName}${isDirty ? " (unsaved)" : ""}`
										: `Recordings (${projects.length} saved)`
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
								aria-label="New blank recording"
								title="Start a new blank recording"
							>
								<PlusIcon width={17} height={17} />
							</button>

							<button
								type="button"
								className={`projects-rail-btn ${isDirty && canSave ? "is-highlight" : ""}`}
								onClick={onSaveProject}
								disabled={!canSave}
								aria-label="Save recording"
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
								Recordings
							</h2>
							<button
								ref={collapseBtnRef}
								type="button"
								className="projects-rail-btn compact"
								onClick={onClose}
								aria-expanded={true}
								aria-label="Collapse recordings sidebar"
								title="Collapse recordings sidebar"
							>
								<SidebarIcon width={16} height={16} />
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

						<nav className="projects-nav-list" aria-label="Recording actions">
							<button
								type="button"
								className="projects-nav-row"
								onClick={onNewProject}
								disabled={isBusy}
								title="Start a new blank recording"
							>
								<PlusIcon width={15} height={15} />
								<span>New</span>
							</button>

							<button
								type="button"
								className={
									isDirty && canSave
										? "projects-nav-row is-highlight"
										: "projects-nav-row"
								}
								onClick={onSaveProject}
								disabled={!canSave}
								title={saveTitle}
							>
								<SaveIcon width={15} height={15} />
								<span>Save</span>
								{isDirty && canSave && (
									<span className="projects-nav-dot" aria-hidden="true" />
								)}
							</button>

							{activeProjectId !== null && (
								<button
									type="button"
									className="projects-nav-row"
									onClick={onSaveAsProject}
									disabled={!canSave}
									title="Save a separate copy of this recording"
								>
									<CopyIcon width={15} height={15} />
									<span>Save As</span>
								</button>
							)}

							<button
								type="button"
								className="projects-nav-row"
								onClick={() => fileInputRef.current?.click()}
								disabled={isBusy}
								title="Import a .acapella.zip backup archive"
							>
								<UploadIcon width={15} height={15} />
								<span>Import .zip</span>
							</button>
						</nav>

						<div className="projects-section-header">
							<h3 id={savedTitleId} className="projects-section-title">
								Saved Recordings
							</h3>
							<div className="projects-section-controls">
								<button
									type="button"
									className={`projects-sort-btn ${sortOrder === "oldest" ? "is-active" : ""}`}
									aria-pressed={sortOrder === "oldest"}
									aria-label={
										sortOrder === "newest"
											? "Sort recordings oldest to newest"
											: "Sort recordings newest to oldest"
									}
									title={
										sortOrder === "newest"
											? "Newest to oldest (click to reverse)"
											: "Oldest to newest (click to reverse)"
									}
									onClick={() =>
										setSortOrder((prev) =>
											prev === "newest" ? "oldest" : "newest",
										)
									}
								>
									<ArrowUpDownIcon width={12} height={12} />
								</button>
								<span className="projects-section-badge">
									{projects.length}
								</span>
							</div>
						</div>

						<div
							className="projects-list"
							role="list"
							aria-labelledby={savedTitleId}
						>
							{displayedProjects.map((project) => {
								const isActive = project.id === activeProjectId;
								const isRenaming = renamingId === project.id;
								const isConfirmDelete = confirmDeleteId === project.id;
								const titleColor =
									titleColorById?.get(project.id) ?? SLOT_ACCENTS[0].color;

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
													aria-label="Recording name"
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
													<span
														className="project-card-name"
														style={{ color: titleColor }}
													>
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
												title="Rename recording"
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
												title="Duplicate recording"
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
														: "Delete recording"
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
							})}
						</div>

						<div
							className="projects-storage-footer"
							title={
								storageEstimate && storageEstimate.quotaBytes > 0
									? `${formatBytes(storageEstimate.usageBytes)} of ${formatBytes(storageEstimate.quotaBytes)} used locally`
									: "Stored locally in this browser"
							}
						>
							<div className="projects-storage-row">
								<span>
									{storageEstimate
										? `Local: ${formatBytes(storageEstimate.usageBytes)}`
										: "Local storage"}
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
						</div>
					</div>
				)}
			</aside>
		</>
	);
}
