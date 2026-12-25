import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { build } from "esbuild";
import { buildParts } from "../testing/e2e/scripts/build-inputs.ts";
import {
  DISTRIBUTIONS,
  inputPaths,
  runDistributionSteps,
  selectDistributions,
} from "./ci/build-distributions.mjs";
import { shellClosure } from "./deploy/release/mobile-closure.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const all = Object.keys(DISTRIBUTIONS);
type Name = keyof typeof DISTRIBUTIONS;

const git = (args: string[], cwd = repoRoot) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: os.devNull,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Person",
      GIT_AUTHOR_EMAIL: "person@example.test",
      GIT_COMMITTER_NAME: "Person",
      GIT_COMMITTER_EMAIL: "person@example.test",
    },
  }).trim();

/** The repository files that a bundle of `entries` reads, without packages. */
async function importedFiles(entries: string[]): Promise<string[]> {
  const result = await build({
    absWorkingDir: repoRoot,
    entryPoints: entries,
    bundle: true,
    write: false,
    metafile: true,
    outdir: "unused",
    platform: "node",
    format: "esm",
    logLevel: "silent",
    jsx: "automatic",
    alias: {
      "@app/common": path.join(repoRoot, "common/src"),
      "@": path.join(repoRoot, "client/src"),
    },
    plugins: [
      {
        name: "repository-files",
        setup(plugin) {
          plugin.onResolve({ filter: /^[^./]/ }, ({ path: name, kind }) =>
            kind === "entry-point" || /^@(app\/common)?\//.test(name)
              ? undefined
              : { external: true },
          );
          // The build writes this file.
          plugin.onResolve(
            { filter: /\/generated-static-sync-token$/ },
            () => ({
              external: true,
            }),
          );
          // Vite reads the part after `?`. The file before it is the input.
          plugin.onResolve(
            { filter: /\?/ },
            async ({ path: name, ...args }) => {
              const { errors, ...found } = await plugin.resolve(
                name.split("?")[0]!,
                args,
              );
              assert.deepEqual(errors, [], name);
              return found;
            },
          );
          plugin.onLoad(
            {
              filter: /\.(css|svg|png|jpe?g|gif|webp|woff2?|ttf|html|txt|md)$/,
            },
            () => ({ contents: "", loader: "empty" }),
          );
        },
      },
    ],
  });
  return Object.keys(result.metafile.inputs).filter(
    (file) => !file.includes("node_modules/"),
  );
}

const notCovered = (files: string[], paths: string[]) => {
  const covered = new Set(git(["ls-files", "--", ...paths]).split("\n"));
  return files.filter((file) => !covered.has(file));
};

describe("the inputs of each build hold the files that it imports", () => {
  const extension = "client/touchpoints/extension";
  const cases: { name: Name; entries: string[] }[] = [
    {
      name: "extension",
      entries: [
        "vite.config.ts",
        "scripts/sync-extension-static.mjs",
        "background.ts",
        "content-script.tsx",
        "content-script-ui.tsx",
        "offscreen-latex.ts",
        "options.tsx",
        "pdf-probe.ts",
        "twitter-main-world.ts",
      ].map((file) => `${extension}/${file}`),
    },
    {
      name: "obsidian",
      entries: ["vite.config.ts", "main.tsx"].map(
        (file) => `client/touchpoints/obsidian/${file}`,
      ),
    },
    {
      name: "sdk",
      entries: ["index.ts", "stage.mjs"].map(
        (file) => `client/touchpoints/sdk/${file}`,
      ),
    },
    {
      name: "provider-runtime",
      entries: ["server/services/railway/provider-runtime/src/server.ts"],
    },
    {
      name: "agent-plugins",
      entries: [
        "scripts/build-tools/sync-memex-agent-plugin.mjs",
        "scripts/build-tools/sync-release-version.mjs",
      ],
    },
  ];
  for (const { name, entries } of cases) {
    test(name, async () => {
      const files = await importedFiles(entries);
      assert.ok(files.length >= entries.length);
      assert.deepEqual(notCovered(files, inputPaths(name)), []);
    });
  }

  test("mobile", () => {
    const files = shellClosure(repoRoot);
    assert.ok(files.length > 0);
    assert.deepEqual(notCovered(files, inputPaths("mobile")), []);
  });

  test("the web part of the test build", async () => {
    const files = await importedFiles([
      "client/touchpoints/web/vite.config.ts",
      "client/touchpoints/in-page-runtimes/vite.config.ts",
      "client/touchpoints/web/app-main.tsx",
    ]);
    // Only the development server uses these.
    const devOnly =
      /^server\/src\/features\/(self-hosting\/runtime|core\/utils)\//;
    assert.deepEqual(
      notCovered(files, buildParts.web.paths).filter(
        (file) => !devOnly.test(file),
      ),
      [],
    );
  });
});

describe("a change selects the distributions that read the file", () => {
  // One real path of the repository for each kind of input.
  const files = [
    "README.md",
    "client/src/features/core/ui/app.css",
    "client/touchpoints/agent-plugins/source/adapters.json",
    "client/touchpoints/extension/background.ts",
    "client/touchpoints/mobile/index.js",
    "client/touchpoints/sdk/index.ts",
    "common/src/features/self-hosting/types.ts",
    "pnpm-lock.yaml",
    "scripts/build-tools/release-version.mjs",
    "server/services/railway/provider-runtime/src/server.ts",
    "server/src/runtime/self-hosted/index.ts",
  ];

  async function select(change: string) {
    const root = mkdtempSync(path.join(os.tmpdir(), "distributions-"));
    try {
      for (const file of files) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        cpSync(path.join(repoRoot, file), path.join(root, file));
      }
      git(["init", "--quiet"], root);
      git(["add", "."], root);
      git(["commit", "--quiet", "-m", "base"], root);
      const base = git(["rev-parse", "HEAD"], root);
      if (change === "nothing") {
        return await selectDistributions({ root, base });
      }
      const content = readFileSync(path.join(root, change), "utf8");
      writeFileSync(path.join(root, change), `${content}\n`);
      const uncommitted = await selectDistributions({ root, base });
      git(["commit", "--quiet", "-am", "change"], root);
      const local = await selectDistributions({ root, base });
      assert.deepEqual(uncommitted.names, local.names);
      // The hosted job tests a merge commit and compares with its first parent.
      const branch = git(["rev-parse", "HEAD"], root);
      git(["checkout", "--quiet", "--detach", base], root);
      git(["commit", "--quiet", "--allow-empty", "-m", "main moved"], root);
      git(["merge", "--quiet", "--no-ff", "-m", "merge", branch], root);
      const hosted = await selectDistributions({ root, base: "HEAD^1" });
      assert.deepEqual(hosted, local);
      return local;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  const cases: { change: string; names: string[] }[] = [
    { change: "nothing", names: [] },
    { change: "README.md", names: [] },
    { change: "server/src/runtime/self-hosted/index.ts", names: [] },
    {
      change: "client/src/features/core/ui/app.css",
      names: ["extension", "obsidian"],
    },
    {
      change: "client/touchpoints/extension/background.ts",
      names: ["extension", "obsidian"],
    },
    { change: "client/touchpoints/mobile/index.js", names: ["mobile"] },
    { change: "client/touchpoints/sdk/index.ts", names: ["sdk"] },
    {
      change: "client/touchpoints/agent-plugins/source/adapters.json",
      names: ["agent-plugins"],
    },
    {
      change: "server/services/railway/provider-runtime/src/server.ts",
      names: ["provider-runtime"],
    },
    {
      change: "common/src/features/self-hosting/types.ts",
      names: ["extension", "mobile", "obsidian", "provider-runtime"],
    },
    { change: "pnpm-lock.yaml", names: all },
    { change: "scripts/build-tools/release-version.mjs", names: all },
  ];
  for (const { change, names } of cases) {
    test(change, async () => {
      const selected = await select(change);
      assert.deepEqual(selected.names, names);
      assert.equal(selected.key === "", names.length === 0);
    });
  }

  test("a base that does not exist fails", async () => {
    await assert.rejects(
      selectDistributions({ root: repoRoot, base: "no-such-ref" }),
    );
  });
});

test("the build command rejects an empty or unknown selection", () => {
  for (const args of [[], ["--targets", ""], ["--targets", "sdk,other"]]) {
    const { status } = spawnSync(
      process.execPath,
      ["scripts/ci/build-distributions.mjs", ...args],
      { cwd: repoRoot },
    );
    assert.equal(status, 1, args.join(" "));
  }
});

test("parallel distribution steps run concurrently with isolated temp dirs and ordered output", async () => {
  assert.equal(DISTRIBUTIONS.mobile.parallelSteps, true);
  assert.equal(DISTRIBUTIONS.mobile.steps.length, 2);
  for (const step of DISTRIBUTIONS.mobile.steps) {
    assert.equal(step.isolatedTmpDir, true);
  }

  const barrier = mkdtempSync(path.join(os.tmpdir(), "dist-parallel-"));
  try {
    const node = JSON.stringify(process.execPath);
    const stepScript = (mine: string, peer: string) =>
      `${node} -e ${JSON.stringify(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `const dir = ${JSON.stringify(barrier)};`,
          `fs.writeFileSync(path.join(dir, ${JSON.stringify(mine)}), 'ok');`,
          "const deadline = Date.now() + 5000;",
          `while (!fs.existsSync(path.join(dir, ${JSON.stringify(peer)}))) {`,
          "  if (Date.now() > deadline) process.exit(2);",
          "  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);",
          "}",
          `console.log([${JSON.stringify(mine)}, process.env.TMPDIR, process.env.EXPO_METRO_CACHE_OUTPUT_DIR].join('|'));`,
        ].join(" "),
      )}`;
    const output: (string | Buffer)[] = [];
    const code = await runDistributionSteps(
      {
        parallelSteps: true,
        steps: [
          { command: stepScript("ios", "android"), isolatedTmpDir: true },
          { command: stepScript("android", "ios"), isolatedTmpDir: true },
        ],
      },
      output,
    );
    assert.equal(code, 0);
    const lines = Buffer.concat(output.map((chunk) => Buffer.from(chunk)))
      .toString("utf8")
      .trim()
      .split("\n")
      .filter((line) => !line.startsWith("$ "));
    assert.equal(lines.length, 2);
    const [iosLabel, iosTmp, iosMetro] = lines[0]!.split("|");
    const [androidLabel, androidTmp, androidMetro] = lines[1]!.split("|");
    assert.equal(iosLabel, "ios");
    assert.equal(androidLabel, "android");
    assert.notEqual(iosTmp, androidTmp);
    assert.notEqual(iosMetro, androidMetro);
    assert.equal(existsSync(iosTmp!), false);
    assert.equal(existsSync(androidTmp!), false);

    const failOutput: (string | Buffer)[] = [];
    const failCode = await runDistributionSteps(
      {
        parallelSteps: true,
        steps: [
          { command: `${node} -e "process.exit(0)"` },
          { command: `${node} -e "process.exit(7)"` },
        ],
      },
      failOutput,
    );
    assert.equal(failCode, 7);
  } finally {
    rmSync(barrier, { recursive: true, force: true });
  }
});

describe("CI passed", () => {
  const workflow = readFileSync(
    path.join(repoRoot, ".github/workflows/ci.yml"),
    "utf8",
  );
  const condition = workflow
    .split("- name: Fail unless each job passed\n")[1]!
    .match(/\$\{\{([\s\S]*?)\}\}/)![1]!
    .replace(/needs\.\*\.result/g, "results")
    .replace(/\bneeds\.([\w-]+)/g, 'needs["$1"]')
    .replace(/\.outputs\.([\w-]+)/g, '.outputs["$1"]');
  const jobs = workflow
    .split("\n  passed:\n")[1]!
    .match(/^ {4}needs:\s*\[([^\]]*)\]$/m)![1]!
    .match(/[\w-]+/g)!;

  function blocked({
    results = {},
    outputs = {},
  }: {
    results?: Record<string, string>;
    outputs?: Record<string, string>;
  }) {
    const needs = Object.fromEntries(
      jobs.map((job) => [
        job,
        { result: results[job] ?? "success", outputs: {} },
      ]),
    );
    needs.plan!.outputs = outputs;
    return runInContext(
      condition,
      createContext({
        needs,
        results: Object.values(needs).map(({ result }) => result),
        contains: (items: string[], item: string) => items.includes(item),
        github: { event_name: "pull_request" },
      }),
    ) as boolean;
  }

  test("needs each job of the workflow", () => {
    const names = [
      ...workflow.split("\njobs:\n")[1]!.matchAll(/^ {2}([\w-]+):$/gm),
    ];
    assert.deepEqual(
      jobs.toSorted(),
      names
        .map((match) => match[1]!)
        .filter((name) => name !== "passed")
        .toSorted(),
    );
  });

  test("passes only when the distribution builds passed or were not needed", () => {
    const skipped = { results: { distributions: "skipped" } };
    assert.equal(blocked({}), false);
    assert.equal(
      blocked({ ...skipped, outputs: { distributions: "false" } }),
      false,
    );
    assert.equal(
      blocked({ ...skipped, outputs: { distributions: "true" } }),
      true,
    );
    // The plan job gave no answer.
    assert.equal(blocked(skipped), true);
    for (const result of ["failure", "cancelled"]) {
      assert.equal(
        blocked({
          results: { distributions: result },
          outputs: { distributions: "false" },
        }),
        true,
      );
    }
  });

  test("does not accept a skipped backend test job without an earlier pass", () => {
    const skipped = { results: { "backend-tests": "skipped" } };
    assert.equal(blocked(skipped), true);
    assert.equal(blocked({ ...skipped, outputs: { passed: "true" } }), false);
  });
});
