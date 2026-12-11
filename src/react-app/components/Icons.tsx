import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function Svg({ children, ...props }: IconProps) {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			{...props}
		>
			{children}
		</svg>
	);
}

export function PlayIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none" />
		</Svg>
	);
}

export function PauseIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<rect
				x="6"
				y="4"
				width="4"
				height="16"
				rx="1"
				fill="currentColor"
				stroke="none"
			/>
			<rect
				x="14"
				y="4"
				width="4"
				height="16"
				rx="1"
				fill="currentColor"
				stroke="none"
			/>
		</Svg>
	);
}

export function StopIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<rect
				x="5"
				y="5"
				width="14"
				height="14"
				rx="2.5"
				fill="currentColor"
				stroke="none"
			/>
		</Svg>
	);
}

export function RecordIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<circle cx="12" cy="12" r="7" fill="currentColor" stroke="none" />
		</Svg>
	);
}

export function RestartIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<polygon points="19 20 9 12 19 4 19 20" />
			<line x1="5" y1="19" x2="5" y2="5" />
		</Svg>
	);
}

export function LoopIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<polyline points="17 2 21 6 17 10" />
			<path d="M3 11v-1a4 4 0 0 1 4-4h14" />
			<polyline points="7 22 3 18 7 14" />
			<path d="M21 13v1a4 4 0 0 1-4 4H3" />
		</Svg>
	);
}

export function VolumeIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
			<path d="M15.5 8.5a5 5 0 0 1 0 7" />
			<path d="M18.5 5.5a9 9 0 0 1 0 13" />
		</Svg>
	);
}

export function MutedIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
			<line x1="22" y1="9" x2="16" y2="15" />
			<line x1="16" y1="9" x2="22" y2="15" />
		</Svg>
	);
}

export function ScissorsIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<circle cx="6" cy="6" r="3" />
			<circle cx="6" cy="18" r="3" />
			<line x1="20" y1="4" x2="8.12" y2="15.88" />
			<line x1="14.47" y1="14.48" x2="20" y2="20" />
			<line x1="8.12" y1="8.12" x2="12" y2="12" />
		</Svg>
	);
}

export function SettingsIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<circle cx="12" cy="12" r="3" />
			<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
		</Svg>
	);
}

export function DownloadIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
			<polyline points="7 10 12 15 17 10" />
			<line x1="12" y1="15" x2="12" y2="3" />
		</Svg>
	);
}

export function TrashIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<polyline points="3 6 5 6 21 6" />
			<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
		</Svg>
	);
}

export function RefreshIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<polyline points="23 4 23 10 17 10" />
			<path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
		</Svg>
	);
}

export function MetronomeIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="M12 2L6 20h12L12 2z" />
			<line x1="12" y1="14" x2="18" y2="6" />
		</Svg>
	);
}

export function SparklesIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
			<path
				d="M5 19l.9 2.1L8 22l-2.1.9L5 25l-.9-2.1L2 22l2.1-.9L5 19z"
				transform="translate(0 -3)"
			/>
		</Svg>
	);
}

export function InfoIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<circle cx="12" cy="12" r="10" />
			<line x1="12" y1="16" x2="12" y2="12" />
			<line x1="12" y1="8" x2="12.01" y2="8" />
		</Svg>
	);
}

export function ChevronDownIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<polyline points="6 9 12 15 18 9" />
		</Svg>
	);
}

export function VideoIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<rect x="2" y="5" width="14" height="14" rx="2" />
			<polygon points="16 10 22 7 22 17 16 14 16 10" />
		</Svg>
	);
}

export function MusicIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="M9 18V5l12-2v13" />
			<circle cx="6" cy="18" r="3" />
			<circle cx="18" cy="16" r="3" />
		</Svg>
	);
}

export function FolderIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
		</Svg>
	);
}

export function SaveIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
			<polyline points="17 21 17 13 7 13 7 21" />
			<polyline points="7 3 7 8 15 8" />
		</Svg>
	);
}

export function PlusIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<line x1="12" y1="5" x2="12" y2="19" />
			<line x1="5" y1="12" x2="19" y2="12" />
		</Svg>
	);
}

export function UploadIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
			<polyline points="17 8 12 3 7 8" />
			<line x1="12" y1="3" x2="12" y2="15" />
		</Svg>
	);
}

export function CopyIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
			<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
		</Svg>
	);
}

export function EditIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
			<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
		</Svg>
	);
}

export function SidebarIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<rect x="3" y="3" width="18" height="18" rx="2" />
			<line x1="9" y1="3" x2="9" y2="21" />
		</Svg>
	);
}

export function ArrowUpDownIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<path d="m21 16-4 4-4-4" />
			<path d="M17 20V4" />
			<path d="m3 8 4-4 4 4" />
			<path d="M7 4v16" />
		</Svg>
	);
}

export function SlidersIcon(props: IconProps) {
	return (
		<Svg {...props}>
			<line x1="4" y1="21" x2="4" y2="14" />
			<line x1="4" y1="10" x2="4" y2="3" />
			<line x1="12" y1="21" x2="12" y2="12" />
			<line x1="12" y1="8" x2="12" y2="3" />
			<line x1="20" y1="21" x2="20" y2="16" />
			<line x1="20" y1="12" x2="20" y2="3" />
			<line x1="1" y1="14" x2="7" y2="14" />
			<line x1="9" y1="8" x2="15" y2="8" />
			<line x1="17" y1="16" x2="23" y2="16" />
		</Svg>
	);
}
