import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import {
  buildInputHash,
  buildParts,
} from "../testing/e2e/scripts/build-inputs.ts";
import {
  pruneParts,
  staleParts,
} from "../testing/e2e/scripts/namespace-build.mjs";
import { loadProjectCiInputs, matchesJobInput } from "./ci-inputs.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const workflow = readFileSync(
  path.join(repoRoot, ".github/workflows/ci.yml"),
  "utf8",
);
const action = readFileSync(
  path.join(repoRoot, ".github/actions/test-build/action.yml"),
  "utf8",
);

const NOT_FORCED = { runtime: false, web: false };
const BOTH_PRESENT = { runtime: true, web: true };
const REQUESTED_AT = 1_000;

function entry({
  hash,
  startedAt = 0,
}: {
  hash: string | null;
  startedAt?: number;
}) {
  return { dir: `part-${hash}`, hash, startedAt };
}

const builtState = {
  parts: {
    runtime: entry({ hash: "runtime-hash" }),
    web: entry({ hash: "web-hash" }),
  },
};
const sameHashes = { runtime: "runtime-hash", web: "web-hash" };

test("staleParts builds nothing when each part has the hash of its inputs", () => {
  assert.deepEqual(
    staleParts({
      state: builtState,
      hashes: sameHashes,
      force: NOT_FORCED,
      requestedAt: REQUESTED_AT,
      present: BOTH_PRESENT,
    }),
    [],
  );
});

test("staleParts builds only the part whose hash changed", () => {
  const input = {
    state: builtState,
    force: NOT_FORCED,
    requestedAt: REQUESTED_AT,
    present: BOTH_PRESENT,
  };
  assert.deepEqual(
    staleParts({ ...input, hashes: { ...sameHashes, runtime: "other" } }),
    ["runtime"],
  );
  assert.deepEqual(
    staleParts({ ...input, hashes: { ...sameHashes, web: "other" } }),
    ["web"],
  );
});

test("staleParts builds a part that has no folder, whatever its hash", () => {
  assert.deepEqual(
    staleParts({
      state: builtState,
      hashes: sameHashes,
      force: NOT_FORCED,
      requestedAt: REQUESTED_AT,
      present: { runtime: true, web: false },
    }),
    ["web"],
  );
});

test("staleParts builds every part when there is no state, or a hash is unknown", () => {
  assert.deepEqual(
    staleParts({
      state: { parts: {} },
      hashes: sameHashes,
      force: NOT_FORCED,
      requestedAt: REQUESTED_AT,
      present: { runtime: false, web: false },
    }),
    ["runtime", "web"],
  );
  assert.deepEqual(
    staleParts({
      state: {
        parts: { ...builtState.parts, web: entry({ hash: null }) },
      },
      hashes: sameHashes,
      force: NOT_FORCED,
      requestedAt: REQUESTED_AT,
      present: BOTH_PRESENT,
    }),
    ["web"],
  );
});

test("staleParts builds a forced part, unless a build of it started after the request", () => {
  const older = {
    parts: {
      ...builtState.parts,
      runtime: entry({
        hash: "runtime-hash",
        startedAt: REQUESTED_AT - 1,
      }),
    },
  };
  const newer = {
    parts: {
      ...builtState.parts,
      runtime: entry({ hash: "runtime-hash", startedAt: REQUESTED_AT }),
    },
  };
  const input = {
    hashes: sameHashes,
    force: { runtime: true, web: false },
    requestedAt: REQUESTED_AT,
    present: BOTH_PRESENT,
  };
  assert.deepEqual(staleParts({ ...input, state: older }), ["runtime"]);
  assert.deepEqual(staleParts({ ...input, state: newer }), []);
});

async function prunedFolders(keepOld: number): Promise<string[]> {
  const root = mkdtempSync(path.join(os.tmpdir(), "test-build-parts-"));
  try {
    for (const dir of [
      "runtime-1",
      "runtime-2",
      "runtime-3",
      "runtime-4",
      "web-1",
      "web-2",
    ]) {
      mkdirSync(path.join(root, dir));
    }
    const state = {
      parts: {
        runtime: { dir: "runtime-4", hash: "runtimehash" },
        web: { dir: "web-2", hash: "webhash" },
      },
    };
    await pruneParts({ state, keepOld, root });
    return readdirSync(root).toSorted();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("pruneParts with keepOld 0 deletes each older folder and keeps the current ones", async () => {
  assert.deepEqual(await prunedFolders(0), ["runtime-4", "web-2"]);
});

test("pruneParts with keepOld 2 keeps the two newest older folders of each part", async () => {
  assert.deepEqual(await prunedFolders(2), [
    "runtime-2",
    "runtime-3",
    "runtime-4",
    "web-1",
    "web-2",
  ]);
});

// A part rebuilds only when a file in its paths changes, so the class of a path
// decides which cache parts stay valid.
describe("the hash of each part", () => {
  const gitEnv: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Person",
    GIT_AUTHOR_EMAIL: "person@example.test",
    GIT_COMMITTER_NAME: "Person",
    GIT_COMMITTER_EMAIL: "person@example.test",
  };
  const files = [
    "server/src/handler.ts",
    "server/launcher/cli.mjs",
    "server/launcher/env-file.mjs",
    "server/launcher/operations-lock.mjs",
    "server/src/handler.test.ts",
    "client/src/screen.ts",
    "client/touchpoints/mobile/app.ts",
    "common/src/shared.ts",
    "scripts/build-tools/build.mjs",
    "package.json",
    "README.md",
  ];

  async function hashesAfterChange(file: string | null) {
    const root = mkdtempSync(path.join(os.tmpdir(), "test-build-cache-"));
    try {
      for (const name of files) {
        mkdirSync(path.dirname(path.join(root, name)), {
          recursive: true,
        });
        writeFileSync(path.join(root, name), "before\n");
      }
      execFileSync("git", ["init", "--quiet"], { cwd: root, env: gitEnv });
      execFileSync("git", ["add", "."], { cwd: root, env: gitEnv });
      execFileSync("git", ["commit", "--quiet", "-m", "base"], {
        cwd: root,
        env: gitEnv,
      });
      if (file) writeFileSync(path.join(root, file), "after\n");
      const hashes: Record<string, string> = {};
      for (const [name, part] of Object.entries(buildParts)) {
        hashes[name] = await buildInputHash({
          repoRoot: root,
          prefix: "test\0",
          paths: part.paths,
          ignoredFiles: part.ignoredFiles,
          env: {},
        });
      }
      return hashes;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  const cases = [
    { file: "server/src/handler.ts", changes: ["runtime"] },
    // The server imports these two.
    { file: "server/launcher/env-file.mjs", changes: ["runtime"] },
    { file: "server/launcher/operations-lock.mjs", changes: ["runtime"] },
    { file: "client/src/screen.ts", changes: ["web"] },
    { file: "common/src/shared.ts", changes: ["runtime", "web"] },
    { file: "scripts/build-tools/build.mjs", changes: ["runtime", "web"] },
    { file: "package.json", changes: ["runtime", "web"] },
    // Neither build reads these.
    { file: "server/launcher/cli.mjs", changes: [] },
    { file: "server/src/handler.test.ts", changes: [] },
    { file: "client/touchpoints/mobile/app.ts", changes: [] },
    { file: "README.md", changes: [] },
  ];
  for (const { file, changes } of cases) {
    test(`a change to ${file} changes the hash of: ${changes.join(", ") || "no part"}`, async () => {
      const before = await hashesAfterChange(null);
      const after = await hashesAfterChange(file);
      const changed = Object.keys(before).filter(
        (name) => before[name] !== after[name],
      );
      assert.deepEqual(changed, changes);
    });
  }
});

describe("the workflow and the action of the test build", () => {
  const stepOf = (name: string) => {
    const start = action.indexOf(`- name: ${name}\n`);
    assert.notEqual(start, -1, `${name} is missing`);
    const next = action.indexOf("\n    - name:", start + 1);
    return action.slice(start, next === -1 ? undefined : next);
  };

  test("the job names stay the same", () => {
    assert.match(workflow, /\n {4}name: Build the test backend\n/);
    assert.match(
      workflow,
      /\n {4}name: Browser tests and live start \(\$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}\)\n/,
    );
  });

  // The workflow uses boolean operators shared with JS. Translate the Actions
  // label projection and hyphenated output names before evaluating each field.
  function runCi({
    action,
    draft = false,
    labels = [],
    label,
    attempt = 1,
    fork = false,
    draftPassed = false,
  }: {
    action: string;
    draft?: boolean;
    labels?: string[];
    label?: string;
    attempt?: number;
    fork?: boolean;
    draftPassed?: boolean;
  }) {
    const push = action === "push";
    const queue = action === "checks_requested";
    const github = {
      repository: "org/repo",
      run_attempt: attempt,
      event_name: push ? "push" : queue ? "merge_group" : "pull_request",
      event: {
        action: push ? undefined : action,
        pull_request: {
          draft: push || queue ? undefined : draft,
          labels,
          head: { repo: { full_name: fork ? "fork/repo" : "org/repo" } },
        },
        label: { name: label },
      },
      workflow: "CI",
      ref: push
        ? "refs/heads/main"
        : queue
          ? "refs/heads/gh-readonly-queue/main/pr-1"
          : "refs/pull/1/merge",
      run_id: 123,
    };
    const needs: Record<
      string,
      { result: string; outputs: Record<string, string> }
    > = {};
    const context = createContext(
      {
        github,
        steps: { draft: { outputs: { passed: draftPassed ? "true" : "" } } },
        needs,
        always: () => true,
        cancelled: () => false,
        contains: (items: string[], name: string) => items.includes(name),
        format: (pattern: string, value: string) =>
          pattern.replace("{0}", value),
      },
      { codeGeneration: { strings: false, wasm: false } },
    );
    const field = (block: string, name: string) => {
      const line = block
        .split("\n")
        .find((line) => line.startsWith(name + ": "));
      assert.ok(line, name);
      return line
        .slice(name.length + 2)
        .replace(/\$\{\{ (.*?) \}\}/g, (_, expression: string) => {
          const js = expression
            .replaceAll(".labels.*.name", ".labels")
            .replace(/\.outputs\.([\w-]+)/g, '.outputs["$1"]');
          return String(runInContext(js, context, { timeout: 100 }));
        });
    };
    const job = (name: string) =>
      workflow.split("\n  " + name + ":\n")[1]!.split(/\n {2}[\w-]+:/)[0]!;
    const jobs = [];
    for (const name of [
      "plan",
      "checks",
      "lint",
      "scripts",
      "build",
      "tests",
      "backend-tests",
      "distributions",
      "browser-tests",
      "live-start",
      "browser",
      "performance",
      "passed",
    ]) {
      const block = job(name);
      // GitHub skips dependent jobs after a skipped prerequisite unless
      // the condition includes a status function.
      const dependencies =
        block.match(/^ {4}needs: (.*)$/m)?.[1]?.match(/[\w-]+/g) ?? [];
      const eligible =
        /^ {4}if: .*\b(always|cancelled)\(\)/m.test(block) ||
        dependencies.every((dep) => needs[dep]?.result === "success");
      const runs = eligible && field(block, "    if") === "true";
      needs[name] = { result: runs ? "success" : "skipped", outputs: {} };
      if (
        runs &&
        name === "plan" &&
        field(block.split("id: draft")[1]!, "        if") === "true"
      ) {
        needs[name].outputs["draft-passed"] = field(
          block,
          "      draft-passed",
        );
      }
      if (runs) jobs.push(name);
    }
    return {
      jobs,
      title: field(workflow, "run-name"),
      group: field(workflow, "  group"),
      check: field(job("passed"), "    name"),
    };
  }

  test("remote drafts run the ready checks without cancelling a ready run", () => {
    const labels = ["remote-babysit"];
    const draft = runCi({ action: "synchronize", draft: true });
    const selected = runCi({
      action: "labeled",
      draft: true,
      label: "remote-babysit",
      labels,
    });
    const updated = runCi({ action: "synchronize", draft: true, labels });
    const ready = runCi({ action: "ready_for_review", labels });
    assert.match(workflow, /pull_request:\s+types:\s*\[[^\]]*\blabeled\b/);
    assert.deepEqual(draft.jobs, []);
    assert.deepEqual(ready.jobs, [
      "plan",
      "checks",
      "lint",
      "scripts",
      "build",
      "tests",
      "backend-tests",
      "distributions",
      "browser-tests",
      "live-start",
      "browser",
      "performance",
      "passed",
    ]);
    assert.equal(ready.check, "CI passed");
    assert.deepEqual(selected.jobs, ready.jobs);
    assert.equal(selected.title, "Draft CI");
    assert.equal(selected.check, "CI passed");
    assert.deepEqual(updated, selected);
    assert.equal(new Set([draft.group, selected.group, ready.group]).size, 3);
    const push = runCi({ action: "push" });
    assert.deepEqual(
      push.jobs,
      ready.jobs.filter((name) => name !== "performance"),
    );
    assert.equal(push.check, "CI passed");
    const queued = runCi({ action: "checks_requested" });
    assert.match(workflow, /merge_group:\s+types:\s*\[checks_requested\]/);
    assert.deepEqual(queued.jobs, push.jobs);
    assert.equal(queued.check, "CI passed");
    assert.notEqual(queued.group, selected.group);
    assert.notEqual(queued.group, ready.group);
  });

  test("only the first ready run of a labelled in-repo PR can reuse the draft", () => {
    const ready = {
      action: "ready_for_review",
      labels: ["remote-babysit"],
      draftPassed: true,
    };
    const full = runCi({ ...ready, draftPassed: false }).jobs;
    assert.deepEqual(
      runCi(ready).jobs,
      full.filter(
        (job) => job !== "checks" && job !== "lint" && job !== "performance",
      ),
    );
    for (const change of [
      { fork: true },
      { attempt: 2 },
      { labels: [] },
      { action: "synchronize", draft: true },
    ]) {
      assert.deepEqual(runCi({ ...ready, ...change }).jobs, full);
    }
  });

  test("ignored labels cannot cancel CI or replace its required result", () => {
    for (const { draft, label } of [
      { draft: true, label: "other" },
      { draft: false, label: "other" },
      { draft: false, label: "remote-babysit" },
    ]) {
      const labels = ["remote-babysit", "other"];
      const active = runCi({ action: "synchronize", draft, labels });
      const ignored = runCi({
        action: "labeled",
        draft,
        labels,
        label,
      });
      assert.deepEqual(ignored.jobs, []);
      assert.notEqual(ignored.group, active.group);
      assert.notEqual(ignored.check, "CI passed");
      assert.notEqual(ignored.title, "Draft CI");
    }
  });

  test("the build job calls the action with the key of the plan job", () => {
    assert.match(
      workflow,
      /uses: \.\/\.github\/actions\/test-build\n +with:\n +key: \$\{\{ needs\.plan\.outputs\.build-key \}\}\n/,
    );
    assert.doesNotMatch(
      workflow,
      /cache\/save@.*\n +with:\n +path: \.cache\/e2e\/_build\n/,
    );
  });

  test("the test jobs restore the exact key and no older build", () => {
    const restores = [
      ...workflow.matchAll(
        /Get the test build\n(?: +if: .*\n)? +uses: actions\/cache\/restore@.*\n +with:\n +path: \.cache\/e2e\/_build\n +key: \$\{\{ needs\.plan\.outputs\.build-key \}\}\n/g,
      ),
    ];
    assert.equal(restores.length, 3);
    assert.doesNotMatch(workflow, /restore-keys/);
  });

  test("older builds restore only on the first attempt", () => {
    const restore = stepOf("Restore an older test build");
    assert.match(restore, /if: \$\{\{ github\.run_attempt == 1 \}\}\n/);
    assert.match(restore, /key: \$\{\{ inputs\.key \}\}\n/);
    assert.match(
      restore,
      /restore-keys: \|\n +\$\{\{ steps\.prefixes\.outputs\.runtime \}\}\n +\$\{\{ steps\.prefixes\.outputs\.platform \}\}\n/,
    );
    assert.equal(action.match(/restore-keys/g)?.length, 2);
  });

  test("only main saves the React Compiler results, without older ones", () => {
    const folder = readFileSync(
      path.join(repoRoot, "client/build-config/plugins/react-babel-cache.ts"),
      "utf8",
    ).match(/cacheRoot = resolve\(repoRoot, "(.*)"\)/)![1]!;
    const restore = stepOf("Restore the React Compiler results of main");
    assert.match(
      restore,
      /if: \$\{\{ github\.event_name != 'push' && github\.run_attempt == 1 \}\}\n/,
    );
    const look = stepOf("Look for new React Compiler results");
    assert.match(look, /if: \$\{\{ github\.event_name == 'push' \}\}\n/);
    assert.ok(look.includes(`[ -d ${folder} ]`));
    const save = stepOf("Save the React Compiler results on main");
    assert.match(
      save,
      /if: \$\{\{ steps\.react-compiler\.outputs\.new == 'true' \}\}\n/,
    );
    const keyOf = (step: string) => step.match(/^ +key: (.*)$/m)![1];
    assert.equal(keyOf(restore), keyOf(save));
    for (const step of [restore, save]) {
      assert.ok(step.includes(`path: ${folder}\n`));
    }
  });

  test("the prefixes cut the key after the platform and after the runtime hash", () => {
    const prefixes = stepOf("Make the prefixes of the older builds");
    const run = prefixes.slice(prefixes.indexOf("run: |"));
    const key = "e2e-build-Linux-X64-runtimehash-webhash";
    // A file, because a child cannot open /dev/stdout when its output is a
    // pipe, as on a hosted runner.
    const bash = (script: string) => {
      const folder = mkdtempSync(path.join(os.tmpdir(), "test-build-key-"));
      const output = path.join(folder, "output");
      try {
        execFileSync("bash", ["-c", script], {
          env: { ...process.env, KEY: key, GITHUB_OUTPUT: output },
        });
        return readFileSync(output, "utf8");
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    };
    const script = run
      .split("\n")
      .slice(1)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .join("\n");
    assert.equal(
      bash(script),
      "runtime=e2e-build-Linux-X64-runtimehash-\nplatform=e2e-build-Linux-X64-\nweb=webhash\n",
    );
  });

  test("the build drops old parts", () => {
    assert.match(
      stepOf("Build the backend and the web app"),
      /run: pnpm run e2e:ns build --no-old-parts\n/,
    );
  });

  test("the guard compares the built hashes with the key before the save", () => {
    const guard = stepOf("Check that the build matches the key");
    assert.match(guard, /build-key --built/);
    assert.match(guard, /"\$built" != "\$expected"/);
    assert.match(guard, /exit 1/);
    assert.ok(
      action.indexOf(guard) < action.indexOf("- name: Save the test build"),
    );
    assert.ok(
      action.indexOf("- name: Build the backend and the web app") <
        action.indexOf(guard),
    );
  });

  test("the save uses the exact key only", () => {
    const save = stepOf("Save the test build");
    assert.match(save, /uses: actions\/cache\/save@/);
    assert.match(save, /^ +key: \$\{\{ inputs\.key \}\}$/m);
    assert.doesNotMatch(save, /restore-keys/);
  });

  test("a change to the action runs the jobs that use the build", () => {
    const project = loadProjectCiInputs(repoRoot);
    for (const job of ["appTests", "browser", "liveStart"] as const) {
      assert.ok(
        matchesJobInput(job, ".github/actions/test-build/action.yml", project),
        job,
      );
    }
  });
});
