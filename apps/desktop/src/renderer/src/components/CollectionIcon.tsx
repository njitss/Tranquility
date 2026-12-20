import { CatalogIcon, FolderOpen, Icon, cn } from "@tranquility/design-system";
import type { CollectionIcon as CollectionIconValue } from "@tranquility/shared";

const EMOJI_SIZE_CLASSES = {
  xs: "h-3.5 w-3.5 text-[14px]",
  sm: "h-4 w-4 text-[16px]",
  md: "h-[18px] w-[18px] text-[18px]",
} as const;

export interface CollectionIconProps {
  icon: CollectionIconValue | null | undefined;
  size?: "xs" | "sm" | "md";
  className?: string;
}

/**
 * Shared renderer for a Collection's optional custom icon or its default folder glyph.
 */
export function CollectionIcon({ icon, size = "sm", className }: CollectionIconProps) {
  if (icon === null || icon === undefined) {
    return <Icon icon={FolderOpen} size={size} className={className} />;
  }
  if (icon.kind === "emoji") {
    return (
      <span
        aria-hidden="true"
        data-collection-icon="emoji"
        className={cn(
          "inline-flex shrink-0 items-center justify-center leading-none",
          EMOJI_SIZE_CLASSES[size],
          className,
        )}
      >
        {icon.emoji}
      </span>
    );
  }
  return (
    <CatalogIcon
      name={icon.name}
      size={size}
      color={icon.color ?? undefined}
      aria-hidden="true"
      className={cn(icon.color === null ? "text-primary" : undefined, className)}
      fallback={() => <Icon icon={FolderOpen} size={size} className={className} />}
    />
  );
}
