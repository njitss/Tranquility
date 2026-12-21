import {
  Button,
  CatalogIcon,
  Input,
  Modal,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  cn,
  resolveTokenLength,
  searchLucideCatalogIconNames,
  tokens,
} from "@tranquility/design-system";
import {
  CollectionEmojiIconSchema,
  type CollectionIcon,
  normalizeHexColor,
} from "@tranquility/shared";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type UIEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import unicodeEmojiData from "unicode-emoji-json/data-by-emoji.json";
import { CollectionIcon as CollectionIconRenderer } from "./CollectionIcon.js";

const VIRTUAL_GRID_OVERSCAN_ROWS = 2;
const ICON_PICKER_LAYOUT = tokens.layout["icon-picker"];
const LUCIDE_COLUMNS = ICON_PICKER_LAYOUT["grid-columns"];
const EMOJI_COLUMNS = ICON_PICKER_LAYOUT["emoji-columns"];
const PICKER_GRID_GAP_PX = resolveTokenLength(ICON_PICKER_LAYOUT["grid-gap"]);
const LUCIDE_ROW_HEIGHT_PX = resolveTokenLength(ICON_PICKER_LAYOUT["lucide-row-height"]);
const LUCIDE_ROW_STRIDE_PX = LUCIDE_ROW_HEIGHT_PX + PICKER_GRID_GAP_PX;
const LUCIDE_VIEWPORT_HEIGHT_PX = resolveTokenLength(ICON_PICKER_LAYOUT["lucide-viewport-height"]);
const EMOJI_ROW_HEIGHT_PX = resolveTokenLength(ICON_PICKER_LAYOUT["emoji-row-height"]);
const EMOJI_ROW_STRIDE_PX = EMOJI_ROW_HEIGHT_PX + PICKER_GRID_GAP_PX;
const EMOJI_VIEWPORT_HEIGHT_PX = resolveTokenLength(ICON_PICKER_LAYOUT["emoji-viewport-height"]);
type PickerTab = "lucide" | "emoji";

export const COLLECTION_ICON_HEX_ERROR = "Enter a 6-digit hex color like #3A7D44.";
export const COLLECTION_ICON_EMOJI_ERROR = "Enter a single emoji.";
export const EMOJI_CATEGORIES = [
  { id: "all", label: "All", group: null },
  { id: "smileys", label: "Smileys", group: "Smileys & Emotion" },
  { id: "people", label: "People", group: "People & Body" },
  { id: "nature", label: "Nature", group: "Animals & Nature" },
  { id: "food", label: "Food", group: "Food & Drink" },
  { id: "travel", label: "Travel", group: "Travel & Places" },
  { id: "activities", label: "Activities", group: "Activities" },
  { id: "objects", label: "Objects", group: "Objects" },
  { id: "symbols", label: "Symbols", group: "Symbols" },
  { id: "flags", label: "Flags", group: "Flags" },
] as const;
export type EmojiCategoryId = (typeof EMOJI_CATEGORIES)[number]["id"];
const COLLECTION_EMOJI_KEYWORDS: Readonly<Record<string, string>> = {
  "📚": "library reading study",
  "📖": "reading pages",
  "📝": "writing pencil memo",
  "🔖": "save tag reading",
  "📰": "news article journal",
  "📓": "journal diary writing",
  "💡": "light bulb",
  "🧠": "mind thinking",
  "✨": "magic shine",
  "🔬": "science research",
  "🧩": "problem solve piece",
  "🗝️": "secret clue",
  "🌿": "plant leaf nature",
  "🌙": "night",
  "☀️": "day light",
  "🌊": "ocean water sea",
  "🔥": "flame hot",
  "🌱": "grow plant",
  "✈️": "travel flight plane",
  "🧭": "navigation direction",
  "🗺️": "travel atlas",
  "🏔️": "travel hike",
  "🚲": "bike ride",
  "🏝️": "beach vacation",
  "🎨": "palette paint design",
  "🎵": "note song audio",
  "📷": "photo picture",
  "🎮": "controller play",
  "🎬": "movie film",
  "🎭": "theatre drama masks",
  "🍎": "fruit food",
  "☕": "coffee drink cafe",
  "🍳": "egg breakfast food",
  "🍵": "drink cup",
  "🍰": "dessert sweet",
  "🍜": "noodles soup food",
  "🏠": "house",
  "🪴": "plant decor",
  "🛏️": "sleep rest",
  "🧹": "clean chores",
  "🔑": "lock home",
  "🕯️": "light cozy",
  "⭐": "favorite rating",
  "🌟": "sparkle favorite",
  "❤️": "love favorite",
  "🎯": "goal dart",
  "🛠️": "build repair hammer wrench",
  "🏆": "win award",
};

const FEATURED_COLLECTION_EMOJIS = Object.keys(COLLECTION_EMOJI_KEYWORDS);

interface EmojiCatalogEntry {
  emoji: string;
  name: string;
  slug: string;
  group: string;
  keywords: string;
}

const EMOJI_CATALOG: readonly EmojiCatalogEntry[] = (() => {
  const remaining = new Map(
    Object.entries(unicodeEmojiData).map(([emoji, entry]) => [
      emoji,
      {
        emoji,
        name: entry.name,
        slug: entry.slug,
        group: entry.group,
        keywords: COLLECTION_EMOJI_KEYWORDS[emoji] ?? "",
      },
    ]),
  );
  const ordered: EmojiCatalogEntry[] = [];
  for (const emoji of FEATURED_COLLECTION_EMOJIS) {
    const entry = remaining.get(emoji);
    if (entry) {
      ordered.push(entry);
      remaining.delete(emoji);
    }
  }
  ordered.push(...remaining.values());
  return ordered;
})();

function clampGridScrollTop(value: number, maxScrollTop: number): number {
  return Math.max(0, Math.min(value, maxScrollTop));
}

function readGridScrollTopForKey(
  key: string,
  currentScrollTop: number,
  maxScrollTop: number,
  rowStridePx: number,
  viewportHeightPx: number,
): number | null {
  const pageStep = viewportHeightPx - rowStridePx;
  let nextScrollTop: number;
  switch (key) {
    case "ArrowDown":
      nextScrollTop = currentScrollTop + rowStridePx;
      break;
    case "ArrowUp":
      nextScrollTop = currentScrollTop - rowStridePx;
      break;
    case "PageDown":
      nextScrollTop = currentScrollTop + pageStep;
      break;
    case "PageUp":
      nextScrollTop = currentScrollTop - pageStep;
      break;
    case "Home":
      nextScrollTop = 0;
      break;
    case "End":
      nextScrollTop = maxScrollTop;
      break;
    default:
      return null;
  }
  return clampGridScrollTop(nextScrollTop, maxScrollTop);
}

function initialHexDraft(icon: CollectionIcon | null, primaryColor: string): string {
  const color = icon?.kind === "lucide" ? icon.color : null;
  return (color ?? primaryColor).toUpperCase();
}

export interface CollectionIconPickerModalProps {
  collectionName: string;
  icon: CollectionIcon | null;
  primaryColor: string;
  onApply: (icon: CollectionIcon | null) => Promise<void> | void;
  onClose: () => void;
}

/**
 * Icon picker dialog for a Collection with Lucide and Emoji tabs.
 */
export function CollectionIconPickerModal({
  collectionName,
  icon,
  primaryColor,
  onApply,
  onClose,
}: CollectionIconPickerModalProps) {
  const [activeTab, setActiveTab] = useState<PickerTab>(
    icon?.kind === "emoji" ? "emoji" : "lucide",
  );
  const [draft, setDraft] = useState<CollectionIcon | null>(icon);
  const [lucideName, setLucideName] = useState<string | null>(
    icon?.kind === "lucide" ? icon.name : null,
  );
  const [lucideColor, setLucideColor] = useState<string | null>(
    icon?.kind === "lucide" ? icon.color : null,
  );
  const [emojiDraft, setEmojiDraft] = useState<string | null>(
    icon?.kind === "emoji" ? icon.emoji : null,
  );
  const [emojiInput, setEmojiInput] = useState(icon?.kind === "emoji" ? icon.emoji : "");
  const [hexDraft, setHexDraft] = useState(() => initialHexDraft(icon, primaryColor));
  const [hexError, setHexError] = useState<string | null>(null);
  const [emojiError, setEmojiError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [lucideScrollTop, setLucideScrollTop] = useState(0);
  const [emojiSearchQuery, setEmojiSearchQuery] = useState("");
  const [emojiCategory, setEmojiCategory] = useState<EmojiCategoryId>("all");
  const [emojiScrollTop, setEmojiScrollTop] = useState(0);
  const [applying, setApplying] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lucideGridRef = useRef<HTMLFieldSetElement | null>(null);
  const emojiGridRef = useRef<HTMLFieldSetElement | null>(null);

  const matchingNames = useMemo(() => searchLucideCatalogIconNames(searchQuery), [searchQuery]);
  const totalLucideRows = Math.ceil(matchingNames.length / LUCIDE_COLUMNS);
  const totalLucideHeight = Math.max(
    0,
    totalLucideRows * LUCIDE_ROW_STRIDE_PX - PICKER_GRID_GAP_PX,
  );
  const maxLucideScrollTop = Math.max(0, totalLucideHeight - LUCIDE_VIEWPORT_HEIGHT_PX);
  const firstVisibleRow = Math.floor(lucideScrollTop / LUCIDE_ROW_STRIDE_PX);
  const startRow = Math.max(0, firstVisibleRow - VIRTUAL_GRID_OVERSCAN_ROWS);
  const visibleRowCount = Math.ceil(LUCIDE_VIEWPORT_HEIGHT_PX / LUCIDE_ROW_STRIDE_PX);
  const endRow = Math.min(
    totalLucideRows,
    firstVisibleRow + visibleRowCount + VIRTUAL_GRID_OVERSCAN_ROWS,
  );
  const visibleNames = matchingNames.slice(startRow * LUCIDE_COLUMNS, endRow * LUCIDE_COLUMNS);
  const matchingEmojis = useMemo(() => {
    const normalizedQuery = emojiSearchQuery.trim().toLowerCase();
    const selectedCategory = EMOJI_CATEGORIES.find((category) => category.id === emojiCategory);
    return EMOJI_CATALOG.filter((option) => {
      if (selectedCategory?.group && option.group !== selectedCategory.group) {
        return false;
      }
      if (normalizedQuery.length === 0) {
        return true;
      }
      return `${option.emoji} ${option.name} ${option.slug} ${option.group} ${option.keywords}`
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [emojiCategory, emojiSearchQuery]);
  const totalEmojiRows = Math.ceil(matchingEmojis.length / EMOJI_COLUMNS);
  const totalEmojiHeight = Math.max(0, totalEmojiRows * EMOJI_ROW_STRIDE_PX - PICKER_GRID_GAP_PX);
  const maxEmojiScrollTop = Math.max(0, totalEmojiHeight - EMOJI_VIEWPORT_HEIGHT_PX);
  const firstVisibleEmojiRow = Math.floor(emojiScrollTop / EMOJI_ROW_STRIDE_PX);
  const emojiStartRow = Math.max(0, firstVisibleEmojiRow - VIRTUAL_GRID_OVERSCAN_ROWS);
  const visibleEmojiRowCount = Math.ceil(EMOJI_VIEWPORT_HEIGHT_PX / EMOJI_ROW_STRIDE_PX);
  const emojiEndRow = Math.min(
    totalEmojiRows,
    firstVisibleEmojiRow + visibleEmojiRowCount + VIRTUAL_GRID_OVERSCAN_ROWS,
  );
  const visibleEmojis = matchingEmojis.slice(
    emojiStartRow * EMOJI_COLUMNS,
    emojiEndRow * EMOJI_COLUMNS,
  );
  const resolvedSwatchColor = (lucideColor ?? primaryColor).toLowerCase();
  const applyDisabled =
    applying ||
    (activeTab === "lucide" ? hexError !== null : emojiError !== null && emojiDraft === null);

  const setDraftLucideColor = (nextColor: string | null) => {
    setLucideColor(nextColor);
    setDraft((previous) =>
      previous?.kind === "lucide" ? { ...previous, color: nextColor } : previous,
    );
  };

  const handleTabChange = (nextTab: PickerTab) => {
    if (nextTab === activeTab) {
      return;
    }
    setActiveTab(nextTab);
    if (nextTab === "lucide") {
      setLucideScrollTop(0);
      if (lucideName !== null) {
        setDraft({ kind: "lucide", name: lucideName, color: lucideColor });
      }
    } else {
      setEmojiScrollTop(0);
      if (emojiDraft !== null) {
        setDraft({ kind: "emoji", emoji: emojiDraft });
      }
    }
  };

  const handleColorHexChange = (rawValue: string) => {
    setHexDraft(rawValue);
    if (rawValue.trim() === "") {
      setHexError(null);
      setDraftLucideColor(null);
      return;
    }
    const normalized = normalizeHexColor(rawValue);
    if (!normalized) {
      setHexError(COLLECTION_ICON_HEX_ERROR);
      return;
    }
    setHexError(null);
    setDraftLucideColor(normalized);
  };

  const handleColorPickerChange = (value: string) => {
    const normalized = normalizeHexColor(value);
    if (!normalized) {
      return;
    }
    setHexDraft(normalized.toUpperCase());
    setHexError(null);
    setDraftLucideColor(normalized);
  };

  const handleColorHexBlur = () => {
    if (hexDraft.trim() === "") {
      setHexDraft((lucideColor ?? primaryColor).toUpperCase());
      setHexError(null);
    }
  };

  const handleEmojiSelect = (emoji: string) => {
    setEmojiInput(emoji);
    setEmojiDraft(emoji);
    setEmojiError(null);
    setDraft({ kind: "emoji", emoji });
  };

  const handleEmojiInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const rawValue = event.target.value;
    if (rawValue.trim() === "") {
      setEmojiInput("");
      setEmojiError(null);
      return;
    }
    const parsed = CollectionEmojiIconSchema.safeParse({ kind: "emoji", emoji: rawValue });
    if (!parsed.success) {
      setEmojiError(COLLECTION_ICON_EMOJI_ERROR);
      return;
    }
    setEmojiInput(parsed.data.emoji);
    setEmojiError(null);
    setEmojiDraft(parsed.data.emoji);
    setDraft({ kind: "emoji", emoji: parsed.data.emoji });
  };

  const handleLucideSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(event.target.value);
    setLucideScrollTop(0);
    if (lucideGridRef.current) {
      lucideGridRef.current.scrollTop = 0;
    }
  };

  const handleLucideScroll = (event: UIEvent<HTMLFieldSetElement>) => {
    setLucideScrollTop(clampGridScrollTop(event.currentTarget.scrollTop, maxLucideScrollTop));
  };

  const handleLucideGridKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    const nextScrollTop = readGridScrollTopForKey(
      event.key,
      lucideScrollTop,
      maxLucideScrollTop,
      LUCIDE_ROW_STRIDE_PX,
      LUCIDE_VIEWPORT_HEIGHT_PX,
    );
    if (nextScrollTop === null) {
      return;
    }
    event.preventDefault();
    event.currentTarget.scrollTop = nextScrollTop;
    setLucideScrollTop(nextScrollTop);
  };

  const resetEmojiScroll = () => {
    setEmojiScrollTop(0);
    if (emojiGridRef.current) {
      emojiGridRef.current.scrollTop = 0;
    }
  };

  const handleEmojiScroll = (event: UIEvent<HTMLFieldSetElement>) => {
    setEmojiScrollTop(clampGridScrollTop(event.currentTarget.scrollTop, maxEmojiScrollTop));
  };

  const handleEmojiGridKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    const nextScrollTop = readGridScrollTopForKey(
      event.key,
      emojiScrollTop,
      maxEmojiScrollTop,
      EMOJI_ROW_STRIDE_PX,
      EMOJI_VIEWPORT_HEIGHT_PX,
    );
    if (nextScrollTop === null) {
      return;
    }
    event.preventDefault();
    event.currentTarget.scrollTop = nextScrollTop;
    setEmojiScrollTop(nextScrollTop);
  };

  const handleRemoveIcon = () => {
    setDraft(null);
    setLucideName(null);
    setLucideColor(null);
    setEmojiDraft(null);
    setEmojiInput("");
    setHexDraft(primaryColor.toUpperCase());
    setHexError(null);
    setEmojiError(null);
  };

  const handleApply = async () => {
    if (applyDisabled) {
      return;
    }
    setApplying(true);
    try {
      await onApply(draft);
      onClose();
    } catch {
      // Caller surfaces non-blocking feedback; keep the dialog open for retry.
    } finally {
      setApplying(false);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !applying) {
          onClose();
        }
      }}
      closeOnEscape={!applying}
      closeOnBackdropClick={!applying}
      initialFocusRef={searchInputRef}
      aria-label={`Change Collection icon ${collectionName}`}
      className="max-w-lg"
    >
      <div className="flex flex-col gap-gutter-xs">
        <Text as="h2" variant="title-md">
          Change Collection Icon
        </Text>
        <Text variant="ui-md" tone="muted">
          Choose an icon for {collectionName}.
        </Text>
      </div>

      <div className="flex items-center gap-gutter-sm rounded-default border border-outline-variant/70 bg-surface-container-low p-gutter-sm">
        <span
          role="img"
          aria-label="Collection icon preview"
          className="h-10 w-10 rounded-default bg-surface-container flex items-center justify-center text-on-surface shrink-0"
        >
          <CollectionIconRenderer icon={draft} size="md" />
        </span>
        <div className="min-w-0 flex-1">
          <Text as="p" variant="label-md" tone="muted">
            Preview
          </Text>
          <Text as="p" variant="ui-md" className="truncate">
            {draft === null
              ? "Default Collection icon"
              : draft.kind === "lucide"
                ? draft.name
                : draft.emoji}
          </Text>
        </div>
        <Button
          type="button"
          variant="tertiary"
          size="sm"
          onClick={handleRemoveIcon}
          disabled={applying}
        >
          Remove icon
        </Button>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(nextValue) => handleTabChange(nextValue === "emoji" ? "emoji" : "lucide")}
        className="gap-gutter-sm"
      >
        <TabList aria-label="Icon type">
          <Tab value="lucide">Lucide</Tab>
          <Tab value="emoji">Emoji</Tab>
        </TabList>
        <TabPanel value="lucide" className="flex flex-col gap-gutter-sm">
          <div className="flex items-center justify-between gap-gutter-sm">
            <Text as="span" variant="label-md" tone="muted">
              Icon color
            </Text>
            <div className="flex items-center gap-2 shrink-0">
              <Input
                type="text"
                value={hexDraft}
                aria-label="Lucide icon hex color"
                aria-invalid={hexError ? true : undefined}
                onChange={(event) => handleColorHexChange(event.target.value)}
                onBlur={handleColorHexBlur}
                disabled={applying}
                className="w-20 bg-transparent border-0 p-0 text-right font-mono text-mono-sm uppercase text-on-surface-variant focus:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed"
              />
              <label
                htmlFor="collection-icon-color-picker"
                className="relative w-5 h-5 rounded-full border border-outline-variant/80 shadow-control cursor-pointer overflow-hidden shrink-0 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
                style={{ backgroundColor: resolvedSwatchColor }}
              >
                <Input
                  id="collection-icon-color-picker"
                  type="color"
                  value={resolvedSwatchColor}
                  aria-label="Lucide icon color picker"
                  onChange={(event) => handleColorPickerChange(event.target.value)}
                  disabled={applying}
                  className="opacity-0 absolute inset-0 w-full h-full cursor-pointer disabled:cursor-not-allowed"
                />
              </label>
            </div>
          </div>
          {hexError ? (
            <p role="alert" className="m-0 font-ui text-label-md text-error">
              {hexError}
            </p>
          ) : null}
          <Input
            ref={searchInputRef}
            aria-label="Search Lucide icons"
            placeholder="Search icons…"
            value={searchQuery}
            onChange={handleLucideSearchChange}
            disabled={applying}
          />
          <fieldset
            ref={lucideGridRef}
            aria-label="Lucide icons"
            tabIndex={applying ? undefined : 0}
            onScroll={handleLucideScroll}
            onKeyDown={handleLucideGridKeyDown}
            className="m-0 h-(--tq-layout-icon-picker-lucide-viewport-height) min-w-0 overflow-y-auto border-0 p-0 pr-gutter-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <div
              style={{
                height:
                  totalLucideRows === 0
                    ? 0
                    : `calc((var(--tq-layout-icon-picker-lucide-row-height) + var(--tq-layout-icon-picker-grid-gap)) * ${totalLucideRows} - var(--tq-layout-icon-picker-grid-gap))`,
                position: "relative",
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: `repeat(${LUCIDE_COLUMNS}, minmax(0, 1fr))`,
                  gap: "var(--tq-layout-icon-picker-grid-gap)",
                  position: "absolute",
                  top: `calc((var(--tq-layout-icon-picker-lucide-row-height) + var(--tq-layout-icon-picker-grid-gap)) * ${startRow})`,
                  left: 0,
                  right: 0,
                }}
              >
                {visibleNames.map((name) => {
                  const selected = draft?.kind === "lucide" && draft.name === name;
                  return (
                    <Button
                      size="unstyled"
                      variant="utility"
                      key={name}
                      type="button"
                      aria-label={`Select Lucide icon ${name}`}
                      aria-pressed={selected}
                      title={name}
                      onClick={() => {
                        setLucideName(name);
                        setDraft({ kind: "lucide", name, color: lucideColor });
                      }}
                      disabled={applying}
                      className={cn(
                        "h-(--tq-layout-icon-picker-lucide-row-height) w-full rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed",
                        selected && "bg-primary/10 text-primary ring-1 ring-primary/40",
                      )}
                    >
                      <CatalogIcon
                        name={name}
                        size="sm"
                        fallback={() => <span aria-hidden="true" className="h-4 w-4" />}
                      />
                    </Button>
                  );
                })}
              </div>
            </div>
          </fieldset>
          {matchingNames.length === 0 ? (
            <Text variant="ui-md" tone="muted">
              No icons match “{searchQuery.trim()}”.
            </Text>
          ) : (
            <Text variant="label-md" tone="muted">
              {matchingNames.length} {matchingNames.length === 1 ? "icon" : "icons"} · Scroll to
              browse
            </Text>
          )}
        </TabPanel>
        <TabPanel value="emoji" className="flex flex-col gap-gutter-sm">
          <Input
            aria-label="Search emoji"
            placeholder="Search emoji…"
            value={emojiSearchQuery}
            onChange={(event) => {
              setEmojiSearchQuery(event.target.value);
              resetEmojiScroll();
            }}
            disabled={applying}
          />
          <fieldset
            aria-label="Emoji categories"
            className="m-0 flex min-w-0 flex-wrap gap-gutter-xs border-0 p-0"
          >
            {EMOJI_CATEGORIES.map((category) => (
              <Button
                key={category.id}
                type="button"
                variant={emojiCategory === category.id ? "primary" : "tertiary"}
                size="sm"
                aria-pressed={emojiCategory === category.id}
                onClick={() => {
                  setEmojiCategory(category.id);
                  resetEmojiScroll();
                }}
                disabled={applying}
              >
                {category.label}
              </Button>
            ))}
          </fieldset>
          <fieldset
            ref={emojiGridRef}
            aria-label="Emoji icons"
            tabIndex={applying ? undefined : 0}
            onScroll={handleEmojiScroll}
            onKeyDown={handleEmojiGridKeyDown}
            className="m-0 h-(--tq-layout-icon-picker-emoji-viewport-height) min-w-0 overflow-y-auto border-0 p-0 pr-gutter-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <div
              style={{
                height:
                  totalEmojiRows === 0
                    ? 0
                    : `calc((var(--tq-layout-icon-picker-emoji-row-height) + var(--tq-layout-icon-picker-grid-gap)) * ${totalEmojiRows} - var(--tq-layout-icon-picker-grid-gap))`,
                position: "relative",
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: `repeat(${EMOJI_COLUMNS}, minmax(0, 1fr))`,
                  gap: "var(--tq-layout-icon-picker-grid-gap)",
                  position: "absolute",
                  top: `calc((var(--tq-layout-icon-picker-emoji-row-height) + var(--tq-layout-icon-picker-grid-gap)) * ${emojiStartRow})`,
                  left: 0,
                  right: 0,
                }}
              >
                {visibleEmojis.map((option) => {
                  const emoji = option.emoji;
                  const selected = draft?.kind === "emoji" && draft.emoji === emoji;
                  return (
                    <Button
                      size="unstyled"
                      variant="utility"
                      key={emoji}
                      type="button"
                      aria-label={`Select emoji ${emoji}`}
                      aria-pressed={selected}
                      title={option.name}
                      onClick={() => handleEmojiSelect(emoji)}
                      disabled={applying}
                      className={cn(
                        "h-(--tq-layout-icon-picker-emoji-row-height) w-full rounded-default inline-flex items-center justify-center text-title-lg leading-none text-on-surface hover:bg-surface-container transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed",
                        selected && "bg-primary/10 ring-1 ring-primary/40",
                      )}
                    >
                      {emoji}
                    </Button>
                  );
                })}
              </div>
            </div>
          </fieldset>
          {matchingEmojis.length === 0 ? (
            <Text variant="ui-md" tone="muted">
              No emoji match “{emojiSearchQuery.trim()}”.
            </Text>
          ) : (
            <Text variant="label-md" tone="muted">
              {matchingEmojis.length} {matchingEmojis.length === 1 ? "emoji" : "emojis"} · Scroll to
              browse
            </Text>
          )}
          <Input
            aria-label="Custom emoji"
            placeholder="Type or paste an emoji"
            value={emojiInput}
            onChange={handleEmojiInputChange}
            disabled={applying}
          />
          {emojiError ? (
            <p role="alert" className="m-0 font-ui text-label-md text-error">
              {emojiError}
            </p>
          ) : null}
        </TabPanel>
      </Tabs>

      <div className="flex items-center justify-end gap-gutter-xs">
        <Button type="button" variant="tertiary" size="sm" onClick={onClose} disabled={applying}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => void handleApply()}
          disabled={applyDisabled}
        >
          Apply
        </Button>
      </div>
    </Modal>
  );
}
