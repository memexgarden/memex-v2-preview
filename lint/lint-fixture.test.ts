import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { lint } from "./lint-fixture.ts";

const RULE = "stack/no-effect-runner";
const PROBLEM = "stack(no-effect-runner)";
const code =
  'import { Effect } from "effect";\nexport const run = () => Effect.runPromise(Effect.void);\n';
const strict = ["error", { strict: true }];
const page = "client/src/features/notes/utils/run.ts";
const excluded = "client/tools/run.ts";

/** Lints both files with a project that sets the rule in one override. */
async function lintWithOverride(
  context: TestContext,
  setting: unknown,
  rules?: Record<string, unknown>,
) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lint-config-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const configFile = path.join(directory, "oxlintrc.json");
  await writeFile(
    configFile,
    JSON.stringify({
      rules: {},
      overrides: [
        {
          files: ["client/**/*.ts"],
          excludeFiles: ["client/tools/**"],
          rules: { [RULE]: setting },
        },
      ],
    }),
  );
  return lint(
    context,
    { [page]: code, [excluded]: code },
    { configFile, ...(rules ? { rules } : {}) },
  );
}

test("applies an override of the project without its excluded files", async (context) => {
  assert.deepEqual(await lintWithOverride(context, strict), [
    `${page}: ${PROBLEM}`,
  ]);
});

test("keeps the options of a test in an override that turns the rule on", async (context) => {
  const boundary = {
    [RULE]: ["error", { strict: true, boundaryFiles: [page] }],
  };
  assert.deepEqual(await lintWithOverride(context, "error", boundary), [
    `${excluded}: ${PROBLEM}`,
  ]);
});

test("keeps an override that turns the rule off", async (context) => {
  assert.deepEqual(await lintWithOverride(context, "off", { [RULE]: strict }), [
    `${excluded}: ${PROBLEM}`,
  ]);
});
