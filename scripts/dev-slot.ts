// Coordinates heavy local builds, checks, tests, and browser or simulator runs
// across worktrees and repositories on the same machine.
//
// Each pool lives under `/tmp/dev-slots/<pool>` on POSIX (or `%TEMP%\dev-slots`
// on Windows) so GUI agents, shells, and different repositories share one
// queue without per-user setup. CI runs bypass the gate and keep full runner
// parallelism.
//
// Usage:
//   node scripts/dev-slot.ts heavy [--limit N] [--nice N] [--] <command> [...args]
//   node scripts/dev-slot.ts bench [--limit N] [--nice N] [--] <command> [...args]
//   node scripts/dev-slot.ts status
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const GIB = 1024 ** 3;
const POLL_MS = 250;
const STALE_NO_OWNER_MS = 30_000;
const STALE_RECLAIM_MS = 10_000;
const DEFAULT_NICE = 10;

interface SlotOwner {
  pid: number;
  pool: string;
  cwd: string;
  command: string;
  acquiredAt: number;
}

interface AcquiredSlot {
  pool: string;
  poolDir: string;
  slotDir: string;
}

export interface HardwareProfile {
  totalMemBytes?: number;
  parallelism?: number;
}

function parsePositiveInteger(
  raw: string | undefined,
  name: string,
): number | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || String(parsed) !== trimmed) {
    throw new Error(`${name} must be a positive integer, got "${trimmed}".`);
  }
  return parsed;
}

export function isSlotBypassed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CI === "true" || env.DEV_SLOT_BYPASS === "1";
}

export function defaultSlotRoot(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const configured = env.DEV_SLOT_ROOT?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  // Use `/tmp/dev-slots` on POSIX because macOS gives GUI apps and login
  // shells different `$TMPDIR` paths under `/var/folders`.
  return platform === "win32"
    ? path.join(os.tmpdir(), "dev-slots")
    : "/tmp/dev-slots";
}

export function resolveSlotLimit(
  pool: string,
  env: NodeJS.ProcessEnv = process.env,
  hardware: HardwareProfile = {},
): number {
  if (pool === "bench") {
    return (
      parsePositiveInteger(env.DEV_SLOT_BENCH_LIMIT, "DEV_SLOT_BENCH_LIMIT") ??
      1
    );
  }
  if (pool === "heavy") {
    const override = parsePositiveInteger(
      env.DEV_SLOT_HEAVY_LIMIT,
      "DEV_SLOT_HEAVY_LIMIT",
    );
    if (override !== undefined) {
      return override;
    }
    const memGiB = (hardware.totalMemBytes ?? os.totalmem()) / GIB;
    if (memGiB <= 36) {
      return 1;
    }
    if (memGiB <= 72) {
      return 2;
    }
    return 3;
  }
  const key = `DEV_SLOT_${pool.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_LIMIT`;
  return parsePositiveInteger(env[key], key) ?? 1;
}

/**
 * Default worker cap for local test, lint, and check runners.
 * Returns `undefined` on CI or when bypassed so runners keep full parallelism.
 */
export function resolveLocalWorkers(
  env: NodeJS.ProcessEnv = process.env,
  hardware: HardwareProfile = {},
): number | undefined {
  if (isSlotBypassed(env)) {
    return undefined;
  }
  const override = parsePositiveInteger(
    env.DEV_LOCAL_WORKERS,
    "DEV_LOCAL_WORKERS",
  );
  if (override !== undefined) {
    return override;
  }
  const parallelism = Math.max(
    1,
    hardware.parallelism ?? os.availableParallelism(),
  );
  const memGiB = (hardware.totalMemBytes ?? os.totalmem()) / GIB;
  if (memGiB <= 36) {
    return Math.max(1, Math.min(2, Math.floor(parallelism / 4) || 1));
  }
  if (memGiB <= 72) {
    return Math.max(1, Math.min(4, Math.floor(parallelism / 2) || 1));
  }
  return Math.max(1, Math.min(6, Math.floor(parallelism / 2) || 1));
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function readOwner(ownerFile: string): Promise<SlotOwner | null> {
  try {
    return JSON.parse(await readFile(ownerFile, "utf8")) as SlotOwner;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const tempPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`);
  await rename(tempPath, filePath);
}

async function isLockStale(lockDir: string): Promise<boolean> {
  const owner = await readOwner(path.join(lockDir, "owner.json")).catch(
    () => null,
  );
  if (owner && Number.isInteger(owner.pid)) {
    return !isAlive(owner.pid);
  }
  const age = await stat(lockDir)
    .then((details) => Date.now() - details.mtimeMs)
    .catch(() => 0);
  return age > STALE_NO_OWNER_MS;
}

async function removeStaleLock(lockDir: string): Promise<boolean> {
  if (!(await isLockStale(lockDir))) {
    return false;
  }
  const reclaimDir = `${lockDir}.reclaim`;
  try {
    await mkdir(reclaimDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
    const reclaimAge = await stat(reclaimDir)
      .then((details) => Date.now() - details.mtimeMs)
      .catch(() => 0);
    if (reclaimAge > STALE_RECLAIM_MS) {
      const expired = `${reclaimDir}.expired.${process.pid}.${Math.random().toString(36).slice(2)}`;
      try {
        await rename(reclaimDir, expired);
        await rm(expired, { recursive: true, force: true });
      } catch {
        // Another contender already moved or removed it.
      }
    }
    return false;
  }
  try {
    if (!(await isLockStale(lockDir))) {
      return false;
    }
    await rm(lockDir, { recursive: true, force: true });
    return true;
  } finally {
    await rm(reclaimDir, { recursive: true, force: true });
  }
}

async function tryLock(lockDir: string, owner: SlotOwner): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await mkdir(lockDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      if (await removeStaleLock(lockDir)) {
        continue;
      }
      return false;
    }
    try {
      await writeJsonAtomic(path.join(lockDir, "owner.json"), owner);
    } catch (error) {
      await rm(lockDir, { recursive: true, force: true });
      throw error;
    }
    return true;
  }
  return false;
}

async function describeHolders(
  poolDir: string,
  limit: number,
): Promise<string[]> {
  const holders: string[] = [];
  for (let index = 0; index < limit; index++) {
    const owner = await readOwner(
      path.join(poolDir, String(index), "owner.json"),
    ).catch(() => null);
    if (owner && isAlive(owner.pid)) {
      holders.push(`pid ${owner.pid} (${owner.command.slice(0, 60)})`);
    }
  }
  return holders;
}

async function acquirePool({
  slotRoot,
  pool,
  limit,
  owner,
  signal,
}: {
  slotRoot: string;
  pool: string;
  limit: number;
  owner: Omit<SlotOwner, "pool">;
  signal?: AbortSignal;
}): Promise<AcquiredSlot> {
  signal?.throwIfAborted();
  const poolDir = path.join(slotRoot, pool);
  await mkdir(poolDir, { recursive: true });
  const startedAt = Date.now();
  let notified = false;
  while (true) {
    signal?.throwIfAborted();
    for (let index = 0; index < limit; index++) {
      const slotDir = path.join(poolDir, String(index));
      if (await tryLock(slotDir, { ...owner, pool })) {
        return { pool, poolDir, slotDir };
      }
    }
    if (!notified && Date.now() - startedAt >= 1000) {
      const holders = await describeHolders(poolDir, limit);
      const who = holders.length > 0 ? `: ${holders.join(", ")}` : "";
      process.stderr.write(
        `[dev-slot] waiting for "${pool}" slot (limit ${limit}${who})...\n`,
      );
      notified = true;
    }
    await delay(POLL_MS, undefined, signal ? { signal } : undefined);
  }
}

function parseHeldPools(env: NodeJS.ProcessEnv): Set<string> {
  return new Set(
    (env.DEV_SLOT_HELD_POOLS ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

function poolsNeeded({
  pool,
  limit,
  env,
}: {
  pool: string;
  limit?: number;
  env: NodeJS.ProcessEnv;
}): Array<{ pool: string; limit: number }> {
  const held = parseHeldPools(env);
  // Deadlock-free re-entrancy: if the caller already holds any slot, do not
  // block waiting for a second pool (prevents AB-BA deadlocks when a heavy run
  // invokes a bench sub-task).
  if (held.size > 0) {
    return [];
  }
  if (pool === "bench") {
    const requests = [
      { pool: "bench", limit: limit ?? resolveSlotLimit("bench", env) },
    ];
    if (env.DEV_SLOT_BENCH_HOLDS_HEAVY !== "0") {
      requests.push({
        pool: "heavy",
        limit: resolveSlotLimit("heavy", env),
      });
    }
    return requests;
  }
  return [{ pool, limit: limit ?? resolveSlotLimit(pool, env) }];
}

export async function withDevSlot<T>(
  pool: string,
  fn: () => Promise<T> | T,
  options: {
    limit?: number;
    command?: string;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  options.signal?.throwIfAborted();
  const env = options.env ?? process.env;
  if (isSlotBypassed(env)) {
    return await fn();
  }
  const requests = poolsNeeded({
    pool,
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    env,
  });
  if (requests.length === 0) {
    return await fn();
  }

  const slotRoot = defaultSlotRoot(env);
  const acquired: AcquiredSlot[] = [];
  const priorHeld = process.env.DEV_SLOT_HELD_POOLS;
  let cleaned = false;

  const releaseSync = () => {
    if (cleaned) {
      return;
    }
    cleaned = true;
    for (let index = acquired.length - 1; index >= 0; index--) {
      const slot = acquired[index];
      if (!slot) {
        continue;
      }
      try {
        const ownerPath = path.join(slot.slotDir, "owner.json");
        if (existsSync(ownerPath)) {
          const current = JSON.parse(
            readFileSync(ownerPath, "utf8"),
          ) as Partial<SlotOwner>;
          if (current.pid !== undefined && current.pid !== process.pid) {
            continue;
          }
        }
        rmSync(slot.slotDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup on exit.
      }
    }
  };

  const onExit = () => releaseSync();
  process.on("exit", onExit);

  try {
    const owner = {
      pid: process.pid,
      cwd: options.cwd ?? process.cwd(),
      command: (options.command ?? process.argv.slice(1).join(" ")).slice(
        0,
        240,
      ),
      acquiredAt: Date.now(),
    };
    for (const request of requests) {
      acquired.push(
        await acquirePool({
          slotRoot,
          pool: request.pool,
          limit: request.limit,
          owner,
          ...(options.signal ? { signal: options.signal } : {}),
        }),
      );
    }
    const nextHeld = new Set(parseHeldPools(env));
    for (const slot of acquired) {
      nextHeld.add(slot.pool);
    }
    process.env.DEV_SLOT_HELD_POOLS = Array.from(nextHeld).join(",");
    return await fn();
  } finally {
    if (priorHeld === undefined) {
      delete process.env.DEV_SLOT_HELD_POOLS;
    } else {
      process.env.DEV_SLOT_HELD_POOLS = priorHeld;
    }
    process.off("exit", onExit);
    releaseSync();
  }
}

async function runCommandInSlot({
  pool,
  command,
  args,
  limit,
  niceLevel,
}: {
  pool: string;
  command: string;
  args: string[];
  limit?: number;
  niceLevel: number;
}): Promise<number> {
  return await withDevSlot(
    pool,
    async () => {
      const childEnv: NodeJS.ProcessEnv = { ...process.env };
      if (!isSlotBypassed(childEnv)) {
        const localWorkers = resolveLocalWorkers(childEnv) ?? 2;
        const threadCap = String(Math.max(2, localWorkers * 2));
        childEnv.RAYON_NUM_THREADS ??= threadCap;
        childEnv.UV_THREADPOOL_SIZE ??= threadCap;
      }
      const useNice =
        !isSlotBypassed(childEnv) &&
        niceLevel > 0 &&
        process.platform !== "win32" &&
        existsSync("/usr/bin/nice");
      const spawnCommand = useNice ? "/usr/bin/nice" : command;
      const spawnArgs = useNice
        ? ["-n", String(niceLevel), command, ...args]
        : args;

      const child = spawn(spawnCommand, spawnArgs, {
        stdio: "inherit",
        env: childEnv,
        shell: process.platform === "win32",
      });

      const forwardSignal = (signal: NodeJS.Signals) => {
        if (!child.killed) {
          child.kill(signal);
        }
      };
      const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
      for (const signal of signals) {
        process.on(signal, forwardSignal);
      }

      try {
        return await new Promise<number>((resolveExit) => {
          child.once("error", (error) => {
            process.stderr.write(
              `[dev-slot] failed to spawn ${command}: ${error.message}\n`,
            );
            resolveExit(127);
          });
          child.once("close", (code, signal) => {
            if (signal) {
              resolveExit(signal === "SIGINT" ? 130 : 143);
            } else {
              resolveExit(code ?? 1);
            }
          });
        });
      } finally {
        for (const signal of signals) {
          process.off(signal, forwardSignal);
        }
      }
    },
    {
      ...(limit !== undefined ? { limit } : {}),
      command: [command, ...args].join(" "),
    },
  );
}

async function showStatus(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const slotRoot = defaultSlotRoot(env);
  if (!existsSync(slotRoot)) {
    process.stdout.write(`No active slots under ${slotRoot}\n`);
    return;
  }
  const entries = await readdir(slotRoot, { withFileTypes: true });
  let foundPool = false;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }
    const pool = entry.name;
    const poolDir = path.join(slotRoot, pool);
    const limit = resolveSlotLimit(pool, env);
    const slots = await readdir(poolDir, { withFileTypes: true }).catch(
      () => [],
    );
    const active: string[] = [];
    for (const slot of slots) {
      if (!slot.isDirectory() || slot.name.includes(".reclaim")) {
        continue;
      }
      const slotDir = path.join(poolDir, slot.name);
      if (await removeStaleLock(slotDir)) {
        continue;
      }
      const owner = await readOwner(path.join(slotDir, "owner.json"));
      if (owner && isAlive(owner.pid)) {
        const ageSec = Math.max(
          0,
          Math.round((Date.now() - owner.acquiredAt) / 1000),
        );
        active.push(
          `  slot ${slot.name}: pid=${owner.pid} age=${ageSec}s cwd=${owner.cwd} cmd=${owner.command.slice(0, 90)}`,
        );
      }
    }
    foundPool = true;
    process.stdout.write(
      `pool "${pool}" (limit=${limit}, active=${active.length}):\n`,
    );
    process.stdout.write(
      active.length === 0 ? "  (idle)\n" : `${active.join("\n")}\n`,
    );
  }
  if (!foundPool) {
    process.stdout.write(`No active slots under ${slotRoot}\n`);
  }
}

function usage(): never {
  process.stderr.write(
    "Usage:\n" +
      "  node scripts/dev-slot.ts <heavy|bench> [--limit N] [--nice N] [--] <command> [...args]\n" +
      "  node scripts/dev-slot.ts status\n",
  );
  process.exit(2);
}

async function runCli(argv: string[]): Promise<void> {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    usage();
  }
  if (argv[0] === "status") {
    await showStatus();
    return;
  }
  const pool = argv.shift();
  if (!pool || !/^[a-zA-Z0-9._-]+$/.test(pool)) {
    usage();
  }

  let limit: number | undefined;
  let niceLevel = DEFAULT_NICE;
  while (argv[0]?.startsWith("--")) {
    const flag = argv.shift();
    if (flag === "--") {
      break;
    }
    if (flag === "--limit" && argv.length > 0) {
      limit = parsePositiveInteger(argv.shift(), "--limit");
    } else if (flag === "--nice" && argv.length > 0) {
      const raw = argv.shift() ?? "";
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed < 0 || String(parsed) !== raw) {
        throw new Error(`--nice must be a non-negative integer, got "${raw}".`);
      }
      niceLevel = parsed;
    } else {
      usage();
    }
  }
  const command = argv.shift();
  if (!command) {
    usage();
  }
  const code = await runCommandInSlot({
    pool,
    command,
    args: argv,
    ...(limit !== undefined ? { limit } : {}),
    niceLevel,
  });
  process.exit(code);
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  runCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write(
      `[dev-slot] ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  });
}
