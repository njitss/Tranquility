import { Modal } from "@tranquility/design-system";
import type { SettingsSection } from "@tranquility/shared";
import type { ReactNode, RefObject } from "react";
import { SettingsContentHeader } from "./SettingsContentHeader.js";
import { type SettingsShellNavSection, SettingsSidebar } from "./SettingsSidebar.js";
import { WorkerOfflineBanner } from "./WorkerOfflineBanner.js";

export interface SettingsShellProps {
  open: boolean;
  onClose: () => void;
  titleId: string;
  sections: readonly SettingsShellNavSection[];
  activeSection: SettingsSection;
  activeLabel: string;
  onSelectSection: (section: SettingsSection) => void;
  searchQuery: string;
  searchFocused: boolean;
  searchInputRef: RefObject<HTMLInputElement>;
  onSearchChange: (query: string) => void;
  onSearchFocusChange: (focused: boolean) => void;
  registerNavButton: (section: SettingsSection, node: HTMLButtonElement | null) => void;
  isWorkerConnected: boolean;
  canRefreshWorker: boolean;
  refreshingWorker: boolean;
  onRefreshWorker: () => void;
  children: ReactNode;
}

export function SettingsShell({
  open,
  onClose,
  titleId,
  sections,
  activeSection,
  activeLabel,
  onSelectSection,
  searchQuery,
  searchFocused,
  searchInputRef,
  onSearchChange,
  onSearchFocusChange,
  registerNavButton,
  isWorkerConnected,
  canRefreshWorker,
  refreshingWorker,
  onRefreshWorker,
  children,
}: SettingsShellProps) {
  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
      aria-labelledby={titleId}
      className="h-(--tq-layout-settings-shell-height) w-full max-w-(--tq-layout-settings-shell-max-width) gap-0 overflow-hidden p-0"
    >
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <SettingsSidebar
          titleId={titleId}
          sections={sections}
          activeSection={activeSection}
          onSelectSection={onSelectSection}
          searchQuery={searchQuery}
          searchFocused={searchFocused}
          searchInputRef={searchInputRef}
          onSearchChange={onSearchChange}
          onSearchFocusChange={onSearchFocusChange}
          registerNavButton={registerNavButton}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <SettingsContentHeader activeLabel={activeLabel} onClose={onClose} />

          <div
            data-testid="settings-content"
            className="min-h-0 flex-1 overflow-y-auto px-gutter-md pb-gutter-md"
          >
            {!isWorkerConnected ? (
              <WorkerOfflineBanner
                canRetry={canRefreshWorker}
                refreshing={refreshingWorker}
                onRetry={onRefreshWorker}
              />
            ) : null}

            {children}
          </div>
        </div>
      </div>
    </Modal>
  );
}
