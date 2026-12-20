import { Text, cn } from "@tranquility/design-system";
import { useState } from "react";

export interface ReaderFooterProps {
  zenMode: boolean;
  epubPending: boolean;
  showPageNumbers: boolean;
  isFoliateBook: boolean;
  pageCounterIsMeasuring: boolean;
  foliatePageLabel: string;
  spreadPageLabel: string;
  leftPageNumber: number | null;
  rightPageNumber: number | null;
}

export function ReaderFooter({
  zenMode,
  epubPending,
  showPageNumbers,
  isFoliateBook,
  pageCounterIsMeasuring,
  foliatePageLabel,
  spreadPageLabel,
  leftPageNumber,
  rightPageNumber,
}: ReaderFooterProps) {
  const [footerHovered, setFooterHovered] = useState(false);
  const footerVisible = footerHovered;
  const leftPage = leftPageNumber !== null;
  const rightPage = rightPageNumber !== null;

  if (zenMode || epubPending) {
    return null;
  }

  return (
    <div
      data-testid="reader-footer-zone"
      onMouseEnter={() => setFooterHovered(true)}
      onMouseLeave={() => setFooterHovered(false)}
      className="absolute bottom-0 inset-x-0 h-14 z-20"
    >
      <footer
        id="reader-footer"
        data-visible={footerVisible ? "true" : "false"}
        className={cn(
          "w-full h-full px-gutter-lg flex items-center justify-center bg-transparent transition-opacity duration-state-change",
          footerVisible ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none",
        )}
      >
        <div className="flex items-center justify-center gap-gutter-md w-full max-w-3xl">
          {showPageNumbers && isFoliateBook ? (
            <Text
              as="output"
              aria-live="polite"
              aria-atomic="true"
              aria-busy={pageCounterIsMeasuring}
              data-testid="reader-page-counter"
              data-measuring={pageCounterIsMeasuring ? "true" : "false"}
              variant="mono-md"
              tabularNums
              className={cn(
                "transition-opacity duration-state-change",
                pageCounterIsMeasuring ? "opacity-60" : "opacity-100",
              )}
            >
              {foliatePageLabel}
            </Text>
          ) : showPageNumbers && spreadPageLabel ? (
            leftPage && rightPage ? (
              <>
                <div
                  aria-hidden="true"
                  className="flex-1 grid grid-cols-2 gap-gutter-xl items-center"
                >
                  <div className="text-center">
                    <Text as="span" variant="mono-sm" tone="muted" tabularNums>
                      {leftPageNumber}
                    </Text>
                  </div>
                  <div className="text-center">
                    <Text as="span" variant="mono-sm" tone="muted" tabularNums>
                      {rightPageNumber}
                    </Text>
                  </div>
                </div>
                <span className="sr-only">{`${leftPageNumber} / ${rightPageNumber}`}</span>
              </>
            ) : leftPage ? (
              <div className="flex-1 flex items-center justify-center">
                <Text as="span" variant="mono-sm" tone="muted" tabularNums>
                  {leftPageNumber}
                </Text>
              </div>
            ) : null
          ) : null}
        </div>
      </footer>
    </div>
  );
}
