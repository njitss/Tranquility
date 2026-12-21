import {
  ArrowRight,
  Icon,
  MoreHorizontal,
  Palette,
  PenLine,
  Plus,
  Popover,
  Trash2,
  cn,
} from "@tranquility/design-system";
import type { Collection } from "@tranquility/shared";
import { useRef, useState } from "react";

export interface CollectionOptionsMenuProps {
  collection: Collection;
  canCreateInside: boolean;
  onRename: (collection: Collection) => void;
  onChangeIcon: (collection: Collection) => void;
  onCreateInside: (collection: Collection) => void;
  onMove: (collection: Collection) => void;
  onDelete: (collection: Collection) => void;
  registerTrigger: (collectionId: string, node: HTMLButtonElement | null) => void;
}

export function CollectionOptionsMenu({
  collection,
  canCreateInside,
  onRename,
  onChangeIcon,
  onCreateInside,
  onMove,
  onDelete,
  registerTrigger,
}: CollectionOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);

  return (
    <div className="relative shrink-0">
      <button
        ref={(node) => {
          anchorRef.current = node;
          registerTrigger(collection.id, node);
        }}
        type="button"
        aria-label={`Collection options ${collection.name}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "w-6 h-6 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-opacity duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
          open ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
        )}
      >
        <Icon icon={MoreHorizontal} size="md" />
      </button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        aria-label={`Collection options ${collection.name}`}
        className="absolute right-0 top-8 z-30 w-48 p-gutter-sm flex flex-col gap-gutter-xs"
      >
        <button
          type="button"
          aria-label={`Rename Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            onRename(collection);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={PenLine} size="xs" />
          <span>Rename Collection</span>
        </button>
        <button
          type="button"
          aria-label={`Change Icon ${collection.name}`}
          onClick={() => {
            setOpen(false);
            onChangeIcon(collection);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={Palette} size="xs" />
          <span>Change Icon…</span>
        </button>
        {canCreateInside ? (
          <button
            type="button"
            aria-label={`New Collection Inside ${collection.name}`}
            onClick={() => {
              setOpen(false);
              onCreateInside(collection);
            }}
            className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icon icon={Plus} size="xs" />
            <span>New Collection Inside</span>
          </button>
        ) : null}
        <button
          type="button"
          aria-label={`Move Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            anchorRef.current?.focus();
            onMove(collection);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={ArrowRight} size="xs" />
          <span>Move Collection…</span>
        </button>
        <button
          type="button"
          aria-label={`Delete Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            anchorRef.current?.focus();
            onDelete(collection);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-error hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={Trash2} size="xs" />
          <span>Delete Collection</span>
        </button>
      </Popover>
    </div>
  );
}
