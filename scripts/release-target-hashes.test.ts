import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { computeReleaseTargetHashes } from "./deploy/release/target-hashes.mjs";
import {
  HOSTED_TARGET_IDS,
  RELEASE_TARGET_IDS,
} from "./deploy/release/targets.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

function git(args: string[], options: { input?: string; env?: object } = {}) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    input: options.input,
    env: { ...process.env, ...options.env },
  }).trim();
}

function commitChanging(file: string, scratch: string): string {
  const blob = git(["hash-object", "-w", "--stdin"], {
    input: `${git(["show", `HEAD:${file}`])}\n// release-hash-test\n`,
  });
  const index = { GIT_INDEX_FILE: path.join(scratch, `index-${blob}`) };
  git(["read-tree", "HEAD"], { env: index });
  git(["update-index", "--cacheinfo", `100644,${blob},${file}`], {
    env: index,
  });
  const tree = git(["write-tree"], { env: index });
  return git(["commit-tree", tree, "-p", "HEAD", "-m", `Change ${file}`], {
    env: {
      GIT_AUTHOR_NAME: "Person",
      GIT_AUTHOR_EMAIL: "person@example.test",
      GIT_COMMITTER_NAME: "Person",
      GIT_COMMITTER_EMAIL: "person@example.test",
    },
  });
}

test("computes hashes for every contract target and isolates changes per target", async (t) => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), "release-hashes-test-"));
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

  const base = await computeReleaseTargetHashes({ repoRoot, ref: "HEAD" });
  assert.deepEqual(Object.keys(base).sort(), [...RELEASE_TARGET_IDS].sort());
  for (const targetId of RELEASE_TARGET_IDS) {
    assert.match(base[targetId], /^[0-9a-f]{40,64}$/, `hash for ${targetId}`);
  }

  // Unrelated root doc change must keep every target hash identical.
  const unrelatedCommit = commitChanging("README.md", scratch);
  const unrelatedHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: unrelatedCommit,
  });
  assert.deepEqual(unrelatedHashes, base);

  // Agent instructions next to shipped source never start a release.
  for (const file of [
    "client/src/features/dashboard/AGENTS.md",
    "common/src/features/feature-flags/AGENTS.md",
    "server/src/features/AGENTS.md",
  ]) {
    assert.deepEqual(
      await computeReleaseTargetHashes({
        repoRoot,
        ref: commitChanging(file, scratch),
      }),
      base,
      file,
    );
  }

  // SDK source change affects only sdk.
  const sdkHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging("client/touchpoints/sdk/index.ts", scratch),
  });
  assert.notEqual(sdkHashes.sdk, base.sdk);
  assert.equal(sdkHashes.extension, base.extension);
  assert.equal(sdkHashes.obsidian, base.obsidian);
  assert.equal(sdkHashes["plugin-claude"], base["plugin-claude"]);
  for (const targetId of HOSTED_TARGET_IDS) {
    assert.equal(sdkHashes[targetId], base[targetId], `sdk -> ${targetId}`);
  }

  // Obsidian source change affects only obsidian.
  const obsidianHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging("client/touchpoints/obsidian/main.tsx", scratch),
  });
  assert.notEqual(obsidianHashes.obsidian, base.obsidian);
  assert.equal(obsidianHashes.sdk, base.sdk);
  assert.equal(obsidianHashes.extension, base.extension);
  for (const targetId of HOSTED_TARGET_IDS) {
    assert.equal(
      obsidianHashes[targetId],
      base[targetId],
      `obsidian -> ${targetId}`,
    );
  }

  // Extension source change affects only extension.
  const extensionHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging("client/touchpoints/extension/background.ts", scratch),
  });
  assert.notEqual(extensionHashes.extension, base.extension);
  assert.equal(extensionHashes.obsidian, base.obsidian);
  assert.equal(extensionHashes.sdk, base.sdk);
  for (const targetId of HOSTED_TARGET_IDS) {
    assert.equal(
      extensionHashes[targetId],
      base[targetId],
      `extension -> ${targetId}`,
    );
  }

  // Hosted web-only change affects web and does not touch edge, migrations, or any Railway service.
  const webHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging(
      "client/src/features/app-entry-points/utils/paths.ts",
      scratch,
    ),
  });
  assert.notEqual(webHashes.web, base.web);
  for (const targetId of HOSTED_TARGET_IDS) {
    if (targetId === "web") continue;
    assert.equal(webHashes[targetId], base[targetId], `web -> ${targetId}`);
  }

  // Edge router change affects only edge.
  const edgeHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging(
      "server/services/cloudflare/edge-router/src/server.ts",
      scratch,
    ),
  });
  assert.notEqual(edgeHashes.edge, base.edge);
  for (const targetId of HOSTED_TARGET_IDS) {
    if (targetId === "edge") continue;
    assert.equal(edgeHashes[targetId], base[targetId], `edge -> ${targetId}`);
  }

  // Auth service change affects only backend-auth (credential.mjs is shared, server.mjs is auth-only).
  const authHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging("server/services/railway/auth/server.mjs", scratch),
  });
  assert.notEqual(authHashes["backend-auth"], base["backend-auth"]);
  for (const targetId of HOSTED_TARGET_IDS) {
    if (targetId === "backend-auth") continue;
    assert.equal(authHashes[targetId], base[targetId], `auth -> ${targetId}`);
  }

  // Serverless-only function change affects only backend-functions-serverless.
  const serverlessFnHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging("server/functions/resolve-short-url/index.ts", scratch),
  });
  assert.notEqual(
    serverlessFnHashes["backend-functions-serverless"],
    base["backend-functions-serverless"],
  );
  for (const targetId of HOSTED_TARGET_IDS) {
    if (targetId === "backend-functions-serverless") continue;
    assert.equal(
      serverlessFnHashes[targetId],
      base[targetId],
      `serverless fn -> ${targetId}`,
    );
  }

  // Migration-only change affects only backend-migrations.
  const migrationHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging(
      "server/database/migrations/20261224120000_let_core_find_interrupted_work.sql",
      scratch,
    ),
  });
  assert.notEqual(
    migrationHashes["backend-migrations"],
    base["backend-migrations"],
  );
  for (const targetId of HOSTED_TARGET_IDS) {
    if (targetId === "backend-migrations") continue;
    assert.equal(
      migrationHashes[targetId],
      base[targetId],
      `migration -> ${targetId}`,
    );
  }

  // Claude plugin manifest change affects only plugin-claude (and web currently includes client/touchpoints/agent-plugins).
  const claudeHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging(
      "client/touchpoints/agent-plugins/claude/.claude-plugin/plugin.json",
      scratch,
    ),
  });
  assert.notEqual(claudeHashes["plugin-claude"], base["plugin-claude"]);
  assert.equal(claudeHashes["plugin-chatgpt"], base["plugin-chatgpt"]);
  assert.equal(claudeHashes["plugin-grok"], base["plugin-grok"]);
  assert.equal(claudeHashes.sdk, base.sdk);

  // Mobile JS change affects mobile-ota-* and not sdk/extension/obsidian/native.
  const mobileOtaHashes = await computeReleaseTargetHashes({
    repoRoot,
    ref: commitChanging("client/touchpoints/mobile/app/_layout.tsx", scratch),
  });
  assert.notEqual(mobileOtaHashes["mobile-ota-ios"], base["mobile-ota-ios"]);
  assert.notEqual(
    mobileOtaHashes["mobile-ota-android"],
    base["mobile-ota-android"],
  );
  assert.equal(mobileOtaHashes["mobile-native-ios"], base["mobile-native-ios"]);
  assert.equal(
    mobileOtaHashes["mobile-native-android"],
    base["mobile-native-android"],
  );
  assert.equal(mobileOtaHashes.sdk, base.sdk);
});
