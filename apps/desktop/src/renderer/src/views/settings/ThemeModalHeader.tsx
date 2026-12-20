import { Icon, X } from "@tranquility/design-system";

export interface ThemeModalHeaderProps {
  titleId: string;
  title: string;
  closeLabel: string;
  onClose: () => void;
}

export function ThemeModalHeader({ titleId, title, closeLabel, onClose }: ThemeModalHeaderProps) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2
        id={titleId}
        className="m-0 font-label text-[15px] leading-snug font-semibold text-on-surface truncate"
      >
        {title}
      </h2>
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        title={closeLabel}
        className="w-7 h-7 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon icon={X} size="sm" />
      </button>
    </div>
  );
}
