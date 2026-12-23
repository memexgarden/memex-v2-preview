import { isMemexActionRun } from "@app/common/features/core/utils/agent-actions/agent-action-tree";
import { MCP_BACKEND_TARGET } from "./mcp-backend-actions";

type IsReadAction = (actionId: string) => boolean;

function isReadMessage(message: unknown, isReadAction: IsReadAction): boolean {
  const { method, params } = (message ?? {}) as {
    method?: unknown;
    params?: { name?: unknown; arguments?: Record<string, unknown> };
  };
  if (method !== "tools/call") return true;
  switch (params?.name) {
    case "search_memex_mentions":
      return true;
    case "read": {
      // Listing and details run no action, so they save nothing.
      const args = params.arguments ?? {};
      return !MCP_BACKEND_TARGET.actions.some(
        (action) =>
          isMemexActionRun("read", args, action) && !isReadAction(action.id),
      );
    }
    default:
      return false;
  }
}

/** True when no message of the request can save data, so its caller may release it. */
export function isMcpReadRequest(
  parsedBody: unknown,
  isReadAction: IsReadAction,
): boolean {
  return Array.isArray(parsedBody)
    ? parsedBody.every((message) => isReadMessage(message, isReadAction))
    : isReadMessage(parsedBody, isReadAction);
}
