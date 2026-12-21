/* oxlint-disable no-console */
/* global console, process */

import { access, readFile } from "node:fs/promises";
import path from "node:path";

const PRODUCTION_MCP_URL = "https://memex.garden/api/mcp";

function parseArgs(argv) {
  const args = { target: null, dir: null, repo: null, version: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--target") args.target = argv[++index] ?? null;
    else if (flag === "--dir") args.dir = argv[++index] ?? null;
    else if (flag === "--repo") args.repo = argv[++index] ?? null;
    else if (flag === "--version") args.version = argv[++index] ?? null;
    else throw new Error(`Unknown argument: ${flag}`);
  }
  if (!args.target || !args.dir || !args.repo || !args.version) {
    throw new Error(
      "Usage: validate-agent-plugin-release.mjs --target <id> --dir <path> --repo <owner/repo> --version <semver>",
    );
  }
  return args;
}

async function assertFilesExist(root, files) {
  for (const file of files) {
    await access(path.join(root, file));
  }
}

async function assertHostedOAuthMcp(mcpPath, label) {
  const mcp = JSON.parse(await readFile(mcpPath, "utf8"));
  const servers = mcp.mcpServers ?? {};
  const memex = servers.memex;
  const hasAuthHeader = Object.keys(memex?.headers ?? {}).some(
    (name) => name.toLowerCase() === "authorization",
  );
  if (
    Object.keys(servers).length !== 1 ||
    memex?.type !== "http" ||
    memex?.url !== PRODUCTION_MCP_URL ||
    hasAuthHeader
  ) {
    throw new Error(
      `${label} release must use only the hosted production Memex MCP with native OAuth`,
    );
  }
}

async function validateClaude({ dir, repo, version }) {
  await assertFilesExist(dir, [
    "README.md",
    "LICENSE",
    ".claude-plugin/icon.webp",
    ".claude-plugin/marketplace.json",
    ".claude-plugin/plugin.json",
    ".mcp.json",
    "skills/memex-agent-skill/SKILL.md",
  ]);
  const marketplace = JSON.parse(
    await readFile(path.join(dir, ".claude-plugin/marketplace.json"), "utf8"),
  );
  const manifest = JSON.parse(
    await readFile(path.join(dir, ".claude-plugin/plugin.json"), "utf8"),
  );
  const entry = marketplace.plugins?.find(
    (candidate) => candidate.name === manifest.name,
  );
  if (
    marketplace.name !== "memex-plugins" ||
    entry?.source !== "./" ||
    entry.version !== manifest.version
  ) {
    throw new Error(
      "Claude marketplace must resolve the released plugin at the repository root",
    );
  }
  if (
    manifest.version !== version ||
    manifest.repository !== `https://github.com/${repo}`
  ) {
    throw new Error(
      `Claude release manifest (${manifest.version}, ${manifest.repository}) does not match expected ${version} / https://github.com/${repo}`,
    );
  }
  await assertHostedOAuthMcp(path.join(dir, ".mcp.json"), "Claude");
}

async function validateChatgpt({ dir, repo, version }) {
  await assertFilesExist(dir, [
    "README.md",
    "LICENSE",
    "memex-chatgpt.zip",
    ".agents/plugins/marketplace.json",
    "memex-chatgpt/.codex-plugin/plugin.json",
    "memex-chatgpt/.mcp.json",
    "memex-chatgpt/skills/memex-agent-skill/SKILL.md",
  ]);
  const manifest = JSON.parse(
    await readFile(
      path.join(dir, "memex-chatgpt/.codex-plugin/plugin.json"),
      "utf8",
    ),
  );
  if (
    manifest.version !== version ||
    manifest.repository !== `https://github.com/${repo}`
  ) {
    throw new Error(
      `ChatGPT release manifest (${manifest.version}, ${manifest.repository}) does not match expected ${version} / https://github.com/${repo}`,
    );
  }
  await assertHostedOAuthMcp(
    path.join(dir, "memex-chatgpt/.mcp.json"),
    "ChatGPT",
  );
}

async function validateGrok({ dir, repo, version }) {
  await assertFilesExist(dir, [
    ".grok-plugin/plugin.json",
    ".claude-plugin/plugin.json",
    ".cursor-plugin/plugin.json",
    ".mcp.json",
    "README.md",
    "LICENSE",
    "memex-grok.zip",
    "skills/memex-agent-skill/SKILL.md",
  ]);
  const primaryRaw = await readFile(
    path.join(dir, ".grok-plugin/plugin.json"),
    "utf8",
  );
  const manifest = JSON.parse(primaryRaw);
  if (
    manifest.name !== "memex-grok" ||
    manifest.version !== version ||
    manifest.repository !== `https://github.com/${repo}`
  ) {
    throw new Error(
      `Grok release manifest (${manifest.name}, ${manifest.version}, ${manifest.repository}) does not match expected memex-grok / ${version} / https://github.com/${repo}`,
    );
  }
  for (const mirror of [
    ".claude-plugin/plugin.json",
    ".cursor-plugin/plugin.json",
  ]) {
    const mirrorRaw = await readFile(path.join(dir, mirror), "utf8");
    if (mirrorRaw !== primaryRaw) {
      throw new Error(
        `Grok manifest mirror ${mirror} drifted from .grok-plugin/plugin.json`,
      );
    }
  }
  await assertHostedOAuthMcp(path.join(dir, ".mcp.json"), "Grok");
}

const args = parseArgs(process.argv.slice(2));
if (args.target === "plugin-claude") {
  await validateClaude(args);
} else if (args.target === "plugin-chatgpt") {
  await validateChatgpt(args);
} else if (args.target === "plugin-grok") {
  await validateGrok(args);
} else {
  throw new Error(`Unsupported plugin release target: ${args.target}`);
}
console.log(`Validated ${args.target} release repo for version ${args.version}.`);
