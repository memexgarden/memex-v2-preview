import { z } from "zod";
import type {
  MemexActionDefinition,
  MemexActionSurface,
  MemexMcpToolName,
} from "@app/common/features/agent-actions/types";
import { getMemexActionApprovalMode } from "./agent-action-discovery";
import {
  MEMEX_ACTION_SECTIONS,
  MEMEX_ACTION_TREE_ENTRIES,
  type MemexActionInputFields,
  type MemexActionSectionId,
} from "./agent-action-tree-entries";

/** The actions one caller may see, and as whom. */
export interface MemexActionTreeView {
  actions: readonly MemexActionDefinition[];
  /** Hides actions without their scope. Omit when scopes are not enforced. */
  grantedScopes?: readonly string[];
  /** "agent" marks the actions that an agent run cannot give approval for. */
  surface: MemexActionSurface;
}

type MemexActionTreeResult =
  | { kind: "answer"; answer: Record<string, unknown> }
  | {
      kind: "run";
      action: MemexActionDefinition;
      input: Record<string, unknown>;
    };

/** The caller can correct this. The message already holds the action's details. */
export class MemexActionInputError extends Error {
  readonly httpStatus = 400;
}

export function getMemexActionSectionId(actionId: string): string {
  return actionId.slice(0, actionId.lastIndexOf("."));
}

export function getMemexActionSection(actionId: string) {
  const id = getMemexActionSectionId(actionId) as MemexActionSectionId;
  return { id, ...MEMEX_ACTION_SECTIONS[id] };
}

/** The path that a read or write call names. Undefined means the root. */
export function getMemexActionPath(args: {
  path?: unknown;
}): string | undefined {
  return typeof args.path === "string"
    ? args.path.trim() || undefined
    : undefined;
}

export function hasMemexActionScopes(
  action: MemexActionDefinition,
  grantedScopes: readonly string[] | undefined,
): boolean {
  return (
    grantedScopes == null ||
    action.requiredScopes.every((scope) => grantedScopes.includes(scope))
  );
}

function formatInputFields(fields: MemexActionInputFields): string {
  const parts = Object.entries(fields).map(
    ([name, type]) => `${name}: ${type}`,
  );
  return parts.length > 0 ? `{ ${parts.join(", ")} }` : "{}";
}

export function toMemexActionTreeItem(
  action: MemexActionDefinition,
  surface: MemexActionSurface,
) {
  const { use, input } = MEMEX_ACTION_TREE_ENTRIES[action.id];
  return {
    path: action.id,
    tool: action.api.mcpToolName,
    use,
    input: formatInputFields(input),
    ...(getMemexActionApprovalMode(action, surface) === "required"
      ? { approval: "required" }
      : {}),
  };
}

export function listMemexActionSections(view: MemexActionTreeView) {
  const visibleIds = new Set(
    view.actions
      .filter((action) => hasMemexActionScopes(action, view.grantedScopes))
      .map((action) => getMemexActionSectionId(action.id)),
  );
  return Object.entries(MEMEX_ACTION_SECTIONS).flatMap(
    ([path, { description }]) =>
      visibleIds.has(path) ? [{ path, description }] : [],
  );
}

function getMemexActionDetails(
  action: MemexActionDefinition,
  surface: MemexActionSurface,
) {
  const parameters = Object.entries(action.inputSchema ?? {}).map(
    ([name, schema]) => [name, schema.description ?? ""],
  );
  return {
    ...toMemexActionTreeItem(action, surface),
    description: action.description,
    inputNotes: action.inputSummaryBySurface?.mcp ?? action.inputSummary,
    ...(parameters.length > 0
      ? { parameters: Object.fromEntries(parameters) }
      : {}),
    ...(action.outputDescription ? { returns: action.outputDescription } : {}),
    run: `Call ${action.api.mcpToolName} with this path and an input object. Use {} when it needs no input.`,
  };
}

/** Adds the details that a caller needs to correct its input. */
export function createMemexActionInputError(
  message: string,
  action: MemexActionDefinition,
  surface: MemexActionSurface,
): MemexActionInputError {
  return new MemexActionInputError(
    `${message}\n\nDetails of ${action.id}:\n${JSON.stringify(getMemexActionDetails(action, surface))}`,
  );
}

function matchesFieldType(value: unknown, type: string): boolean {
  switch (type) {
    case "string":
    case "number":
    case "boolean":
      return typeof value === type;
    case "string[]":
      return (
        Array.isArray(value) && value.every((item) => typeof item === "string")
      );
    default:
      return true;
  }
}

function getInputProblem(
  action: MemexActionDefinition,
  input: Record<string, unknown>,
): string | undefined {
  if (action.inputSchema) {
    const result = z.object(action.inputSchema).safeParse(input);
    return result.success
      ? undefined
      : result.error.issues
          .map(({ path, message }) => `${path.join(".")}: ${message}`)
          .join("; ");
  }
  const problems = Object.entries(
    MEMEX_ACTION_TREE_ENTRIES[action.id].input,
  ).flatMap(([field, type]) => {
    const name = field.replace(/\?$/, "");
    // Search results call the same ID contentEntityId, and the actions accept it.
    const value =
      input[name] ?? (name === "contentId" ? input.contentEntityId : undefined);
    if (value == null) {
      return field === name ? [`${name} is required`] : [];
    }
    return matchesFieldType(value, type) ? [] : [`${name} must be ${type}`];
  });
  return problems.length > 0 ? problems.join("; ") : undefined;
}

export function requireMemexActionInput(
  action: MemexActionDefinition,
  input: Record<string, unknown>,
  surface: MemexActionSurface,
): void {
  const problem = getInputProblem(action, input);
  if (problem) {
    throw createMemexActionInputError(
      `Wrong input for ${action.id}: ${problem}`,
      action,
      surface,
    );
  }
}

/**
 * Answers a read or write call that only looks around, or returns the action
 * to run. Both tools show the whole tree, so that looking around never needs
 * the permission of the write tool. Running through the wrong tool is refused
 * by the compiled target.
 */
export function resolveMemexActionCall(
  args: { path?: unknown; input?: unknown },
  view: MemexActionTreeView,
): MemexActionTreeResult {
  const path = getMemexActionPath(args);
  const hasInput = args.input !== undefined;
  const sections = listMemexActionSections(view);
  if (path === undefined) {
    if (hasInput) {
      throw new Error(
        "input needs the path of an action. Send no input to list the sections.",
      );
    }
    return {
      kind: "answer",
      answer: {
        sections,
        next: "Call again with a section path to list its actions.",
      },
    };
  }

  const action = view.actions.find((candidate) => candidate.id === path);
  if (action) {
    const missingScope = action.requiredScopes.find(
      (scope) =>
        view.grantedScopes != null && !view.grantedScopes.includes(scope),
    );
    if (missingScope) {
      throw new Error(
        `Connector token is missing required scope: ${missingScope}`,
      );
    }
    if (!hasInput) {
      return {
        kind: "answer",
        answer: getMemexActionDetails(action, view.surface),
      };
    }
    if (
      args.input === null ||
      typeof args.input !== "object" ||
      Array.isArray(args.input)
    ) {
      throw createMemexActionInputError(
        `Wrong input for ${action.id}: input must be an object`,
        action,
        view.surface,
      );
    }
    return {
      kind: "run",
      action,
      input: args.input as Record<string, unknown>,
    };
  }

  const section = sections.find((candidate) => candidate.path === path);
  if (!section) {
    throw new Error(
      `No Memex section or action "${path}" is available. Sections: ${sections.map((candidate) => candidate.path).join(", ")}`,
    );
  }
  const actions = view.actions
    .filter(
      (candidate) =>
        getMemexActionSectionId(candidate.id) === path &&
        hasMemexActionScopes(candidate, view.grantedScopes),
    )
    .map((candidate) => toMemexActionTreeItem(candidate, view.surface));
  if (hasInput) {
    throw new Error(
      `"${path}" is a section. Send input with one of its actions: ${actions.map((item) => item.path).join(", ")}`,
    );
  }
  return {
    kind: "answer",
    answer: {
      section: path,
      actions,
      next: "Call the tool of an action with its path and an input object to run it, or with only its path for details.",
    },
  };
}

/** Whether a call runs an action, instead of listing or being refused at once. */
export function isMemexActionRun(
  toolName: unknown,
  args: { path?: unknown; input?: unknown },
  action: MemexActionDefinition,
): toolName is MemexMcpToolName {
  return (
    toolName === action.api.mcpToolName &&
    getMemexActionPath(args) === action.id &&
    args.input !== undefined
  );
}
