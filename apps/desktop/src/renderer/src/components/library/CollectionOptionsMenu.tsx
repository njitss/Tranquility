import {
  ArrowRight,
  Icon,
  IconButton,
  MenuItem,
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
      <IconButton
        variant="ghost"
        size="sm"
        ref={(node) => {
          anchorRef.current = node;
          registerTrigger(collection.id, node);
        }}
        aria-label={`Collection options ${collection.name}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "transition-opacity duration-state-change",
          open ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
        )}
      >
        <Icon icon={MoreHorizontal} size="md" />
      </IconButton>
      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        aria-label={`Collection options ${collection.name}`}
        className="absolute right-0 top-8 z-30 w-48 p-gutter-sm flex flex-col gap-gutter-xs"
      >
        <MenuItem
          icon={PenLine}
          aria-label={`Rename Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            onRename(collection);
          }}
        >
          Rename Collection
        </MenuItem>
        <MenuItem
          icon={Palette}
          aria-label={`Change Icon ${collection.name}`}
          onClick={() => {
            setOpen(false);
            onChangeIcon(collection);
          }}
        >
          Change Icon…
        </MenuItem>
        {canCreateInside ? (
          <MenuItem
            icon={Plus}
            aria-label={`New Collection Inside ${collection.name}`}
            onClick={() => {
              setOpen(false);
              onCreateInside(collection);
            }}
          >
            New Collection Inside
          </MenuItem>
        ) : null}
        <MenuItem
          icon={ArrowRight}
          aria-label={`Move Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            anchorRef.current?.focus();
            onMove(collection);
          }}
        >
          Move Collection…
        </MenuItem>
        <MenuItem
          icon={Trash2}
          tone="danger"
          aria-label={`Delete Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            anchorRef.current?.focus();
            onDelete(collection);
          }}
        >
          Delete Collection
        </MenuItem>
      </Popover>
    </div>
  );
}
