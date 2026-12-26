import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  bumpMarketplaceSha,
  bumpXaiMarketplace,
  findMarketplaceEntry,
  normalizeGitHubRepo,
} from "./deploy/release/xai-marketplace-bump.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const scriptPath = path.join(
  repoRoot,
  "scripts/deploy/release/xai-marketplace-bump.mjs",
);

// Matches the real schema of xai-org/plugin-marketplace/.grok-plugin/marketplace.json.
const UNLISTED_MARKETPLACE = `{
  "name": "xai-official",
  "description": "Official xAI plugin marketplace",
  "owner": {
    "name": "xAI"
  },
  "plugins": [
    {
      "name": "vercel",
      "description": "Vercel deployment platform integration.",
      "category": "deployment",
      "source": {
        "source": "url",
        "url": "https://github.com/vercel/vercel-plugin.git",
        "sha": "795cefe50d009c9a466529f7c64ff79643d3c163"
      },
      "homepage": "https://github.com/vercel/vercel-plugin",
      "keywords": ["vercel"],
      "domains": ["vercel.com"]
    }
  ]
}
`;

const LISTED_MARKETPLACE = `{
  "name": "xai-official",
  "description": "Official xAI plugin marketplace",
  "owner": {
    "name": "xAI"
  },
  "plugins": [
    {
      "name": "vercel",
      "description": "Vercel deployment platform integration.",
      "category": "deployment",
      "source": {
        "source": "url",
        "url": "https://github.com/vercel/vercel-plugin.git",
        "sha": "795cefe50d009c9a466529f7c64ff79643d3c163"
      },
      "homepage": "https://github.com/vercel/vercel-plugin",
      "keywords": ["vercel"],
      "domains": ["vercel.com"]
    },
    {
      "name": "memex-grok",
      "description": "Connect Grok to the hosted Memex MCP.",
      "category": "productivity",
      "source": {
        "source": "url",
        "url": "https://github.com/memexgarden/memex-grok.git",
        "sha": "1111111111111111111111111111111111111111"
      },
      "homepage": "https://memex.garden",
      "keywords": ["memex"],
      "domains": ["memex.garden"]
    }
  ]
}
`;

const NEW_SHA = "2222222222222222222222222222222222222222";

test("normalizeGitHubRepo normalizes HTTPS, SSH, and owner/repo formats", () => {
  assert.equal(
    normalizeGitHubRepo("https://github.com/memexgarden/memex-grok.git"),
    "memexgarden/memex-grok",
  );
  assert.equal(
    normalizeGitHubRepo("https://github.com/MemexGarden/Memex-Grok/"),
    "memexgarden/memex-grok",
  );
  assert.equal(
    normalizeGitHubRepo("git@github.com:memexgarden/memex-grok.git"),
    "memexgarden/memex-grok",
  );
  assert.equal(
    normalizeGitHubRepo("memexgarden/memex-grok"),
    "memexgarden/memex-grok",
  );
  assert.equal(normalizeGitHubRepo("not-a-repo"), null);
});

test("bumpMarketplaceSha returns not_listed when our entry is absent", () => {
  const result = bumpMarketplaceSha(UNLISTED_MARKETPLACE, {
    pluginRepo: "memexgarden/memex-grok",
    sha: NEW_SHA,
  });
  assert.equal(result.status, "not_listed");
  assert.equal(
    findMarketplaceEntry(
      JSON.parse(UNLISTED_MARKETPLACE),
      "memexgarden/memex-grok",
    ),
    null,
  );
});

test("bumpMarketplaceSha returns up_to_date when SHA already matches", () => {
  const result = bumpMarketplaceSha(LISTED_MARKETPLACE, {
    pluginRepo: "memexgarden/memex-grok",
    sha: "1111111111111111111111111111111111111111",
  });
  assert.equal(result.status, "up_to_date");
  assert.equal(result.entryName, "memex-grok");
});

test("bumpMarketplaceSha updates only our entry sha and preserves other entries", () => {
  const result = bumpMarketplaceSha(LISTED_MARKETPLACE, {
    pluginRepo: "memexgarden/memex-grok",
    sha: NEW_SHA,
  });
  assert.equal(result.status, "updated");
  assert.equal(result.entryName, "memex-grok");
  assert.equal(result.previousSha, "1111111111111111111111111111111111111111");
  assert.equal(result.sha, NEW_SHA);

  assert.ok(result.content);
  const parsed = JSON.parse(result.content);
  assert.equal(
    parsed.plugins[0].source.sha,
    "795cefe50d009c9a466529f7c64ff79643d3c163",
  );
  assert.equal(parsed.plugins[1].source.sha, NEW_SHA);

  // Targeted replacement changes only the pinned SHA line.
  const oldLines = LISTED_MARKETPLACE.split("\n");
  const newLines = result.content.split("\n");
  assert.equal(oldLines.length, newLines.length);
  const diffIndexes = oldLines
    .map((line, idx) => (line === newLines[idx] ? -1 : idx))
    .filter((idx) => idx >= 0);
  assert.equal(diffIndexes.length, 1);
});

test("bumpMarketplaceSha rejects short or uppercase commit SHAs", () => {
  assert.throws(
    () =>
      bumpMarketplaceSha(LISTED_MARKETPLACE, {
        pluginRepo: "memexgarden/memex-grok",
        sha: "abcdef1",
      }),
    /40-character lowercase commit SHA/,
  );
  assert.throws(
    () =>
      bumpMarketplaceSha(LISTED_MARKETPLACE, {
        pluginRepo: "memexgarden/memex-grok",
        sha: "A".repeat(40),
      }),
    /40-character lowercase commit SHA/,
  );
});

test("bumpXaiMarketplace skips cleanly when unlisted and requires token when listed", async (t) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "xai-bump-test-"));
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));

  const unlistedFile = path.join(tempDir, "unlisted.json");
  const listedFile = path.join(tempDir, "listed.json");
  writeFileSync(unlistedFile, UNLISTED_MARKETPLACE);
  writeFileSync(listedFile, LISTED_MARKETPLACE);

  const unlistedResult = await bumpXaiMarketplace({
    sha: NEW_SHA,
    marketplaceFile: unlistedFile,
    env: {},
  });
  assert.equal(unlistedResult.status, "not_listed");

  const dryRunOutput = execFileSync(
    process.execPath,
    [
      scriptPath,
      "--sha",
      NEW_SHA,
      "--marketplace-file",
      listedFile,
      "--dry-run",
    ],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.match(dryRunOutput, /\[dry-run\] Would bump memex-grok/);

  await assert.rejects(
    () =>
      bumpXaiMarketplace({
        sha: NEW_SHA,
        marketplaceFile: listedFile,
        env: {},
      }),
    /Missing XAI_MARKETPLACE_PR_TOKEN secret/,
  );
});
