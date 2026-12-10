export interface WindowTitlebarProps {
  title?: string;
}

/**
 * Transparent draggable top bar aligned with macOS hiddenInset traffic lights.
 */
export function WindowTitlebar({ title }: WindowTitlebarProps) {
  return (
    <div
      data-testid="window-titlebar"
      className="pointer-events-none select-none absolute top-0 inset-x-0 h-[38px] z-10 flex items-center justify-center px-20 bg-transparent [-webkit-app-region:drag]"
    >
      {title ? (
        <span className="truncate font-label text-label-md font-medium text-on-surface-variant">
          {title}
        </span>
      ) : null}
    </div>
  );
}
