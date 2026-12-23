import {
  getMemexActionPath,
  isMemexActionRun,
} from "@app/common/features/core/utils/agent-actions/agent-action-tree";
import { MCP_BACKEND_TARGET } from "./mcp-backend-actions";

const APP_TOOL_NAMES = ["open_memex", "search_memex_mentions"];

/** The scope of the action that a call runs. Undefined when it runs none. */
function getRunScope(
  toolName: unknown,
  args: { path?: unknown; input?: unknown },
): string | undefined {
  if (APP_TOOL_NAMES.includes(toolName as string)) {
    return "api:read";
  }
  return MCP_BACKEND_TARGET.actions.find((action) =>
    isMemexActionRun(toolName, args, action),
  )?.requiredScopes[0];
}

/**
 * The first call of a request that runs an action. Listing and details are
 * free, and a batch can start with them.
 */
export function getChargedMcpToolCall(
  parsedBody: unknown,
): { toolName: string; requiredScope: string } | undefined {
  const requests = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
  for (const request of requests) {
    if (request?.method !== "tools/call") continue;
    const toolName = request.params?.name;
    const args = request.params?.arguments ?? {};
    const requiredScope = getRunScope(toolName, args);
    // Buying credits must work when the balance is empty.
    const isCheckout =
      toolName === "write" && getMemexActionPath(args) === "billing.checkout";
    if (requiredScope && !isCheckout) {
      return { toolName, requiredScope };
    }
  }
  return undefined;
}
