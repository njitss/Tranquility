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
  searchLucideCatalogIconNames,
} from "@tranquility/design-system";
import {
  CollectionEmojiIconSchema,
  type CollectionIcon,
  normalizeHexColor,
} from "@tranquility/shared";
import { useMemo, useRef, useState } from "react";
import { CollectionIcon as CollectionIconRenderer } from "./CollectionIcon.js";

const LUCIDE_PAGE_SIZE = 48;
type PickerTab = "lucide" | "emoji";

export const COLLECTION_ICON_HEX_ERROR = "Enter a 6-digit hex color like #3A7D44.";
export const COLLECTION_ICON_EMOJI_ERROR = "Enter a single emoji.";
export const COMMON_COLLECTION_EMOJIS = [
  "📚",
  "📖",
  "📝",
  "⭐",
  "🌟",
  "❤️",
  "✨",
  "🎨",
  "🎵",
  "🏠",
  "💡",
  "🌿",
  "🌙",
  "☀️",
  "🔖",
  "🧠",
  "✈️",
  "🎯",
  "🛠️",
  "📷",
  "🎮",
  "🍎",
  "☕",
  "🌊",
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
  const [resultPage, setResultPage] = useState(0);
  const [applying, setApplying] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const matchingNames = useMemo(() => searchLucideCatalogIconNames(searchQuery), [searchQuery]);
  const pageCount = Math.max(1, Math.ceil(matchingNames.length / LUCIDE_PAGE_SIZE));
  const currentPage = Math.min(resultPage, pageCount - 1);
  const pageStart = currentPage * LUCIDE_PAGE_SIZE;
  const visibleNames = matchingNames.slice(pageStart, pageStart + LUCIDE_PAGE_SIZE);
  const resolvedSwatchColor = (lucideColor ?? primaryColor).toLowerCase();
  const applyDisabled =
    applying || (activeTab === "lucide" ? hexError !== null : emojiError !== null);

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

  const handleEmojiInputChange = (rawValue: string) => {
    setEmojiInput(rawValue);
    if (rawValue.trim() === "") {
      setEmojiError(null);
      return;
    }
    const parsed = CollectionEmojiIconSchema.safeParse({ kind: "emoji", emoji: rawValue });
    if (!parsed.success) {
      setEmojiError(COLLECTION_ICON_EMOJI_ERROR);
      return;
    }
    setEmojiError(null);
    setEmojiDraft(parsed.data.emoji);
    setDraft({ kind: "emoji", emoji: parsed.data.emoji });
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
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setResultPage(0);
            }}
            disabled={applying}
          />
          <fieldset
            aria-label="Lucide icons"
            className="m-0 grid min-w-0 max-h-64 grid-cols-6 gap-1.5 overflow-y-auto border-0 p-1"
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
                    "h-10 w-full rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed",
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
          </fieldset>
          {matchingNames.length === 0 ? (
            <Text variant="ui-md" tone="muted">
              No icons match “{searchQuery.trim()}”.
            </Text>
          ) : (
            <div className="flex items-center justify-between gap-gutter-sm">
              <Text variant="label-md" tone="muted">
                Page {currentPage + 1} of {pageCount} · {matchingNames.length} icons
              </Text>
              {pageCount > 1 ? (
                <div className="flex items-center gap-gutter-xs">
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    aria-label="Previous icon page"
                    disabled={currentPage === 0 || applying}
                    onClick={() => setResultPage(Math.max(0, currentPage - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    aria-label="Next icon page"
                    disabled={currentPage >= pageCount - 1 || applying}
                    onClick={() => setResultPage(Math.min(pageCount - 1, currentPage + 1))}
                  >
                    Next
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </TabPanel>
        <TabPanel value="emoji" className="flex flex-col gap-gutter-sm">
          <fieldset
            aria-label="Common emoji"
            className="m-0 grid min-w-0 max-h-40 grid-cols-8 gap-1.5 overflow-y-auto border-0 p-1"
          >
            {COMMON_COLLECTION_EMOJIS.map((emoji) => {
              const selected = draft?.kind === "emoji" && draft.emoji === emoji;
              return (
                <Button
                  size="unstyled"
                  variant="utility"
                  key={emoji}
                  type="button"
                  aria-label={`Select emoji ${emoji}`}
                  aria-pressed={selected}
                  title={emoji}
                  onClick={() => handleEmojiSelect(emoji)}
                  disabled={applying}
                  className={cn(
                    "h-9 w-full rounded-default inline-flex items-center justify-center text-title-lg leading-none text-on-surface hover:bg-surface-container transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed",
                    selected && "bg-primary/10 ring-1 ring-primary/40",
                  )}
                >
                  {emoji}
                </Button>
              );
            })}
          </fieldset>
          <Input
            aria-label="Custom emoji"
            placeholder="Type or paste an emoji"
            value={emojiInput}
            onChange={(event) => handleEmojiInputChange(event.target.value)}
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
