import { cn } from "@tranquility/design-system";
import { type ImgHTMLAttributes, useEffect, useState } from "react";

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
export function BookCoverImage({ src, alt, className, onLoad, ...props }: BookCoverImageProps) {
  const [fit, setFit] = useState<{ src: string; contain: boolean }>({ src, contain: false });

  useEffect(() => {
    setFit((prev) => (prev.src === src ? prev : { src, contain: false }));
  }, [src]);

  const contain = fit.src === src && fit.contain;

  return (
    <img
      {...props}
      src={src}
      alt={alt}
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
