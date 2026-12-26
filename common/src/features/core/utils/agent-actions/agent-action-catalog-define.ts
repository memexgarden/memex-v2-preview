import type { MemexActionDefinition } from "@app/common/features/agent-actions/types";

const CANONICAL_ACTION_API = {
  rest: { method: "POST", path: "/execute-action" },
} as const;

/**
 * For actions that send data out, delete, or spend money. A runtime agent cannot
 * run these; OAuth and API callers act under their host's own confirmation.
 */
export const AGENT_APPROVAL_REQUIRED = {
  agent: "required",
  mcp: "none",
  api: "none",
} as const;

const getToolName = (effect: MemexActionDefinition["effect"]) =>
  effect === "read" ? "read" : "write";

export function defineAction(
  action: Omit<MemexActionDefinition, "api">,
): MemexActionDefinition {
  return {
    ...action,
    api: { ...CANONICAL_ACTION_API, mcpToolName: getToolName(action.effect) },
  };
}

export function defineHeadlessAction(
  action: Omit<MemexActionDefinition, "api" | "bindings">,
): MemexActionDefinition {
  const toolName = getToolName(action.effect);
  return defineAction({
    ...action,
    bindings: {
      agent: toolName,
      mcp: toolName,
      api: "execute-action",
    },
  });
}
