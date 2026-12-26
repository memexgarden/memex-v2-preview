import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  computeMcpToolsHash,
  MCP_TOOL_DEFINITION_PATHS,
} from "./deploy/release/mcp-tools-hash.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const scriptPath = path.join(
  repoRoot,
  "scripts/deploy/release/mcp-tools-hash.mjs",
);

function git(
  args: string[],
  options: { input?: string; env?: Record<string, string | undefined> } = {},
) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    input: options.input,
    env: { ...process.env, ...options.env },
  }).trim();
}

function commitChanging(file: string, scratch: string): string {
  const blob = git(["hash-object", "-w", "--stdin"], {
    input: `${git(["show", `HEAD:${file}`])}\n// changed\n`,
  });
  const index = { GIT_INDEX_FILE: path.join(scratch, `index-${blob}`) };
  git(["read-tree", "HEAD"], { env: index });
  git(["update-index", "--cacheinfo", `100644,${blob},${file}`], {
    env: index,
  });
  const tree = git(["write-tree"], { env: index });
  return git(["commit-tree", tree, "-p", "HEAD", "-m", `Change ${file}`], {
    env: {
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.test",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.test",
    },
  });
}

test("MCP_TOOL_DEFINITION_PATHS covers every registerTool/registerResource file in mcp-server", () => {
  const files = git(["ls-files", "--", "server/src/features/mcp-server"])
    .split("\n")
    .filter((file) => /\.(?:[cm]?[jt]s)$/.test(file))
    .filter((file) => !/\.(?:test|spec)\./.test(file));

  const registeringFiles = files.filter((file) => {
    const source = readFileSync(path.join(repoRoot, file), "utf8");
    return /\.register(?:Tool|Resource)\s*\(/.test(source);
  });

  assert.ok(
    registeringFiles.length >= 2,
    "Expected at least two MCP registration files under server/src/features/mcp-server",
  );
  const covered = new Set<string>(MCP_TOOL_DEFINITION_PATHS);
  const missing = registeringFiles.filter((file) => !covered.has(file));
  assert.deepEqual(missing, []);
});

test("computeMcpToolsHash is deterministic and reacts only to MCP tool definition changes", async (t) => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), "mcp-tools-hash-"));
  const objects = path.join(
    git(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    "objects",
  );
  const saved = {
    GIT_OBJECT_DIRECTORY: process.env.GIT_OBJECT_DIRECTORY,
    GIT_ALTERNATE_OBJECT_DIRECTORIES:
      process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES,
  };
  process.env.GIT_OBJECT_DIRECTORY = scratch;
  process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES = objects;
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(scratch, { recursive: true, force: true });
  });

  const base = await computeMcpToolsHash({ repoRoot, ref: "HEAD" });
  const repeat = await computeMcpToolsHash({ repoRoot, ref: "HEAD" });
  assert.match(base.hash, /^[0-9a-f]{64}$/);
  assert.equal(base.hash, repeat.hash);
  assert.equal(base.files.length, MCP_TOOL_DEFINITION_PATHS.length);

  for (const file of [
    "server/src/features/mcp-server/utils/register-memex-app.ts",
    "common/src/features/core/utils/agent-actions/agent-action-tree-entries.ts",
  ]) {
    const changed = await computeMcpToolsHash({
      repoRoot,
      ref: commitChanging(file, scratch),
    });
    assert.notEqual(
      changed.hash,
      base.hash,
      `MCP tools hash ignored a change to ${file}`,
    );
  }

  const unrelated = await computeMcpToolsHash({
    repoRoot,
    ref: commitChanging("README.md", scratch),
  });
  assert.equal(
    unrelated.hash,
    base.hash,
    "MCP tools hash should ignore unrelated files",
  );
});

test("CLI prints raw hash by default and structured JSON with --json", () => {
  const raw = execFileSync(process.execPath, [scriptPath, "--ref", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  assert.match(raw, /^[0-9a-f]{64}$/);

  const parsed = JSON.parse(
    execFileSync(process.execPath, [scriptPath, "--ref", "HEAD", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
    }),
  );
  assert.equal(parsed.hash, raw);
  assert.equal(parsed.files.length, MCP_TOOL_DEFINITION_PATHS.length);
});
