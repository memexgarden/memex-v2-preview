import { z } from "zod";
import type {
  MemexActionDefinition,
  MemexMcpToolDefinition,
  MemexMcpToolName,
} from "@app/common/features/agent-actions/types";
import {
  hasMemexActionScopes,
  listMemexActionSections,
  toMemexActionTreeItem,
  type MemexActionTreeView,
} from "./agent-action-tree";
import { MEMEX_COMMON_ACTION_IDS } from "./agent-action-tree-entries";

const PATH_DESCRIPTION =
  "A section such as library, or an action such as library.search. Omit it to list the sections.";
const INPUT_DESCRIPTION =
  "The input object of the action. Send it to run the action, {} when it needs none. Omit it to see the action's details.";

const TOOL_TEXT = {
  read: {
    title: "Read Memex data",
    summary:
      "Search and read what the user saved in Memex. Runs only actions that do not save, change, share or delete.",
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  write: {
    title: "Change Memex data",
    summary:
      "Save, change, share or delete in Memex, or run an action that costs credits. An agent run cannot run an action with approval: required; tell the user to do it in Memex.",
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
} as const satisfies Record<
  MemexMcpToolName,
  Pick<MemexMcpToolDefinition, "title" | "annotations"> & { summary: string }
>;

function describeTool(
  name: MemexMcpToolName,
  view: MemexActionTreeView,
  runnable: readonly MemexActionDefinition[],
): string {
  const common = MEMEX_COMMON_ACTION_IDS.flatMap((id) => {
    const action = runnable.find((candidate) => candidate.id === id);
    if (!action) return [];
    const item = toMemexActionTreeItem(action, view.surface);
    return item.approval ? [] : [`- ${id} ${item.input}: ${item.use}`];
  });
  return [
    TOOL_TEXT[name].summary,
    "Send path and input to run an action in one call. Send only the path of an action for its details, only the path of a section for its actions, or nothing for the sections. Look around with read; it also lists the write actions.",
    `Sections:\n${listMemexActionSections(view)
      .map(({ path, description }) => `- ${path}: ${description}`)
      .join("\n")}`,
    ...(common.length > 0 ? [`Common:\n${common.join("\n")}`] : []),
  ].join("\n\n");
}

/** The tools of one caller. A tool without an action to run is left out. */
export function buildMemexMcpTools(
  view: MemexActionTreeView,
): MemexMcpToolDefinition[] {
  return (["read", "write"] as const).flatMap((name) => {
    const runnable = view.actions.filter(
      (action) =>
        action.api.mcpToolName === name &&
        hasMemexActionScopes(action, view.grantedScopes),
    );
    if (runnable.length === 0) return [];
    const { title, annotations } = TOOL_TEXT[name];
    return [
      {
        name,
        title,
        description: describeTool(name, view, runnable),
        annotations,
        inputSchema: {
          path: z.string().optional().describe(PATH_DESCRIPTION),
          input: z.record(z.unknown()).optional().describe(INPUT_DESCRIPTION),
        },
        jsonSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: PATH_DESCRIPTION },
            input: {
              type: "object",
              description: INPUT_DESCRIPTION,
              additionalProperties: true,
            },
          },
          additionalProperties: false,
        },
      },
    ];
  });
}
