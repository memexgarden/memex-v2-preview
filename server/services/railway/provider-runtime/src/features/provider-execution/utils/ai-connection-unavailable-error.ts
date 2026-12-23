import type { AiRuntimeProvider } from "../../core/types";

/** The task's AI account needs reconnecting and no other account can stand in. */
export class AiConnectionUnavailableError extends Error {
  readonly code = "connection_unavailable";

  constructor(
    message: string,
    readonly provider: AiRuntimeProvider,
    readonly connectionId?: string,
  ) {
    super(message);
    this.name = "AiConnectionUnavailableError";
  }
}
