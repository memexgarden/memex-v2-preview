import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { withMachineLock } from "./dev/machine-lock.mjs";

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "machine-lock-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const directory = join(root, "review");
  const file = join(directory, "owner.json");
  const owner = () => JSON.parse(readFileSync(file, "utf8"));
  return { root, directory, file, owner };
}

const lock = new URL("./dev/machine-lock.mjs", import.meta.url);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`a competing checkout waits for the holder and ${signal} releases it`, async (t) => {
    const { directory, root, owner } = setup(t);
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import { withMachineLock } from "${lock.href}";
      await withMachineLock("review", () => {
        process.stdout.write("ready");
        return new Promise(() => setInterval(() => {}, 1000));
      }, { label: "mobile tests" });
    `,
      ],
      { cwd: root, env: { ...process.env, MEMEX_MACHINE_LOCK_ROOT: root } },
    );
    t.after(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    });
    await once(child.stdout, "data", { signal: AbortSignal.timeout(15000) });
    const first = owner();
    assert.equal(first.pid, child.pid);
    assert.equal(first.label, "mobile tests");
    assert.ok(Number.isFinite(Date.parse(first.acquiredAt)));
    const messages: string[] = [];
    const exit = once(child, "exit");
    const result = await withMachineLock("review", () => owner(), {
      root,
      pollMs: 10,
      log: (message: string) => {
        messages.push(message);
        child.kill(signal);
      },
    });
    assert.equal(result.pid, process.pid);
    assert.equal(messages.length, 1);
    for (const field of [first.label, first.cwd, String(child.pid)]) {
      assert.ok(messages[0]!.includes(field));
    }
    assert.equal((await exit)[0], signal === "SIGINT" ? 130 : 143);
    assert.equal(existsSync(directory), false);
  });
}

test("only one waiter recovers a dead PID and a rejected task releases the lock", async (t) => {
  const { directory, root, file } = setup(t);
  const dead = spawnSync(process.execPath, ["-e", ""]);
  mkdirSync(directory);
  writeFileSync(file, JSON.stringify({ pid: dead.pid }));
  let active = 0;
  let peak = 0;
  await Promise.all(
    Array.from({ length: 4 }, () =>
      withMachineLock(
        "review",
        async () => {
          peak = Math.max(peak, ++active);
          await new Promise((resolve) => setTimeout(resolve, 20));
          active--;
        },
        { root, pollMs: 5, log: () => {} },
      ),
    ),
  );
  assert.equal(peak, 1);
  await assert.rejects(
    withMachineLock(
      "review",
      () => {
        throw new Error("failed check");
      },
      { root },
    ),
    /failed check/,
  );
  assert.equal(existsSync(directory), false);
});

test("a missing owner has a 30 second grace period", async (t) => {
  const { directory, root, owner } = setup(t);
  mkdirSync(directory);
  let waited = false;
  const result = await withMachineLock("review", owner, {
    root,
    pollMs: 5,
    log: () => {
      waited = true;
      const expired = new Date(Date.now() - 31_000);
      utimesSync(directory, expired, expired);
    },
  });
  assert.ok(waited);
  assert.equal(result.pid, process.pid);
  assert.equal(existsSync(directory), false);
});

test("a skipped mobile review never touches the machine lock root", (t) => {
  const { file, root } = setup(t);
  const result = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, "dev/local-mobile-review.mjs"),
      "--base",
      "HEAD",
    ],
    {
      env: { ...process.env, MEMEX_MACHINE_LOCK_ROOT: file },
      encoding: "utf8",
      timeout: 60000,
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Skipped mobile E2E/);
  assert.equal(existsSync(join(root, "review")), false);
});
