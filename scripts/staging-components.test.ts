import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  COMPONENT_SPECS,
  computeStagingStateInputs,
} from "./deploy/staging-components.mjs";
import { buildParts } from "../testing/e2e/scripts/build-inputs.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// The source folders that esbuild bundles into each component's artifact.
const BUNDLED_SOURCES = {
  runtime: [
    "server/src",
    "server/services/railway/provider-runtime/src",
    "server/scripts/database/migrate.mjs",
  ],
  functionsShared: [
    "server/src",
    "server/functions/_shared",
    "server/services/railway/functions",
  ],
} as const;

function launcherImports(sources: readonly string[]): Set<string> {
  const files = execFileSync("git", ["ls-files", "--", ...sources], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\n")
    .filter((file) => /\.(?:[cm]?[jt]sx?)$/.test(file))
    .filter((file) => !/\.(?:test|spec)\./.test(file));
  const imports = new Set<string>();
  for (const file of files) {
    const source = readFileSync(path.join(repoRoot, file), "utf8");
    for (const [, specifier] of source.matchAll(
      /(?:from\s+|import\s*\(\s*)['"]([^'"]*launcher\/[^'"]+)['"]/g,
    )) {
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(file), specifier!),
      );
      if (resolved.startsWith("server/launcher/")) {
        imports.add(resolved);
      }
    }
  }
  return imports;
}

function covers(paths: readonly string[], file: string): boolean {
  return paths.some(
    (entry) =>
      !entry.startsWith(":") &&
      (entry === file || file.startsWith(`${entry}/`)),
  );
}

// The staging CI caches each artifact by its component hash, so a bundled
// launcher module that the hash leaves out can ship a stale build.
for (const [component, sources] of Object.entries(BUNDLED_SOURCES)) {
  test(`the ${component} hash covers each bundled launcher module`, () => {
    const imports = launcherImports(sources);
    assert.ok(imports.size > 0, "the scan found no launcher imports");
    const paths =
      COMPONENT_SPECS[component as keyof typeof COMPONENT_SPECS].paths;
    const missing = [...imports].filter((file) => !covers(paths, file));
    assert.deepEqual(missing, []);
  });
}

// The browser tests reuse a build of the same sources.
test("the browser test build covers each bundled launcher module", () => {
  const imports = launcherImports(Object.values(BUNDLED_SOURCES).flat());
  const missing = [...imports].filter(
    (file) => !covers(buildParts.runtime.paths, file),
  );
  assert.deepEqual(missing, []);
});

const BUNDLED_LAUNCHER_MODULES = [
  "server/launcher/env-file.mjs",
  "server/launcher/network-defaults.mjs",
  "server/launcher/operations-lock.mjs",
  "server/launcher/feature-environment.mjs",
  "server/launcher/storage-environment.mjs",
  "server/launcher/performance-profiles.json",
];

function git(args: string[], options: { input?: string; env?: object } = {}) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    input: options.input,
    env: { ...process.env, ...options.env },
  }).trim();
}

// A commit that changes only `file`. It has no ref and no working tree.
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
      GIT_AUTHOR_NAME: "Person",
      GIT_AUTHOR_EMAIL: "person@example.test",
      GIT_COMMITTER_NAME: "Person",
      GIT_COMMITTER_EMAIL: "person@example.test",
    },
  });
}

test("a change to a bundled launcher module changes the runtime and functions hashes", async (t) => {
  // New objects go to a scratch folder; the repository's objects stay readable.
  const scratch = mkdtempSync(path.join(os.tmpdir(), "staging-hashes-"));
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

  const base = await computeStagingStateInputs({ repoRoot, ref: "HEAD" });
  for (const file of BUNDLED_LAUNCHER_MODULES) {
    const changed = await computeStagingStateInputs({
      repoRoot,
      ref: commitChanging(file, scratch),
    });
    for (const component of ["runtime", "functions"] as const) {
      assert.notEqual(
        changed.componentHashes[component],
        base.componentHashes[component],
        `the ${component} hash ignores ${file}`,
      );
    }
  }
});
