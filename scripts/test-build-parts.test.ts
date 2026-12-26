import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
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
