import { IconButton } from "@tranquility/design-system";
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
    <IconButton
      variant="ghost"
      size="lg"
      aria-label="Choose Collection icon"
      aria-haspopup="dialog"
      title="Choose icon"
      onClick={onClick}
      disabled={disabled}
      className="rounded-sm border border-outline-variant bg-surface-container-low hover:bg-surface-container"
    >
      <CollectionIconRenderer icon={icon} size="sm" />
    </IconButton>
  );
}
