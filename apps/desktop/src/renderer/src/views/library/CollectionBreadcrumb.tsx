import { Button, ChevronRight, Icon } from "@tranquility/design-system";
import type { Collection } from "@tranquility/shared";

export interface CollectionBreadcrumbProps {
  breadcrumb: readonly Collection[];
  onSelectCollection?: (collectionId: string) => void;
}

export function CollectionBreadcrumb({
  breadcrumb,
  onSelectCollection,
}: CollectionBreadcrumbProps) {
  if (breadcrumb.length <= 1) {
    return null;
  }
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="m-0 p-0 list-none flex flex-wrap items-center gap-1.5 font-label text-label-md text-on-surface-variant">
        {breadcrumb.map((collection, index) => {
          const isCurrent = index === breadcrumb.length - 1;
          return (
            <li key={collection.id} className="inline-flex items-center gap-1.5 min-w-0">
              {isCurrent ? (
                <span aria-current="page" className="font-semibold text-on-surface truncate">
                  {collection.name}
                </span>
              ) : (
                <>
                  <Button
                    size="unstyled"
                    variant="utility"
                    type="button"
                    onClick={() => onSelectCollection?.(collection.id)}
                    className="min-w-0 truncate rounded-sm hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    {collection.name}
                  </Button>
                  <Icon icon={ChevronRight} size="xs" />
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
