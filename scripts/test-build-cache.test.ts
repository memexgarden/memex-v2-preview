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
    assert.match(
      workflow,
      /\n {4}name: \$\{\{ .* && 'Ignored label' \|\| 'CI passed' \}\}\n/,
    );
  });

  test("only remote drafts run CI and unrelated labels cannot replace a result", () => {
    const ignored =
      "github.event.action == 'labeled' && (!github.event.pull_request.draft || github.event.label.name != 'remote-babysit')";
    const optedIn =
      "contains(github.event.pull_request.labels.*.name, 'remote-babysit')";
    const eligible =
      "(github.event.action != 'labeled' || (github.event.pull_request.draft && github.event.label.name == 'remote-babysit')) && (!github.event.pull_request.draft || " +
      optedIn +
      ")";
    assert.match(workflow, /\blabeled,?\s*\]/);
    assert.ok(
      workflow.includes("run-name: ${{ " + ignored + " && 'Ignored label'"),
    );
    assert.ok(workflow.includes(optedIn + " && 'Draft CI')"));
    assert.ok(workflow.includes("group: ${{ " + ignored + " && github.run_id"));
    assert.ok(
      workflow.includes(optedIn + " && 'draft-ci' || 'draft') || 'ready'"),
    );
    assert.ok(
      workflow.includes(
        "name: ${{ " + ignored + " && 'Ignored label' || 'CI passed'",
      ),
    );
    const jobBody = (job: string) =>
      workflow.split("\n  " + job + ":\n")[1]!.split(/\n {2}\w+:/)[0]!;
    for (const job of ["plan", "checks", "performance", "passed"]) {
      assert.ok(jobBody(job).includes(eligible), job);
    }
    assert.ok(workflow.includes("if: ${{ always() && " + eligible));
    for (const job of ["scripts", "build", "tests", "browser"]) {
      const block = jobBody(job);
      assert.doesNotMatch(block, /!github\.event\.pull_request\.draft/);
      assert.match(block, /needs: \[?plan/);
      if (block.includes("!cancelled()")) {
        assert.match(block, /needs\.plan\.result == 'success'/);
      }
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
    assert.equal(restores.length, 2);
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
    assert.equal(action.match(/restore-keys/g)?.length, 1);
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
      "runtime=e2e-build-Linux-X64-runtimehash-\nplatform=e2e-build-Linux-X64-\n",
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
    assert.match(save, /key: \$\{\{ inputs\.key \}\}\n?$/);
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
