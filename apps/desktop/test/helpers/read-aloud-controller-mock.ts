import type {
  EpubCfi,
  ReadAloudActiveChapterRequest,
  ReadAloudChapterBoundaryRequest,
} from "@tranquility/shared";
import { vi } from "vitest";

export interface MockReadAloudControllerOptions {
  spokenPlace?: {
    getSpokenPlace: (bookId: string) => Promise<unknown>;
    saveSpokenPlace: (bookId: string, input: unknown) => Promise<unknown>;
    clearSpokenPlace: (bookId: string) => Promise<void>;
  };
  onChange: (snapshot: {
    status: "idle" | "loading" | "playing" | "paused" | "error";
    autoFollow: boolean;
    errorMessage: string | null;
    isUnsupportedLanguage: boolean;
    activeCfi: EpubCfi | null;
    resumeCfi: EpubCfi | null;
    hasSpokenPlace?: boolean;
    spokenPlaceNotice?: string | null;
  }) => void;
  resolveChapterForSection?: (sectionIndex: number) => {
    chapterKey: string;
    isFinalChapter: boolean;
  } | null;
  onActiveChapter?: (request: ReadAloudActiveChapterRequest) => void;
  onChapterBoundary?: (
    request: ReadAloudChapterBoundaryRequest,
  ) => Promise<{ stopRequested: boolean }> | { stopRequested: boolean };
}

export interface MockReadAloudControllerInstance {
  options: MockReadAloudControllerOptions;
  notifyManualNavigation: ReturnType<typeof vi.fn>;
  handleOverlayState: ReturnType<typeof vi.fn>;
  handleReadAloudCommand: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  flushSpokenPlace: ReturnType<typeof vi.fn>;
}

export const controllerMocks = {
  instances: [] as MockReadAloudControllerInstance[],
};

export class MockReadingRoomReadAloudController implements MockReadAloudControllerInstance {
  options: MockReadAloudControllerOptions;
  notifyManualNavigation = vi.fn();
  handleOverlayState = vi.fn();
  handleReadAloudCommand = vi.fn(async () => {});
  dispose = vi.fn();
  flushSpokenPlace = vi.fn(async () => {});

  constructor(options?: MockReadAloudControllerOptions) {
    this.options = options ?? ({ onChange: () => {} } satisfies MockReadAloudControllerOptions);
    controllerMocks.instances.push(this);
  }
}
