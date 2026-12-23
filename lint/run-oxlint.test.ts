import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { lintDirectory } from "./lint-fixture.ts";

const runner = path.join(lintDirectory, "run-oxlint.ts");

test("fails on a warning and passes a clean file", async (context) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lint-runner-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    path.join(directory, "oxlintrc.json"),
    JSON.stringify({ categories: {}, rules: { "no-debugger": "warn" } }),
  );
  await writeFile(path.join(directory, "warn.ts"), "debugger;\n");
  await writeFile(path.join(directory, "clean.ts"), "export const a = 1;\n");
  const run = (file: string) =>
    spawnSync("node", [runner, "-c", "oxlintrc.json", file], {
      cwd: directory,
      encoding: "utf8",
    }).status;

  assert.equal(run("warn.ts"), 1);
  assert.equal(run("clean.ts"), 0);
});
