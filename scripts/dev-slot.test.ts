import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  defaultSlotRoot,
  isSlotBypassed,
  resolveLocalWorkers,
  resolveSlotLimit,
  withDevSlot,
} from "./dev-slot.ts";

const GIB = 1024 ** 3;
const devSlotScript = fileURLToPath(new URL("./dev-slot.ts", import.meta.url));

test("defaultSlotRoot uses /tmp/dev-slots on POSIX and honors DEV_SLOT_ROOT", () => {
  assert.equal(defaultSlotRoot({}, "darwin"), "/tmp/dev-slots");
  assert.equal(defaultSlotRoot({}, "linux"), "/tmp/dev-slots");
  assert.equal(
    defaultSlotRoot({ DEV_SLOT_ROOT: "/var/tmp/custom-slots" }, "darwin"),
    path.resolve("/var/tmp/custom-slots"),
  );
  assert.equal(
    defaultSlotRoot({}, "win32"),
    path.join(os.tmpdir(), "dev-slots"),
  );
});

test("resolveSlotLimit scales heavy slots by memory and honors explicit overrides", () => {
  assert.equal(resolveSlotLimit("heavy", {}, { totalMemBytes: 16 * GIB }), 1);
  assert.equal(resolveSlotLimit("heavy", {}, { totalMemBytes: 32 * GIB }), 1);
  assert.equal(resolveSlotLimit("heavy", {}, { totalMemBytes: 64 * GIB }), 2);
  assert.equal(resolveSlotLimit("heavy", {}, { totalMemBytes: 128 * GIB }), 3);
  assert.equal(resolveSlotLimit("bench", {}, { totalMemBytes: 128 * GIB }), 1);
  assert.equal(resolveSlotLimit("heavy", { DEV_SLOT_HEAVY_LIMIT: "4" }), 4);
  assert.equal(resolveSlotLimit("bench", { DEV_SLOT_BENCH_LIMIT: "2" }), 2);
  assert.throws(
    () => resolveSlotLimit("heavy", { DEV_SLOT_HEAVY_LIMIT: "0" }),
    /DEV_SLOT_HEAVY_LIMIT must be a positive integer/,
  );
});

test("resolveLocalWorkers caps local runs, bypasses CI, and rejects invalid values", () => {
  assert.equal(resolveLocalWorkers({ CI: "true" }), undefined);
  assert.equal(resolveLocalWorkers({ DEV_SLOT_BYPASS: "1" }), undefined);
  assert.equal(isSlotBypassed({ CI: "true" }), true);
  assert.equal(isSlotBypassed({}), false);

  assert.equal(
    resolveLocalWorkers({}, { totalMemBytes: 32 * GIB, parallelism: 12 }),
    2,
  );
  assert.equal(
    resolveLocalWorkers({}, { totalMemBytes: 64 * GIB, parallelism: 12 }),
    4,
  );
  assert.equal(
    resolveLocalWorkers({}, { totalMemBytes: 128 * GIB, parallelism: 16 }),
    6,
  );
  assert.equal(resolveLocalWorkers({ DEV_LOCAL_WORKERS: "3" }), 3);
  assert.throws(
    () => resolveLocalWorkers({ DEV_LOCAL_WORKERS: "nope" }),
    /DEV_LOCAL_WORKERS must be a positive integer/,
  );
});

test("withDevSlot recovers stale dead-PID locks and prevents nested AB-BA deadlock", async (t) => {
  const slotRoot = mkdtempSync(path.join(os.tmpdir(), "dev-slot-test-"));
  t.after(() => rmSync(slotRoot, { recursive: true, force: true }));

  mkdirSync(path.join(slotRoot, "heavy", "0"), { recursive: true });
  writeFileSync(
    path.join(slotRoot, "heavy", "0", "owner.json"),
    JSON.stringify({
      pid: 999_999,
      pool: "heavy",
      cwd: slotRoot,
      command: "stale",
      acquiredAt: 0,
    }),
  );

  const env: NodeJS.ProcessEnv = {
    DEV_SLOT_ROOT: slotRoot,
    DEV_SLOT_HEAVY_LIMIT: "1",
    DEV_SLOT_BENCH_LIMIT: "1",
  };
  const result = await withDevSlot(
    "heavy",
    async () => {
      assert.equal(process.env.DEV_SLOT_HELD_POOLS, "heavy");
      // Nested bench acquisition while already holding heavy must not deadlock.
      return await withDevSlot("bench", () => "nested-ok", {
        env: { ...env, DEV_SLOT_HELD_POOLS: process.env.DEV_SLOT_HELD_POOLS },
      });
    },
    { env, command: "outer-test" },
  );
  assert.equal(result, "nested-ok");
});

test("CLI serializes bench and heavy runs across processes and reports status", async (t) => {
  const slotRoot = mkdtempSync(path.join(os.tmpdir(), "dev-slot-cli-"));
  t.after(() => rmSync(slotRoot, { recursive: true, force: true }));

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CI: "",
    DEV_SLOT_BYPASS: "",
    DEV_SLOT_HELD_POOLS: "",
    DEV_SLOT_ROOT: slotRoot,
    DEV_SLOT_HEAVY_LIMIT: "1",
    DEV_SLOT_BENCH_LIMIT: "1",
  };

  const startedAt = Date.now();
  const holder = spawn(
    process.execPath,
    [
      devSlotScript,
      "bench",
      "--nice",
      "0",
      "--",
      process.execPath,
      "-e",
      "setTimeout(() => {}, 500)",
    ],
    { env, stdio: "ignore" },
  );
  t.after(() => {
    if (!holder.killed) {
      holder.kill("SIGTERM");
    }
  });

  await new Promise((resolve) => setTimeout(resolve, 120));
  const statusOutput = execFileSync(
    process.execPath,
    [devSlotScript, "status"],
    { env, encoding: "utf8" },
  );
  assert.match(statusOutput, /pool "bench" \(limit=1, active=1\)/);
  assert.match(statusOutput, /pool "heavy" \(limit=1, active=1\)/);

  const waiterOutput = execFileSync(
    process.execPath,
    [
      devSlotScript,
      "heavy",
      "--nice",
      "0",
      "--",
      process.execPath,
      "-e",
      "console.log('after-bench')",
    ],
    { env, encoding: "utf8" },
  ).trim();

  const elapsedMs = Date.now() - startedAt;
  assert.equal(waiterOutput, "after-bench");
  assert.ok(
    elapsedMs >= 450,
    `Expected heavy run to wait for bench slot (>=450ms), got ${elapsedMs}ms`,
  );
});

test("withDevSlot aborts cleanly while waiting and releases partial bench locks", async (t) => {
  const slotRoot = mkdtempSync(path.join(os.tmpdir(), "dev-slot-abort-"));
  t.after(() => rmSync(slotRoot, { recursive: true, force: true }));

  // Pre-hold heavy/0 with current live PID so bench acquisition acquires
  // bench/0 and then blocks on heavy/0.
  mkdirSync(path.join(slotRoot, "heavy", "0"), { recursive: true });
  writeFileSync(
    path.join(slotRoot, "heavy", "0", "owner.json"),
    JSON.stringify({
      pid: process.pid,
      pool: "heavy",
      cwd: slotRoot,
      command: "holder",
      acquiredAt: Date.now(),
    }),
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("SIGTERM")), 80);
  t.after(() => clearTimeout(timer));

  const env: NodeJS.ProcessEnv = {
    DEV_SLOT_ROOT: slotRoot,
    DEV_SLOT_HEAVY_LIMIT: "1",
    DEV_SLOT_BENCH_LIMIT: "1",
  };
  await assert.rejects(
    withDevSlot("bench", () => "should-not-run", {
      env,
      signal: controller.signal,
    }),
    /SIGTERM|AbortError/,
  );

  // Partial bench/0 lock must have been released on abort.
  const benchSlotDir = path.join(slotRoot, "bench", "0");
  assert.equal(
    await withDevSlot("bench", () => true, {
      env: { ...env, DEV_SLOT_BENCH_HOLDS_HEAVY: "0" },
    }),
    true,
    `Expected ${benchSlotDir} to be released after abort`,
  );
});

test("concurrent contenders reclaiming one stale dead-PID lock stay mutually exclusive", async (t) => {
  const slotRoot = mkdtempSync(path.join(os.tmpdir(), "dev-slot-reclaim-"));
  t.after(() => rmSync(slotRoot, { recursive: true, force: true }));

  mkdirSync(path.join(slotRoot, "heavy", "0"), { recursive: true });
  writeFileSync(
    path.join(slotRoot, "heavy", "0", "owner.json"),
    JSON.stringify({
      pid: 999_999,
      pool: "heavy",
      cwd: slotRoot,
      command: "dead-holder",
      acquiredAt: 0,
    }),
  );

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CI: "",
    DEV_SLOT_BYPASS: "",
    DEV_SLOT_HELD_POOLS: "",
    DEV_SLOT_ROOT: slotRoot,
    DEV_SLOT_HEAVY_LIMIT: "1",
  };
  const activeMarker = path.join(slotRoot, "active");
  const script = `
    const fs = require("node:fs");
    fs.mkdirSync(${JSON.stringify(activeMarker)});
    setTimeout(() => { fs.rmdirSync(${JSON.stringify(activeMarker)}); }, 220);
  `;
  const runOne = () =>
    new Promise<number>((resolve) => {
      const child = spawn(
        process.execPath,
        [
          devSlotScript,
          "heavy",
          "--nice",
          "0",
          "--",
          process.execPath,
          "-e",
          script,
        ],
        { env, stdio: "inherit" },
      );
      child.once("close", (code) => resolve(code ?? 1));
    });

  // Both children race on the same dead-PID lock; mkdirSync(activeMarker)
  // fails with EEXIST if both ever enter concurrently.
  const codes = await Promise.all([runOne(), runOne()]);
  assert.deepEqual(codes, [0, 0]);
});

test("expired reclaim directories are cleared without breaking mutual exclusion", async (t) => {
  const slotRoot = mkdtempSync(path.join(os.tmpdir(), "dev-slot-expired-"));
  t.after(() => rmSync(slotRoot, { recursive: true, force: true }));

  const slotDir = path.join(slotRoot, "heavy", "0");
  const reclaimDir = `${slotDir}.reclaim`;
  mkdirSync(slotDir, { recursive: true });
  writeFileSync(
    path.join(slotDir, "owner.json"),
    JSON.stringify({
      pid: 999_999,
      pool: "heavy",
      cwd: slotRoot,
      command: "dead-holder",
      acquiredAt: 0,
    }),
  );
  mkdirSync(reclaimDir);
  const expiredTime = new Date(Date.now() - 20_000);
  utimesSync(reclaimDir, expiredTime, expiredTime);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CI: "",
    DEV_SLOT_BYPASS: "",
    DEV_SLOT_HELD_POOLS: "",
    DEV_SLOT_ROOT: slotRoot,
    DEV_SLOT_HEAVY_LIMIT: "1",
  };
  const activeMarker = path.join(slotRoot, "active");
  const script = `
    const fs = require("node:fs");
    fs.mkdirSync(${JSON.stringify(activeMarker)});
    setTimeout(() => { fs.rmdirSync(${JSON.stringify(activeMarker)}); }, 220);
  `;
  const runOne = () =>
    new Promise<number>((resolve) => {
      const child = spawn(
        process.execPath,
        [
          devSlotScript,
          "heavy",
          "--nice",
          "0",
          "--",
          process.execPath,
          "-e",
          script,
        ],
        { env, stdio: "inherit" },
      );
      child.once("close", (code) => resolve(code ?? 1));
    });

  const codes = await Promise.all([runOne(), runOne()]);
  assert.deepEqual(codes, [0, 0]);
  assert.equal(existsSync(reclaimDir), false);
});
