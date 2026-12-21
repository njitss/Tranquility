import type { LucideProps } from "lucide-react";
import { DynamicIcon, type IconName, iconNames } from "lucide-react/dynamic";
import type { ReactElement } from "react";
import { cn } from "../utils/cn.js";
import { type IconSize, iconSizes } from "./Icon.js";

const sortedCatalogNames: readonly string[] = Object.freeze([...iconNames].sort());
const catalogNameSet = new Set<string>(sortedCatalogNames);

export const lucideCatalogIconNames = sortedCatalogNames;

export function isLucideCatalogIconName(name: string): name is IconName {
  return catalogNameSet.has(name);
}

export function searchLucideCatalogIconNames(query: string): readonly string[] {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, "-");
  if (normalized.length === 0) {
    return sortedCatalogNames;
  }
  return sortedCatalogNames.filter((name) => name.includes(normalized));
}

export interface CatalogIconProps extends Omit<LucideProps, "size"> {
  name: string;
  size?: IconSize | number;
  strokeWidth?: number;
  fallback?: () => ReactElement | null;
}

/**
 * Renders a Lucide icon by canonical catalog name, loading the icon module on demand.
 */
export function CatalogIcon({
  name,
  size = "md",
  strokeWidth = 1.75,
  fallback,
  className,
  ...props
}: CatalogIconProps) {
  if (!isLucideCatalogIconName(name)) {
    return fallback ? fallback() : null;
  }
  const resolvedSize = typeof size === "number" ? size : iconSizes[size];
  return (
    <DynamicIcon
      name={name}
      size={resolvedSize}
      strokeWidth={strokeWidth}
      className={cn("shrink-0", className)}
      fallback={fallback ? () => fallback() : undefined}
      {...props}
    />
  );
}
