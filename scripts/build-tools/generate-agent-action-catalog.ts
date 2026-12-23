import { writeFile } from "node:fs/promises";
import { format } from "prettier";
import { MEMEX_ACTION_CATALOG } from "../../common/src/features/core/utils/agent-actions/agent-action-catalog";

import {
  getMemexActionSection,
  getMemexActionSectionId,
} from "../../common/src/features/core/utils/agent-actions/agent-action-tree";
import { MEMEX_ACTION_TREE_ENTRIES } from "../../common/src/features/core/utils/agent-actions/agent-action-tree-entries";

const outputPath = new URL(
  "../../docs/for-agents/action-catalog.mdx",
  import.meta.url,
);

function formatApproval(
  approval: (typeof MEMEX_ACTION_CATALOG)[number]["approval"],
): string {
  if (typeof approval === "string") return approval;

  return Object.entries(approval)
    .map(([surface, mode]) => `${surface}: ${mode}`)
    .join("<br />");
}

// A bare | inside a cell would start a new column.
const escapeCell = (text: string) => text.replaceAll("|", "\\|");

const formatRow = (action: (typeof MEMEX_ACTION_CATALOG)[number]) =>
  `| \`${action.id}\` | ${escapeCell(action.title)} | ${escapeCell(action.inputSummary)} | \`${action.api.mcpToolName}\` | ${MEMEX_ACTION_TREE_ENTRIES[action.id].external ? "yes" : "no"} | ${action.effect} | ${formatApproval(action.approval)} |`;

// One table per action group: Prettier pads every row of a table to its widest
// cell, so one long row in a single table grows the whole page.
const actionGroups = new Map<
  string,
  Array<(typeof MEMEX_ACTION_CATALOG)[number]>
>();
for (const action of MEMEX_ACTION_CATALOG) {
  const group = getMemexActionSectionId(action.id);
  actionGroups.set(group, [...(actionGroups.get(group) ?? []), action]);
}
const actionTables = [...actionGroups]
  .map(
    ([group, actions]) => `### ${group}

${getMemexActionSection(actions[0].id).description}

| Path | Purpose | Input | Tool | MCP clients | Effect | Approval |
| --- | --- | --- | --- | --- | --- | --- |
${actions.map(formatRow).join("\n")}`,
  )
  .join("\n\n");

const contents = `---
title: 'Action catalog'
description: 'The Memex actions, their paths and their inputs'
icon: 'list-check'
---

Memex actions have one shared contract across the in-product agent, MCP, and API documentation. The contract records an action’s path, purpose, required scope, effect level, and approval requirement. The path is also the action ID in the REST API.

The \`read\` and \`write\` tools of the MCP server take their descriptions, sections, and actions from this catalogue. Do not add per-tool registrations to the MCP server bootstrap.

Do not assume a listed capability is available to every connected agent. The server resolves the caller’s scopes before listing actions, and it remains the authorization authority when an action is invoked.

## Look around, then run

Call \`read\` with no arguments for the sections, with the path of a section for its actions, and with the path of an action for its details. Send \`input\` as well to run the action with the tool that the table names. If you know the path, one call is enough. Clients other than the Memex agent can use only the actions with "yes" under "MCP clients", and the \`sharing\` section needs the matching feature flag.

\`\`\`json
{
    "jsonrpc": "2.0",
    "id": "list-1",
    "method": "tools/call",
    "params": {
        "name": "read",
        "arguments": {
            "path": "library"
        }
    }
}
\`\`\`

REST clients can make the equivalent authenticated request to \`POST https://memex.garden/api/actions/discover\` with \`{ "request": "..." }\` and run an action with \`POST /execute-action\`. Its cards use the API binding and report the scope required for invocation.

## Current actions

${actionTables}

## Execution policy

- Read actions execute directly when the connection has \`api:read\`.
- Write and external actions require \`api:write\`; their action contract also marks whether the Memex agent must create an in-product approval proposal.
- The catalogue helps an agent choose tools. It never grants permission and does not replace server-side authorization.

The in-product agent uses the same two tools. It cannot run an action that needs approval.
`;

await writeFile(
  outputPath,
  await format(contents, { filepath: outputPath.pathname }),
);
