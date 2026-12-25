import assert from "node:assert/strict";
import test from "node:test";
import { resolveWorkers } from "../testing/e2e/e2e.config.ts";

test("resolveWorkers defaults to 1, parses positive integers, and rejects invalid values", () => {
  assert.equal(resolveWorkers(undefined), 1);
  assert.equal(resolveWorkers(""), 1);
  assert.equal(resolveWorkers("   "), 1);
  assert.equal(resolveWorkers("1"), 1);
  assert.equal(resolveWorkers(" 4 "), 4);

  for (const invalid of ["0", "-2", "1.5", "two", "Infinity"]) {
    assert.throws(
      () => resolveWorkers(invalid),
      /E2E_WORKERS must be a whole number of at least 1/,
    );
  }
});
