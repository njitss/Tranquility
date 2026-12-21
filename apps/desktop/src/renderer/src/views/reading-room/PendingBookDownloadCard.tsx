import { Button, Card, Icon, LoaderCircle } from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";

export interface PendingBookDownloadCardProps {
  book: Book;
  retryingBook: boolean;
  onTryAgain: () => void;
}

export function PendingBookDownloadCard({
  book,
  retryingBook,
  onTryAgain,
}: PendingBookDownloadCardProps) {
  return (
    /* biome-ignore lint/a11y/useSemanticElements: Stitch pending waiting state is a status region containing a block Card */
    <section
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Book downloading"
      className="flex-1 min-w-0 px-section py-gutter-xl flex items-center justify-center"
    >
      <Card className="max-w-(--tq-layout-reader-pending-download-max-width) w-full p-gutter-lg flex flex-col items-center text-center gap-3">
        <div className="h-(--tq-layout-reader-pending-download-icon-size) w-(--tq-layout-reader-pending-download-icon-size) rounded-full bg-surface-container border border-outline-variant/70 flex items-center justify-center text-primary">
          <Icon icon={LoaderCircle} size="xl" className="animate-spin" aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-1 items-center">
          <span className="font-label text-label-sm uppercase tracking-wider font-semibold text-primary">
            Downloading…
          </span>
          <h2 className="m-0 font-headline text-title-md font-semibold text-on-surface">
            {book.title}
          </h2>
          <p className="m-0 font-ui text-ui-md leading-relaxed text-on-surface-variant">
            This book hasn’t finished downloading to this Mac yet. Tranquility will open it when
            it’s ready.
          </p>
        </div>
        <div className="flex items-center gap-2 pt-1">
          <Button
            variant="secondary"
            size="sm"
            disabled={retryingBook}
            aria-busy={retryingBook || undefined}
            onClick={onTryAgain}
          >
            {retryingBook ? "Trying…" : "Try Again"}
          </Button>
        </div>
      </Card>
    </section>
  );
}
