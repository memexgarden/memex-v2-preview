import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveCheckConcurrency,
  runWithConcurrency,
  selectCheckScripts,
} from "./run-ci-checks.ts";

test("selectCheckScripts filters package scripts by regex in declaration order", () => {
  const scripts = {
    "check:format": "pnpm run format:check",
    "check:lint": "pnpm run lint",
    "check:scripts": "pnpm run test:scripts",
    "test:app": "vitest run",
  };
  assert.deepEqual(selectCheckScripts(scripts, "^check:"), [
    "check:format",
    "check:lint",
    "check:scripts",
  ]);
  assert.deepEqual(selectCheckScripts(scripts, "^check:(?!scripts$)"), [
    "check:format",
    "check:lint",
  ]);
});

test("resolveCheckConcurrency bounds local runs and keeps full parallelism on CI", () => {
  assert.equal(resolveCheckConcurrency({ CI: "true" }, 8), 8);
  assert.equal(resolveCheckConcurrency({ CI: "true" }, 2), 4);
  assert.equal(resolveCheckConcurrency({ DEV_LOCAL_WORKERS: "3" }, 12), 3);
});

test("runWithConcurrency enforces max active tasks and preserves result order", async () => {
  let active = 0;
  let peak = 0;
  const results = await runWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 25));
    active--;
    return n * 10;
  });
  assert.equal(peak, 2);
  assert.deepEqual(results, [10, 20, 30, 40, 50]);
});
