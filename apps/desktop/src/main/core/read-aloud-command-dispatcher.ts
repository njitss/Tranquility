import type { ReadAloudCommand, ReadAloudCommandMessage } from "@tranquility/shared";

export interface ActiveReadAloudPlayback {
  sessionId: string | null;
  ownerBookId: string | null;
}

export interface ReadAloudCommandDispatcherPorts {
  getActivePlayback(): ActiveReadAloudPlayback;
  getLastOwnerPlayback?(): ActiveReadAloudPlayback | null;
  getTerminalErrorPlayback?(): ActiveReadAloudPlayback | null;
  sendToReadingRoomWindow(bookId: string, message: ReadAloudCommandMessage): boolean;
  dispatchGeneric(command: ReadAloudCommand, options?: ReadAloudDispatchOptions): Promise<void>;
}

export interface ReadAloudDispatchOptions {
  expectedSessionId?: string;
  requesterBookId?: string;
}

/**
 * Routes typed Read-Aloud commands to the authoritative active playback owner at dispatch time.
 * Never infers ownership from the focused window and never broadcasts to multiple Reading Rooms.
 */
export class ReadAloudCommandDispatcher {
  private readonly ports: ReadAloudCommandDispatcherPorts;

  constructor(ports: ReadAloudCommandDispatcherPorts) {
    this.ports = ports;
  }

  async dispatch(command: ReadAloudCommand, options: ReadAloudDispatchOptions = {}): Promise<void> {
    const { sessionId, ownerBookId } = this.ports.getActivePlayback();
    if (
      options.expectedSessionId !== undefined &&
      sessionId !== null &&
      sessionId !== options.expectedSessionId
    ) {
      return;
    }
    const requesterBookId = options.requesterBookId;
    if (requesterBookId !== undefined) {
      if (sessionId !== null && ownerBookId !== requesterBookId) {
        return;
      }
      if (sessionId === null && ownerBookId !== null && ownerBookId !== requesterBookId) {
        return;
      }
    }
    if (sessionId && ownerBookId) {
      let delivered = false;
      try {
        delivered = this.ports.sendToReadingRoomWindow(ownerBookId, {
          command,
          expectedSessionId: sessionId,
        });
      } catch {
        delivered = false;
      }
      if (delivered) {
        return;
      }
    }
    if (
      command === "stop" &&
      sessionId === null &&
      ownerBookId === null &&
      options.expectedSessionId !== undefined
    ) {
      const terminalError = this.ports.getTerminalErrorPlayback?.() ?? null;
      if (
        terminalError?.sessionId &&
        terminalError.ownerBookId &&
        terminalError.sessionId === options.expectedSessionId &&
        (requesterBookId === undefined || requesterBookId === terminalError.ownerBookId)
      ) {
        let delivered = false;
        try {
          delivered = this.ports.sendToReadingRoomWindow(terminalError.ownerBookId, {
            command,
            expectedSessionId: terminalError.sessionId,
          });
        } catch {
          delivered = false;
        }
        if (delivered) {
          await this.ports.dispatchGeneric(command, options);
          return;
        }
      }
    }
    if (command === "stop" && sessionId === null && ownerBookId === null) {
      const lastOwner = this.ports.getLastOwnerPlayback?.() ?? null;
      if (
        lastOwner?.sessionId &&
        lastOwner.ownerBookId &&
        (requesterBookId === undefined || requesterBookId === lastOwner.ownerBookId) &&
        (options.expectedSessionId === undefined ||
          options.expectedSessionId === lastOwner.sessionId)
      ) {
        let delivered = false;
        try {
          delivered = this.ports.sendToReadingRoomWindow(lastOwner.ownerBookId, {
            command,
            expectedSessionId: lastOwner.sessionId,
          });
        } catch {
          delivered = false;
        }
        if (delivered) {
          await this.ports.dispatchGeneric(command, options);
          return;
        }
      }
    }
    await this.ports.dispatchGeneric(command, options);
  }
}
