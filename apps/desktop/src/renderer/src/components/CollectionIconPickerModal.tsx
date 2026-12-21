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
import { type CollectionIcon, normalizeHexColor } from "@tranquility/shared";
import { useMemo, useRef, useState } from "react";
import { CollectionIcon as CollectionIconRenderer } from "./CollectionIcon.js";

const LUCIDE_PAGE_SIZE = 48;
export const COLLECTION_ICON_HEX_ERROR = "Enter a 6-digit hex color like #3A7D44.";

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
 * Icon picker dialog for a Collection. This slice exposes the searchable Lucide catalog.
 */
export function CollectionIconPickerModal({
  collectionName,
  icon,
  primaryColor,
  onApply,
  onClose,
}: CollectionIconPickerModalProps) {
  const [draft, setDraft] = useState<CollectionIcon | null>(icon);
  const [lucideColor, setLucideColor] = useState<string | null>(
    icon?.kind === "lucide" ? icon.color : null,
  );
  const [hexDraft, setHexDraft] = useState(() => initialHexDraft(icon, primaryColor));
  const [hexError, setHexError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [resultPage, setResultPage] = useState(0);
  const [applying, setApplying] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const matchingNames = useMemo(() => searchLucideCatalogIconNames(searchQuery), [searchQuery]);
  const pageCount = Math.max(1, Math.ceil(matchingNames.length / LUCIDE_PAGE_SIZE));
  const currentPage = Math.min(resultPage, pageCount - 1);
  const pageStart = currentPage * LUCIDE_PAGE_SIZE;
  const visibleNames = matchingNames.slice(pageStart, pageStart + LUCIDE_PAGE_SIZE);
  const selectedLucideName = draft?.kind === "lucide" ? draft.name : null;
  const resolvedSwatchColor = (lucideColor ?? primaryColor).toLowerCase();

  const setDraftLucideColor = (nextColor: string | null) => {
    setLucideColor(nextColor);
    setDraft((previous) =>
      previous?.kind === "lucide" ? { ...previous, color: nextColor } : previous,
    );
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

  const handleRemoveIcon = () => {
    setDraft(null);
    setLucideColor(null);
    setHexDraft(primaryColor.toUpperCase());
    setHexError(null);
  };

  const handleApply = async () => {
    if (applying || hexError !== null) {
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

      <Tabs defaultValue="lucide" className="gap-gutter-sm">
        <TabList aria-label="Icon type">
          <Tab value="lucide">Lucide</Tab>
        </TabList>
        <TabPanel value="lucide" className="flex flex-col gap-gutter-sm">
          <div className="flex items-center justify-between gap-gutter-sm">
            <Text as="span" variant="label-md" tone="muted">
              Icon color
            </Text>
            <div className="flex items-center gap-2 shrink-0">
              <input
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
                className="relative w-5 h-5 rounded-full border border-outline-variant/80 shadow-sm cursor-pointer overflow-hidden shrink-0 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
                style={{ backgroundColor: resolvedSwatchColor }}
              >
                <input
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
              const selected = selectedLucideName === name;
              return (
                <button
                  key={name}
                  type="button"
                  aria-label={`Select Lucide icon ${name}`}
                  aria-pressed={selected}
                  title={name}
                  onClick={() => setDraft({ kind: "lucide", name, color: lucideColor })}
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
                </button>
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
          disabled={applying || hexError !== null}
        >
          Apply
        </Button>
      </div>
    </Modal>
  );
}
