import { EXECUTION_ALREADY_TERMINAL_CODE } from "@app/common/features/core/utils/provider-runtime-protocol";

/** The user has no execution with this ID. */
export class ExecutionNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExecutionNotFoundError";
  }
}

/** The execution left the statuses that an update expected. */
export class ExecutionStatusChangedError extends Error {
  constructor() {
    super("Execution status changed");
    this.name = "ExecutionStatusChangedError";
  }
}

/** The session has another run that is not over. */
export class SessionBusyError extends Error {
  constructor() {
    super(
      "The previous answer in this chat is not finished yet. Try again in a moment.",
    );
    this.name = "SessionBusyError";
  }
}

/** Another save changed the chat after this one read it. */
export class ChatRevisionConflictError extends Error {
  constructor() {
    super("Chat thread revision conflict");
    this.name = "ChatRevisionConflictError";
  }
}

/** A Stop came after the end of the run, so nothing is left to stop. */
export class ExecutionAlreadyTerminalError extends Error {
  readonly code = EXECUTION_ALREADY_TERMINAL_CODE;

  constructor() {
    super("Execution is already terminal");
    this.name = "ExecutionAlreadyTerminalError";
  }
}
