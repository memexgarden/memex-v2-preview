import { writeFile } from 'node:fs/promises'
import { format } from 'prettier'
import { MEMEX_ACTION_CATALOG } from '../../common/src/features/agent-actions/catalog'

const outputPath = new URL(
    '../../docs/for-agents/action-catalog.mdx',
    import.meta.url,
)

function formatBindings(
    bindings: (typeof MEMEX_ACTION_CATALOG)[number]['bindings'],
): string {
    return Object.entries(bindings)
        .map(([surface, name]) => `${surface}: \`${name}\``)
        .join('<br />')
}

function formatApproval(
    approval: (typeof MEMEX_ACTION_CATALOG)[number]['approval'],
): string {
    if (typeof approval === 'string') return approval

    return Object.entries(approval)
        .map(([surface, mode]) => `${surface}: ${mode}`)
        .join('<br />')
}

// A bare | inside a cell would start a new column.
const escapeCell = (text: string) => text.replaceAll('|', '\\|')

const formatRow = (action: (typeof MEMEX_ACTION_CATALOG)[number]) =>
    `| \`${action.id}\` | ${escapeCell(action.title)} | ${escapeCell(action.inputSummary)} | ${formatBindings(action.bindings)} | ${action.effect} | ${formatApproval(action.approval)} |`

// One table per action group: Prettier pads every row of a table to its widest
// cell, so one long row in a single table grows the whole page.
const actionGroups = new Map<
    string,
    Array<(typeof MEMEX_ACTION_CATALOG)[number]>
>()
for (const action of MEMEX_ACTION_CATALOG) {
    const group = action.id.split('.')[0] ?? action.id
    actionGroups.set(group, [...(actionGroups.get(group) ?? []), action])
}
const actionTables = [...actionGroups]
    .map(
        ([group, actions]) => `### ${group}

| Action ID | Purpose | Input | Runtime binding | Effect | Approval |
| --- | --- | --- | --- | --- | --- |
${actions.map(formatRow).join('\n')}`,
    )
    .join('\n\n')

const contents = `---
title: 'Action catalog'
description: 'Discover the permitted Memex actions for a user request'
icon: 'list-check'
---

Memex actions have one shared contract across the in-product agent, MCP, and API documentation. The contract records an action’s stable ID, compact purpose, required scope, effect level, approval requirement, and runtime bindings.

The MCP server derives its complete tool manifest from this catalogue. Named compatibility tools take their names, descriptions, input schemas, ordering, scopes, and canonical action IDs from the matching catalogue entry; backend runtime adapters provide only dependency-bound execution and response shaping. Do not add per-tool registrations to the MCP server bootstrap.

Do not assume a listed capability is available to every connected agent. The server resolves the caller’s scopes before returning actions, and it remains the authorization authority when an action is invoked.

## Discover only what is relevant

External MCP clients call \`discover_actions\` with no input to list the purposes open to the user, then call it again with one \`purpose\` to get its action cards. Agent threads, agent runs, settings, themes, and profile actions are not available to them, and the \`sharing\` purpose needs the matching feature flag.

\`\`\`json
{
    "jsonrpc": "2.0",
    "id": "discover-1",
    "method": "tools/call",
    "params": {
        "name": "discover_actions",
        "arguments": {
            "purpose": "search_library"
        }
    }
}
\`\`\`

REST clients can make the equivalent authenticated request to \`POST https://memex.garden/api/actions/discover\` with \`{ "request": "..." }\`. Its cards use the API binding and report the scope required for invocation.

## Current actions

${actionTables}

## Execution policy

- Read actions execute directly when the connection has \`api:read\`.
- Write and external actions require \`api:write\`; their action contract also marks whether the Memex agent must create an in-product approval proposal.
- The catalogue helps an agent choose tools. It never grants permission and does not replace server-side authorization.

The in-product agent uses the same catalogue before each run to register only the small set of typed tools relevant to its workflow and request. This keeps normal chat turns from carrying unrelated tool schemas.
`

await writeFile(
    outputPath,
    await format(contents, { filepath: outputPath.pathname }),
)
