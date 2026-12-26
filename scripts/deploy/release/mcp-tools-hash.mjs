/* oxlint-disable no-console */
/* global console, process */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MCP_TOOLS_HASH_SCHEMA_VERSION = 1;

// Every source file that defines the hosted MCP server's exposed tools, input
// schemas, resources, server info, instructions, or action-discovery contract.
export const MCP_TOOL_DEFINITION_PATHS = Object.freeze([
  "common/src/features/core/utils/agent-actions/agent-action-catalog-secondary.ts",
  "common/src/features/core/utils/agent-actions/agent-action-catalog.ts",
  "common/src/features/core/utils/agent-actions/agent-action-compiler.ts",
  "common/src/features/core/utils/agent-actions/agent-action-mcp-runtime-tools.ts",
  "common/src/features/core/utils/agent-actions/agent-action-mcp-tools.ts",
  "common/src/features/core/utils/agent-actions/agent-action-tree-entries.ts",
  "common/src/features/core/utils/agent-actions/agent-action-tree.ts",
  "common/src/features/agent-actions/utils/mcp-server-info.ts",
  "common/src/features/core/utils/agent-actions/agent-action-mcp-schemas.ts",
  "server/src/features/mcp-server/utils/constants.ts",
  "server/src/features/mcp-server/logic/mcp-server-logic.ts",
  "server/src/features/mcp-server/utils/mcp-backend-actions.ts",
  "server/src/features/mcp-server/utils/memex-app-html.ts",
  "server/src/features/mcp-server/utils/memex-app-logo.ts",
  "server/src/features/mcp-server/utils/register-memex-app.ts",
  "server/src/features/mcp-server/utils/register-tools-from-catalog.ts",
]);

const defaultRepoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

function readFileAtRef(repoRoot, ref, relativePath) {
  try {
    return execFileSync("git", ["show", `${ref}:${relativePath}`], {
      cwd: repoRoot,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    throw new Error(
      `Missing MCP tool definition file ${relativePath} at ref ${ref}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** @param {{ repoRoot?: string, ref?: string | null }} [options] */
export async function computeMcpToolsHash({
  repoRoot = defaultRepoRoot,
  ref = null,
} = {}) {
  const resolvedRef = ref
    ? execFileSync("git", ["rev-parse", "--verify", ref], {
        cwd: repoRoot,
        encoding: "utf8",
      }).trim()
    : null;

  const overall = createHash("sha256");
  overall.update(`schema=${MCP_TOOLS_HASH_SCHEMA_VERSION}\0`);

  const files = [];
  for (const relativePath of MCP_TOOL_DEFINITION_PATHS) {
    const content = resolvedRef
      ? readFileAtRef(repoRoot, resolvedRef, relativePath)
      : await readFile(path.join(repoRoot, relativePath));
    const fileSha256 = createHash("sha256").update(content).digest("hex");
    overall.update(`${relativePath}\0${fileSha256}\0`);
    files.push({ path: relativePath, sha256: fileSha256 });
  }

  return {
    schemaVersion: MCP_TOOLS_HASH_SCHEMA_VERSION,
    ref: resolvedRef,
    hash: overall.digest("hex"),
    files,
  };
}

export function parseArgs(argv) {
  const args = { ref: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--ref") {
      args.ref = argv[++index] ?? null;
      if (!args.ref) {
        throw new Error("--ref requires a git ref argument");
      }
    } else if (flag === "--json") {
      args.json = true;
    } else {
      throw new Error(`Unknown argument: ${flag}`);
    }
  }
  return args;
}

const isEntrypoint =
  process.argv[1] != null &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const { ref, json } = parseArgs(process.argv.slice(2));
  const result = await computeMcpToolsHash({ ref });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    process.stdout.write(`${result.hash}\n`);
  }
}
