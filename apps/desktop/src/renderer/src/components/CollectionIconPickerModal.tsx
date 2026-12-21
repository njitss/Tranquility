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
import type { CollectionIcon } from "@tranquility/shared";
import { useMemo, useRef, useState } from "react";
import { CollectionIcon as CollectionIconRenderer } from "./CollectionIcon.js";

const LUCIDE_PAGE_SIZE = 48;

export interface CollectionIconPickerModalProps {
  collectionName: string;
  icon: CollectionIcon | null;
  onApply: (icon: CollectionIcon | null) => Promise<void> | void;
  onClose: () => void;
}

/**
 * Icon picker dialog for a Collection. This slice exposes the searchable Lucide catalog.
 */
export function CollectionIconPickerModal({
  collectionName,
  icon,
  onApply,
  onClose,
}: CollectionIconPickerModalProps) {
  const [draft, setDraft] = useState<CollectionIcon | null>(icon);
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

  const handleApply = async () => {
    if (applying) {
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
          onClick={() => setDraft(null)}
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
                  onClick={() => setDraft({ kind: "lucide", name, color: null })}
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
          disabled={applying}
        >
          Apply
        </Button>
      </div>
    </Modal>
  );
}
