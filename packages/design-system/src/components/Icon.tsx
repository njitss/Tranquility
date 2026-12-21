import type { LucideIcon, LucideProps } from "lucide-react";
import { cn } from "../utils/cn.js";

export const iconSizes = {
  xs: 14,
  sm: 16,
  md: 18,
  lg: 20,
  xl: 24,
} as const;

const iconSizeVars: Record<IconSize, string> = {
  xs: "var(--tq-layout-icon-xs)",
  sm: "var(--tq-layout-icon-sm)",
  md: "var(--tq-layout-icon-md)",
  lg: "var(--tq-layout-icon-lg)",
  xl: "var(--tq-layout-icon-xl)",
};

export type IconSize = keyof typeof iconSizes;

export interface IconProps extends Omit<LucideProps, "size"> {
  icon: LucideIcon;
  size?: IconSize | number;
}

/**
 * Lightweight Lucide icon helper applying Tranquility's default optical stroke and sizing.
 */
export function Icon({
  icon: LucideComponent,
  size = "md",
  strokeWidth = 1.75,
  className,
  style,
  "aria-label": ariaLabel,
  "aria-hidden": ariaHidden,
  ...props
}: IconProps) {
  const resolvedSize = typeof size === "number" ? size : iconSizes[size];
  const tokenStyle =
    typeof size === "number"
      ? { width: size, height: size, ...style }
      : { width: iconSizeVars[size], height: iconSizeVars[size], ...style };
  return (
    <LucideComponent
      size={resolvedSize}
      style={tokenStyle}
      strokeWidth={strokeWidth}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden ?? (ariaLabel ? undefined : true)}
      className={cn("shrink-0", className)}
      {...props}
    />
  );
}

export {
  Accessibility,
  AlertCircle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  AppWindow,
  ArrowLeft,
  ArrowRight,
  AudioLines,
  Book,
  BookOpen,
  BookOpenText,
  Bookmark,
  Brush,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  Clock,
  CloudCheck,
  CloudSync,
  Columns2,
  Contrast,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileAudio,
  FilePen,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Globe,
  Headphones,
  Highlighter,
  History,
  Info,
  Languages,
  Library,
  Link2Off,
  List,
  LoaderCircle,
  Maximize2,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  Moon,
  MoreHorizontal,
  Network,
  Palette,
  Pause,
  PenLine,
  PilcrowLeft,
  PilcrowRight,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  StickyNote,
  Sun,
  SunDim,
  SunMedium,
  Tag,
  Trash2,
  Type,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";
