import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  addedLines,
  unansweredRequests,
} from "../testing/e2e/scripts/unanswered-requests.mjs";

test("finds the log lines of requests without an answer", (t) => {
  const logs = mkdtempSync(join(tmpdir(), "unanswered-requests-"));
  t.after(() => rmSync(logs, { recursive: true, force: true }));
  writeFileSync(join(logs, "core.log"), "started\n");
  assert.deepEqual(unansweredRequests(logs), []);

  // fake-openrouter.test.ts checks that the fake writes this prefix.
  const line = "[fake-openrouter] POST /api/v1/chat/completions: no answer";
  writeFileSync(join(logs, "workers.log"), `started\n${line}\nstopped\n`);
  assert.deepEqual(unansweredRequests(logs), [`workers.log: ${line}`]);
});

test("a line of an earlier run does not hide the same line of this run", () => {
  const before = ["core.log: a", "workers.log: b"];
  const after = ["core.log: a", "core.log: a", "workers.log: b"];
  assert.deepEqual(addedLines(before, after), ["core.log: a"]);
  assert.deepEqual(addedLines(before, before), []);
});
