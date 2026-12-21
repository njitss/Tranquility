import type { LucideIcon, LucideProps } from "lucide-react";
import { forwardRef } from "react";
import { cn } from "../utils/cn.js";

function resolveIconSize(size: LucideProps["size"]): number {
  if (typeof size === "number") {
    return size;
  }
  if (typeof size === "string" && size.trim().length > 0) {
    const parsed = Number(size);
    return Number.isFinite(parsed) ? parsed : 24;
  }
  return 24;
}

/**
 * Apple iCloud cloud mark for sync provider rows.
 */
export const AppleICloudIcon: LucideIcon = forwardRef<SVGSVGElement, Omit<LucideProps, "ref">>(
  function AppleICloudIcon(
    {
      size = 24,
      className,
      strokeWidth: _strokeWidth,
      absoluteStrokeWidth: _absoluteStrokeWidth,
      nonScalingStroke: _nonScalingStroke,
      "aria-label": ariaLabel,
      "aria-hidden": ariaHidden,
      ...props
    },
    ref,
  ) {
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={resolveIconSize(size)}
        height={resolveIconSize(size)}
        viewBox="0 0 24 24"
        fill="currentColor"
        stroke="none"
        role="img"
        aria-label={ariaLabel ?? "iCloud Drive"}
        aria-hidden={ariaHidden ?? (ariaLabel ? undefined : true)}
        className={cn("shrink-0", className)}
        {...props}
      >
        <path d="M18.71 10.2A6.71 6.71 0 0 0 12 4.5a6.69 6.69 0 0 0-6.07 4.08A5.26 5.26 0 0 0 .25 13.75 5.25 5.25 0 0 0 5.5 19h13a4.75 4.75 0 0 0 .21-8.8Z" />
      </svg>
    );
  },
);

/**
 * Google Drive three-color triangle mark for sync provider rows.
 */
export const GoogleDriveIcon: LucideIcon = forwardRef<SVGSVGElement, Omit<LucideProps, "ref">>(
  function GoogleDriveIcon(
    {
      size = 24,
      className,
      strokeWidth: _strokeWidth,
      absoluteStrokeWidth: _absoluteStrokeWidth,
      nonScalingStroke: _nonScalingStroke,
      "aria-label": ariaLabel,
      "aria-hidden": ariaHidden,
      ...props
    },
    ref,
  ) {
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={resolveIconSize(size)}
        height={resolveIconSize(size)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="none"
        role="img"
        aria-label={ariaLabel ?? "Google Drive"}
        aria-hidden={ariaHidden ?? (ariaLabel ? undefined : true)}
        className={cn("shrink-0", className)}
        {...props}
      >
        <path fill="#00AC47" d="M2 19 12 2v6.55L7.5 16Z" />
        <path fill="#FFBA00" d="M12 2l10 17h-5.5L12 8.55Z" />
        <path fill="#2684FC" d="M22 19H2l5.5-3h9Z" />
      </svg>
    );
  },
);
