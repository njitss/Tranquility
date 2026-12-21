import {
  CatalogIcon,
  FolderOpen,
  Icon,
  type IconSize,
  cn,
  iconSizes,
} from "@tranquility/design-system";
import type { CollectionIcon as CollectionIconValue } from "@tranquility/shared";

type CollectionIconSize = Extract<IconSize, "xs" | "sm" | "md">;

export interface CollectionIconProps {
  icon: CollectionIconValue | null | undefined;
  size?: CollectionIconSize;
  className?: string;
}

/**
 * Shared renderer for a Collection's optional custom icon or its default Collection glyph.
 */
export function CollectionIcon({ icon, size = "sm", className }: CollectionIconProps) {
  if (icon === null || icon === undefined) {
    return <Icon icon={FolderOpen} size={size} className={className} />;
  }
  if (icon.kind === "emoji") {
    const pixelSize = iconSizes[size];
    return (
      <span
        aria-hidden="true"
        data-collection-icon="emoji"
        style={{ width: pixelSize, height: pixelSize, fontSize: pixelSize }}
        className={cn("inline-flex shrink-0 items-center justify-center leading-none", className)}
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
