import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  pruneParts,
  staleParts,
  usedParts,
} from "../testing/e2e/scripts/namespace-build.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

test("a stack without the web app neither builds nor needs it", () => {
  const names = usedParts({ "no-web": true });
  assert.deepEqual(names, ["runtime"]);
  assert.deepEqual(usedParts({}), ["runtime", "web"]);

  assert.deepEqual(
    staleParts({
      state: { parts: {} },
      hashes: { runtime: "runtime-hash" },
      force: { runtime: false, web: false },
      requestedAt: 0,
      present: { runtime: false },
      names,
    }),
    ["runtime"],
  );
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

test("only the jobs that use the web app wait for the test build", () => {
  const workflow = readFileSync(
    path.join(repoRoot, ".github/workflows/ci.yml"),
    "utf8",
  );
  const needs = (job: string) =>
    workflow
      .split(`\n  ${job}:\n`)[1]!
      .match(/^ {4}needs: (.*)$/m)![1]!
      .match(/[\w-]+/g);
  assert.deepEqual(needs("backend-tests"), ["plan"]);
  for (const job of ["browser-tests", "live-start"]) {
    assert.deepEqual(needs(job), ["plan", "build"]);
  }
});
