import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { answerOpenRouter } from "../testing/e2e/fake-openrouter/answer.ts";
import { FAKE_OPENROUTER_KEY } from "../testing/e2e/fake-openrouter/key.ts";
import {
  addedLines,
  unansweredRequests,
} from "../testing/e2e/scripts/unanswered-requests.mjs";

test("finds the log line of a request without an answer", async (t) => {
  const logs = mkdtempSync(join(tmpdir(), "unanswered-requests-"));
  t.after(() => rmSync(logs, { recursive: true, force: true }));
  const errors = t.mock.method(console, "error", () => {});
  const ask = (content: string) =>
    answerOpenRouter(
      new Request("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${FAKE_OPENROUTER_KEY}` },
        body: JSON.stringify({
          model: "a-model",
          messages: [{ role: "user", content }],
        }),
      }),
    );
  const write = () =>
    writeFileSync(
      join(logs, "core.log"),
      ["started", ...errors.mock.calls.map((call) => call.arguments[0])].join(
        "\n",
      ),
    );

  await ask("Summarize the supplied text");
  write();
  assert.deepEqual(unansweredRequests(logs), []);

  await ask("Write a poem");
  write();
  const [line, ...others] = unansweredRequests(logs);
  assert.match(line!, /^core\.log: .*Write a poem/);
  assert.deepEqual(others, []);
});

test("a line of an earlier run does not hide the same line of this run", () => {
  const before = ["core.log: a", "workers.log: b"];
  const after = ["core.log: a", "core.log: a", "workers.log: b"];
  assert.deepEqual(addedLines(before, after), ["core.log: a"]);
  assert.deepEqual(addedLines(before, before), []);
});
