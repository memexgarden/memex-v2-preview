import type { ServerResponse } from "node:http";
import { writeJson } from "../../core/utils/http";
import { corsHeaders } from "../../core/utils/request-headers";
import { ExecutionAlreadyTerminalError } from "../../core/utils/execution-state-errors";
import { AiConnectionUnavailableError } from "../utils/ai-connection-unavailable-error";
import { ExecutionCapacityError } from "../utils/execution-capacity";

/**
 * Answers a request that failed because its task cannot run now. Returns
 * false for another error.
 */
export function writeExecutionError(
  response: ServerResponse,
  error: unknown,
): boolean {
  if (error instanceof AiConnectionUnavailableError) {
    writeJson(
      response,
      400,
      {
        error: error.message,
        code: error.code,
        provider: error.provider,
        connectionId: error.connectionId,
      },
      corsHeaders(),
    );
    return true;
  }
  if (error instanceof ExecutionCapacityError) {
    writeJson(
      response,
      429,
      { error: error.message, code: "execution_capacity_full" },
      {
        ...corsHeaders(),
        "Retry-After": String(error.retryAfterSeconds),
      },
    );
    return true;
  }
  if (error instanceof ExecutionAlreadyTerminalError) {
    writeJson(
      response,
      400,
      { error: error.message, code: error.code },
      corsHeaders(),
    );
    return true;
  }
  return false;
}
