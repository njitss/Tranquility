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
import { CollectionIcon as CollectionIconRenderer } from "./CollectionIcon.js";

const LUCIDE_OVERSCAN_ROWS = 2;
const ICON_PICKER_LAYOUT = tokens.layout["icon-picker"];
const LUCIDE_COLUMNS = ICON_PICKER_LAYOUT["grid-columns"];
const EMOJI_COLUMNS = ICON_PICKER_LAYOUT["emoji-columns"];
const PICKER_GRID_GAP_PX = resolveTokenLength(ICON_PICKER_LAYOUT["grid-gap"]);
const LUCIDE_ROW_HEIGHT_PX = resolveTokenLength(ICON_PICKER_LAYOUT["lucide-row-height"]);
const LUCIDE_ROW_STRIDE_PX = LUCIDE_ROW_HEIGHT_PX + PICKER_GRID_GAP_PX;
const LUCIDE_VIEWPORT_HEIGHT_PX = resolveTokenLength(ICON_PICKER_LAYOUT["lucide-viewport-height"]);
type PickerTab = "lucide" | "emoji";

export const COLLECTION_ICON_HEX_ERROR = "Enter a 6-digit hex color like #3A7D44.";
export const COLLECTION_ICON_EMOJI_ERROR = "Enter a single emoji.";
export const EMOJI_CATEGORIES = [
  { id: "all", label: "All" },
  { id: "books", label: "Books" },
  { id: "ideas", label: "Ideas" },
  { id: "nature", label: "Nature" },
  { id: "travel", label: "Travel" },
  { id: "play", label: "Play" },
  { id: "food", label: "Food" },
  { id: "home", label: "Home" },
  { id: "symbols", label: "Symbols" },
] as const;
export type EmojiCategoryId = (typeof EMOJI_CATEGORIES)[number]["id"];
export const COMMON_COLLECTION_EMOJIS = [
  { emoji: "📚", category: "books", label: "Books", keywords: "library reading study" },
  { emoji: "📖", category: "books", label: "Open book", keywords: "reading pages" },
  { emoji: "📝", category: "books", label: "Note", keywords: "writing pencil memo" },
  { emoji: "🔖", category: "books", label: "Bookmark", keywords: "save tag reading" },
  { emoji: "📰", category: "books", label: "Newspaper", keywords: "news article journal" },
  { emoji: "📓", category: "books", label: "Notebook", keywords: "journal diary writing" },
  { emoji: "💡", category: "ideas", label: "Idea", keywords: "light bulb" },
  { emoji: "🧠", category: "ideas", label: "Brain", keywords: "mind thinking" },
  { emoji: "✨", category: "ideas", label: "Sparkles", keywords: "magic shine" },
  { emoji: "🔬", category: "ideas", label: "Microscope", keywords: "science research" },
  { emoji: "🧩", category: "ideas", label: "Puzzle", keywords: "problem solve piece" },
  { emoji: "🗝️", category: "ideas", label: "Old key", keywords: "secret clue" },
  { emoji: "🌿", category: "nature", label: "Herb", keywords: "plant leaf nature" },
  { emoji: "🌙", category: "nature", label: "Moon", keywords: "night" },
  { emoji: "☀️", category: "nature", label: "Sun", keywords: "day light" },
  { emoji: "🌊", category: "nature", label: "Wave", keywords: "ocean water sea" },
  { emoji: "🔥", category: "nature", label: "Fire", keywords: "flame hot" },
  { emoji: "🌱", category: "nature", label: "Seedling", keywords: "grow plant" },
  { emoji: "✈️", category: "travel", label: "Airplane", keywords: "travel flight plane" },
  { emoji: "🧭", category: "travel", label: "Compass", keywords: "navigation direction" },
  { emoji: "🗺️", category: "travel", label: "World map", keywords: "travel atlas" },
  { emoji: "🏔️", category: "travel", label: "Mountain", keywords: "travel hike" },
  { emoji: "🚲", category: "travel", label: "Bicycle", keywords: "bike ride" },
  { emoji: "🏝️", category: "travel", label: "Desert island", keywords: "beach vacation" },
  { emoji: "🎨", category: "play", label: "Art", keywords: "palette paint design" },
  { emoji: "🎵", category: "play", label: "Music", keywords: "note song audio" },
  { emoji: "📷", category: "play", label: "Camera", keywords: "photo picture" },
  { emoji: "🎮", category: "play", label: "Game", keywords: "controller play" },
  { emoji: "🎬", category: "play", label: "Clapperboard", keywords: "movie film" },
  { emoji: "🎭", category: "play", label: "Performing arts", keywords: "theatre drama masks" },
  { emoji: "🍎", category: "food", label: "Apple", keywords: "fruit food" },
  { emoji: "☕", category: "food", label: "Coffee", keywords: "drink cafe" },
  { emoji: "🍳", category: "food", label: "Cooking", keywords: "egg breakfast food" },
  { emoji: "🍵", category: "food", label: "Tea", keywords: "drink cup" },
  { emoji: "🍰", category: "food", label: "Cake", keywords: "dessert sweet" },
  { emoji: "🍜", category: "food", label: "Steaming bowl", keywords: "noodles soup food" },
  { emoji: "🏠", category: "home", label: "Home", keywords: "house" },
  { emoji: "🪴", category: "home", label: "Potted plant", keywords: "plant decor" },
  { emoji: "🛏️", category: "home", label: "Bed", keywords: "sleep rest" },
  { emoji: "🧹", category: "home", label: "Broom", keywords: "clean chores" },
  { emoji: "🔑", category: "home", label: "Key", keywords: "lock home" },
  { emoji: "🕯️", category: "home", label: "Candle", keywords: "light cozy" },
  { emoji: "⭐", category: "symbols", label: "Star", keywords: "favorite rating" },
  { emoji: "🌟", category: "symbols", label: "Glowing star", keywords: "sparkle favorite" },
  { emoji: "❤️", category: "symbols", label: "Heart", keywords: "love favorite" },
  { emoji: "🎯", category: "symbols", label: "Target", keywords: "goal dart" },
  { emoji: "🛠️", category: "symbols", label: "Tools", keywords: "build repair hammer wrench" },
  { emoji: "🏆", category: "symbols", label: "Trophy", keywords: "win award" },
] as const;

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
  const [applying, setApplying] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lucideGridRef = useRef<HTMLFieldSetElement | null>(null);

  const matchingNames = useMemo(() => searchLucideCatalogIconNames(searchQuery), [searchQuery]);
  const totalLucideRows = Math.ceil(matchingNames.length / LUCIDE_COLUMNS);
  const totalLucideHeight = Math.max(
    0,
    totalLucideRows * LUCIDE_ROW_STRIDE_PX - PICKER_GRID_GAP_PX,
  );
  const maxLucideScrollTop = Math.max(0, totalLucideHeight - LUCIDE_VIEWPORT_HEIGHT_PX);
  const firstVisibleRow = Math.floor(lucideScrollTop / LUCIDE_ROW_STRIDE_PX);
  const startRow = Math.max(0, firstVisibleRow - LUCIDE_OVERSCAN_ROWS);
  const visibleRowCount = Math.ceil(LUCIDE_VIEWPORT_HEIGHT_PX / LUCIDE_ROW_STRIDE_PX);
  const endRow = Math.min(
    totalLucideRows,
    firstVisibleRow + visibleRowCount + LUCIDE_OVERSCAN_ROWS,
  );
  const visibleNames = matchingNames.slice(startRow * LUCIDE_COLUMNS, endRow * LUCIDE_COLUMNS);
  const matchingEmojis = useMemo(() => {
    const normalizedQuery = emojiSearchQuery.trim().toLowerCase();
    return COMMON_COLLECTION_EMOJIS.filter((option) => {
      if (emojiCategory !== "all" && option.category !== emojiCategory) {
        return false;
      }
      if (normalizedQuery.length === 0) {
        return true;
      }
      return `${option.label} ${option.keywords}`.toLowerCase().includes(normalizedQuery);
    });
  }, [emojiCategory, emojiSearchQuery]);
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
    } else if (emojiDraft !== null) {
      setDraft({ kind: "emoji", emoji: emojiDraft });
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
    const nextScrollTop = Math.max(0, Math.min(event.currentTarget.scrollTop, maxLucideScrollTop));
    setLucideScrollTop(nextScrollTop);
  };

  const handleLucideGridKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    const pageStep = LUCIDE_VIEWPORT_HEIGHT_PX - LUCIDE_ROW_STRIDE_PX;
    let nextScrollTop: number;
    switch (event.key) {
      case "ArrowDown":
        nextScrollTop = lucideScrollTop + LUCIDE_ROW_STRIDE_PX;
        break;
      case "ArrowUp":
        nextScrollTop = lucideScrollTop - LUCIDE_ROW_STRIDE_PX;
        break;
      case "PageDown":
        nextScrollTop = lucideScrollTop + pageStep;
        break;
      case "PageUp":
        nextScrollTop = lucideScrollTop - pageStep;
        break;
      case "Home":
        nextScrollTop = 0;
        break;
      case "End":
        nextScrollTop = maxLucideScrollTop;
        break;
      default:
        return;
    }
    event.preventDefault();
    const clampedScrollTop = Math.max(0, Math.min(nextScrollTop, maxLucideScrollTop));
    event.currentTarget.scrollTop = clampedScrollTop;
    setLucideScrollTop(clampedScrollTop);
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
            onChange={(event) => setEmojiSearchQuery(event.target.value)}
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
                onClick={() => setEmojiCategory(category.id)}
                disabled={applying}
              >
                {category.label}
              </Button>
            ))}
          </fieldset>
          <fieldset
            aria-label="Emoji icons"
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${EMOJI_COLUMNS}, minmax(0, 1fr))`,
              gap: "var(--tq-layout-icon-picker-grid-gap)",
              alignContent: "start",
            }}
            className="m-0 h-(--tq-layout-icon-picker-emoji-viewport-height) min-w-0 overflow-y-auto border-0 p-1"
          >
            {matchingEmojis.map((option) => {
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
                  title={option.label}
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
          </fieldset>
          {matchingEmojis.length === 0 ? (
            <Text variant="ui-md" tone="muted">
              No emoji match “{emojiSearchQuery.trim()}”.
            </Text>
          ) : null}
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
