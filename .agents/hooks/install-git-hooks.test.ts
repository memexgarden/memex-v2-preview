import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { classifyHooks } from "./install-git-hooks.ts";

const hookScript = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "install-git-hooks.ts",
);

const config = { "pre-commit": "pnpm exec lint-staged", "pre-push": "push" };

async function makeHooks({
  hooksDirectory,
  files,
}: {
  hooksDirectory: string;
  files: Record<string, string>;
}) {
  await mkdir(hooksDirectory, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(hooksDirectory, name), content);
    await chmod(path.join(hooksDirectory, name), 0o755);
  }
}

const written = (command: string) =>
  `#!/usr/bin/env sh\nif [ "$SKIP_SIMPLE_GIT_HOOKS" = "1" ]; then exit 0; fi\n${command}\n`;

async function tempDirectory(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "install-hooks-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("classifyHooks tells missing hooks from current ones", async (t) => {
  const hooksDirectory = await tempDirectory(t);
  await makeHooks({
    hooksDirectory,
    files: { "pre-commit": written("pnpm exec lint-staged") },
  });
  assert.deepEqual(classifyHooks({ hooksDirectory, config }), {
    "pre-commit": "current",
    "pre-push": "missing",
  });
});

test("classifyHooks finds a foreign hook and a stale hook", async (t) => {
  const hooksDirectory = await tempDirectory(t);
  await makeHooks({
    hooksDirectory,
    files: {
      "pre-commit": "#!/bin/sh\necho mine\n",
      "pre-push": written("old command"),
    },
  });
  assert.deepEqual(classifyHooks({ hooksDirectory, config }), {
    "pre-commit": "foreign",
    "pre-push": "stale",
  });
});

test("classifyHooks finds a person's own hook that the config does not name", async (t) => {
  const hooksDirectory = await tempDirectory(t);
  await makeHooks({
    hooksDirectory,
    files: {
      "pre-commit": written("pnpm exec lint-staged"),
      "commit-msg": "#!/bin/sh\necho mine\n",
      "post-merge": written("old hook"),
      "pre-push.sample": "#!/bin/sh\n",
      "pre-commit.bak": "#!/bin/sh\necho old\n",
      README: "notes\n",
    },
  });
  assert.deepEqual(classifyHooks({ hooksDirectory, config }), {
    "pre-commit": "current",
    "pre-push": "missing",
    "commit-msg": "foreign",
    "post-merge": "unused",
  });
});

test("classifyHooks counts a longer old command as stale", async (t) => {
  const hooksDirectory = await tempDirectory(t);
  await makeHooks({
    hooksDirectory,
    files: {
      "pre-commit": written("pnpm exec lint-staged --no-stash"),
      "pre-push": written("push"),
    },
  });
  assert.deepEqual(classifyHooks({ hooksDirectory, config }), {
    "pre-commit": "stale",
    "pre-push": "current",
  });
});

async function runHook({
  repo,
  env,
}: {
  repo: string;
  env?: NodeJS.ProcessEnv;
}) {
  return execFileSync(process.execPath, [hookScript], {
    input: JSON.stringify({ cwd: repo }),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

async function makeRepo(t: TestContext) {
  const repo = await tempDirectory(t);
  execFileSync("git", ["init", "--quiet", repo]);
  await writeFile(
    path.join(repo, "package.json"),
    JSON.stringify({ "simple-git-hooks": config }),
  );
  return repo;
}

test("the hook says nothing when all hooks are current", async (t) => {
  const repo = await makeRepo(t);
  await makeHooks({
    hooksDirectory: path.join(repo, ".git", "hooks"),
    files: {
      "pre-commit": written(config["pre-commit"]),
      "pre-push": written(config["pre-push"]),
    },
  });
  assert.equal(await runHook({ repo }), "");
});

test("the hook says nothing outside a project with hooks", async (t) => {
  const repo = await tempDirectory(t);
  execFileSync("git", ["init", "--quiet", repo]);
  await writeFile(path.join(repo, "package.json"), "{}");
  assert.equal(await runHook({ repo }), "");
});

test("the hook does not replace a foreign hook", async (t) => {
  const repo = await makeRepo(t);
  const hooksDirectory = path.join(repo, ".git", "hooks");
  await makeHooks({
    hooksDirectory,
    files: {
      "pre-commit": "#!/bin/sh\necho mine\n",
      "pre-push": written(config["pre-push"]),
    },
  });
  const output = JSON.parse(await runHook({ repo })) as {
    systemMessage: string;
    hookSpecificOutput: { hookEventName: string };
  };
  assert.match(output.systemMessage, /`pre-commit` did not come from/);
  assert.doesNotMatch(output.systemMessage, /pre-push/);
  assert.equal(output.hookSpecificOutput.hookEventName, "SessionStart");
});

test("SKIP_INSTALL_SIMPLE_GIT_HOOKS turns the hook off", async (t) => {
  const repo = await makeRepo(t);
  await makeHooks({
    hooksDirectory: path.join(repo, ".git", "hooks"),
    files: { "pre-commit": "#!/bin/sh\necho mine\n" },
  });
  assert.equal(
    await runHook({ repo, env: { SKIP_INSTALL_SIMPLE_GIT_HOOKS: "1" } }),
    "",
  );
});
