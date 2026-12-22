import { cn } from "@tranquility/design-system";
import { getImageDimmingBrightnessFactor } from "@tranquility/shared";
import { type ImgHTMLAttributes, useEffect, useState } from "react";
import { useOptionalAppTheme } from "../../components/ThemeProvider.js";

export const TINY_COVER_MAX_EDGE_PX = 96;

export function shouldContainTinyCoverImage(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false;
  }
  return Math.min(width, height) < TINY_COVER_MAX_EDGE_PX;
}

export type BookCoverImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "alt"> & {
  src: string;
  alt: string;
};

/**
 * Book cover image that fills its frame with cropping unless the source is extremely small,
 * in which case the whole image is centered over the Book cover tone.
 */
export function BookCoverImage({
  src,
  alt,
  className,
  style,
  onLoad,
  ...props
}: BookCoverImageProps) {
  const [fit, setFit] = useState<{ src: string; contain: boolean }>({ src, contain: false });
  const appTheme = useOptionalAppTheme();

  useEffect(() => {
    setFit((prev) => (prev.src === src ? prev : { src, contain: false }));
  }, [src]);

  const contain = fit.src === src && fit.contain;
  const dimPercent = appTheme?.dimBookCoversInDarkMode ?? 0;
  const dimCover = appTheme?.resolvedAppTheme.scheme === "dark" && dimPercent > 0;
  const coverFilter = dimCover
    ? `brightness(${getImageDimmingBrightnessFactor(dimPercent)})`
    : undefined;

  return (
    <img
      {...props}
      src={src}
      alt={alt}
      style={{
        ...style,
        ...(coverFilter ? { filter: coverFilter } : {}),
      }}
      onLoad={(event) => {
        setFit({
          src,
          contain: shouldContainTinyCoverImage(
            event.currentTarget.naturalWidth,
            event.currentTarget.naturalHeight,
          ),
        });
        onLoad?.(event);
      }}
      className={cn("w-full h-full", contain ? "object-contain" : "object-cover", className)}
    />
  );
}
