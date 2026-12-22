import type { LucideIcon, LucideProps } from "lucide-react";
import { tokens } from "../generated/tokens.js";
import { resolveTokenLength } from "../theme/resolve-length.js";
import { cn } from "../utils/cn.js";

const iconSizeVars = {
  xs: "var(--tq-layout-icon-xs)",
  sm: "var(--tq-layout-icon-sm)",
  md: "var(--tq-layout-icon-md)",
  lg: "var(--tq-layout-icon-lg)",
  xl: "var(--tq-layout-icon-xl)",
} as const;

export type IconSize = keyof typeof iconSizeVars;

export const iconSizes: Record<IconSize, number> = {
  xs: resolveTokenLength(tokens.layout.icon.xs),
  sm: resolveTokenLength(tokens.layout.icon.sm),
  md: resolveTokenLength(tokens.layout.icon.md),
  lg: resolveTokenLength(tokens.layout.icon.lg),
  xl: resolveTokenLength(tokens.layout.icon.xl),
};

export interface IconProps extends Omit<LucideProps, "size"> {
  icon: LucideIcon;
  size?: IconSize;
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
  const tokenStyle = { width: iconSizeVars[size], height: iconSizeVars[size], ...style };
  return (
    <LucideComponent
      size={iconSizes[size]}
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
  CirclePlus,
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
  House,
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
  Monitor,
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
  Share2,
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
