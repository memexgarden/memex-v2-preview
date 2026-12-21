import assert from "node:assert/strict";
import test from "node:test";
import { execute } from "./e2e-process.ts";

test("the E2E command preserves a failed process exit", async () => {
  const code = await execute({
    executable: process.execPath,
    args: ["-e", "process.exitCode = 7"],
    cwd: process.cwd(),
    signal: new AbortController().signal,
  });
  assert.equal(code, 7);
});

test("an interrupted E2E process is stopped and cannot report a pass", async () => {
  const controller = new AbortController();
  const running = execute({
    executable: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000)"],
    cwd: process.cwd(),
    signal: controller.signal,
  });
  controller.abort(new Error("cancelled by CI"));
  await assert.rejects(running, /cancelled by CI/);
});

test("a missing E2E command cannot become a successful empty run", async () => {
  await assert.rejects(
    execute({
      executable: "/no-such-e2e-command",
      args: [],
      cwd: process.cwd(),
      signal: new AbortController().signal,
    }),
    /ENOENT/,
  );
});
