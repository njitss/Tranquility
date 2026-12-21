import { Button, ChevronLeft, ChevronRight, Icon, cn } from "@tranquility/design-system";
import { useState } from "react";

export interface FloatingPageNavigationProps {
  visible: boolean;
  canGoPrev: boolean;
  canGoNext: boolean;
  onNavigate: (delta: -1 | 1) => void;
}

export function FloatingPageNavigation({
  visible,
  canGoPrev,
  canGoNext,
  onNavigate,
}: FloatingPageNavigationProps) {
  const [hoveredEdge, setHoveredEdge] = useState<"prev" | "next" | null>(null);
  const [focusedEdge, setFocusedEdge] = useState<"prev" | "next" | null>(null);

  if (!visible) {
    return null;
  }

  const floatingNavButtons = [
    {
      edge: "prev" as const,
      zoneTestId: "reader-prev-zone",
      label: "Previous page",
      icon: ChevronLeft,
      enabled: canGoPrev,
      delta: -1 as const,
      zoneClass: "left-0 justify-start pl-3 sm:pl-4",
    },
    {
      edge: "next" as const,
      zoneTestId: "reader-next-zone",
      label: "Next page",
      icon: ChevronRight,
      enabled: canGoNext,
      delta: 1 as const,
      zoneClass: "right-0 justify-end pr-3 sm:pr-4",
    },
  ];

  return (
    <>
      {floatingNavButtons.map(({ edge, zoneTestId, label, icon, enabled, delta, zoneClass }) => {
        const isVisible = enabled && (hoveredEdge === edge || focusedEdge === edge);
        return (
          <div
            key={edge}
            data-testid={zoneTestId}
            onMouseEnter={() => setHoveredEdge(edge)}
            onMouseLeave={() => setHoveredEdge((prev) => (prev === edge ? null : prev))}
            className={cn("absolute inset-y-14 w-16 sm:w-20 z-20 flex items-center", zoneClass)}
          >
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              aria-label={label}
              data-visible={isVisible ? "true" : "false"}
              disabled={!enabled}
              onClick={() => onNavigate(delta)}
              onFocus={() => setFocusedEdge(edge)}
              onBlur={() => setFocusedEdge((prev) => (prev === edge ? null : prev))}
              className={cn(
                "w-10 h-14 flex items-center justify-center rounded-full bg-transparent text-on-surface-variant hover:text-on-surface hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-opacity duration-state-change cursor-pointer disabled:opacity-0 disabled:pointer-events-none",
                isVisible ? "opacity-85 hover:opacity-100" : "opacity-0",
              )}
            >
              <Icon icon={icon} size="xl" strokeWidth={1.5} />
            </Button>
          </div>
        );
      })}
    </>
  );
}
