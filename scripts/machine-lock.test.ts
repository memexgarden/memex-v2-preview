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
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import {
  defaultMachineLockRoot,
  withMachineLock,
} from "./dev/machine-lock.mjs";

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

test("POSIX callers with different TMPDIR values share the default lock root", async (t) => {
  const tmpA = mkdtempSync(join(tmpdir(), "machine-lock-tmp-a-"));
  const tmpB = mkdtempSync(join(tmpdir(), "machine-lock-tmp-b-"));
  t.after(() => {
    rmSync(tmpA, { force: true, recursive: true });
    rmSync(tmpB, { force: true, recursive: true });
  });

  assert.equal(
    defaultMachineLockRoot({ TMPDIR: tmpA }, "darwin"),
    "/tmp/memex-machine-locks",
  );
  assert.equal(
    defaultMachineLockRoot(
      { TMPDIR: tmpB, MEMEX_MACHINE_LOCK_ROOT: "  " },
      "linux",
    ),
    "/tmp/memex-machine-locks",
  );
  assert.equal(
    defaultMachineLockRoot({}, "win32"),
    join(tmpdir(), "memex-machine-locks"),
  );
  assert.equal(
    defaultMachineLockRoot({ MEMEX_MACHINE_LOCK_ROOT: ` ${tmpA} ` }, "darwin"),
    resolve(tmpA),
  );

  if (process.platform === "win32") return;

  const lockName = `default-root-${process.pid}-${Date.now()}`;
  const defaultDir = join("/tmp/memex-machine-locks", lockName);
  const releaseFlag = join(tmpA, "release");
  t.after(() => {
    rmSync(defaultDir, { force: true, recursive: true });
    rmSync(`${defaultDir}.claim`, { force: true, recursive: true });
  });

  const holderEnv: NodeJS.ProcessEnv = { ...process.env, TMPDIR: tmpA };
  delete holderEnv.MEMEX_MACHINE_LOCK_ROOT;
  const holder = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { existsSync } from "node:fs";
        import { withMachineLock } from "${lock.href}";
        await withMachineLock(${JSON.stringify(lockName)}, async () => {
          process.stdout.write("held");
          while (!existsSync(${JSON.stringify(releaseFlag)})) {
            await new Promise((r) => setTimeout(r, 20));
          }
        }, { label: "tmpA holder" });
      `,
    ],
    { env: holderEnv },
  );
  t.after(() => {
    if (holder.exitCode === null) holder.kill("SIGKILL");
  });
  const holderDone = once(holder, "close");
  await once(holder.stdout, "data", { signal: AbortSignal.timeout(15000) });

  const waiterEnv: NodeJS.ProcessEnv = { ...process.env, TMPDIR: tmpB };
  delete waiterEnv.MEMEX_MACHINE_LOCK_ROOT;
  const waiter = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { withMachineLock } from "${lock.href}";
        await withMachineLock(${JSON.stringify(lockName)}, () => {
          process.stdout.write("acquired");
        }, { pollMs: 10, label: "tmpB waiter" });
      `,
    ],
    { env: waiterEnv },
  );
  t.after(() => {
    if (waiter.exitCode === null) waiter.kill("SIGKILL");
  });
  const waiterDone = once(waiter, "close");
  const [waitMessage] = await once(waiter.stderr, "data", {
    signal: AbortSignal.timeout(15000),
  });
  assert.match(String(waitMessage), /Waiting for tmpA holder/);
  const waiterStdout = once(waiter.stdout, "data", {
    signal: AbortSignal.timeout(15000),
  });
  writeFileSync(releaseFlag, "");
  const [acquired] = await waiterStdout;
  assert.equal(String(acquired), "acquired");
  assert.equal((await holderDone)[0], 0);
  assert.equal((await waiterDone)[0], 0);
  assert.equal(existsSync(defaultDir), false);
});
