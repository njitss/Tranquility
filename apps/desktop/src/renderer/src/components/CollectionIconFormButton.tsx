import type { CollectionIcon } from "@tranquility/shared";
import { CollectionIcon as CollectionIconRenderer } from "./CollectionIcon.js";

export interface CollectionIconFormButtonProps {
  icon: CollectionIcon | null;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * Clickable Collection icon preview button used beside Collection name inputs.
 */
export function CollectionIconFormButton({
  icon,
  disabled = false,
  onClick,
}: CollectionIconFormButtonProps) {
  return (
    <button
      type="button"
      aria-label="Choose Collection icon"
      aria-haspopup="dialog"
      title="Choose icon"
      onClick={onClick}
      disabled={disabled}
      className="h-8 w-8 rounded-sm border border-outline-variant bg-surface-container-low hover:bg-surface-container inline-flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed"
    >
      <CollectionIconRenderer icon={icon} size="sm" />
    </button>
  );
}
