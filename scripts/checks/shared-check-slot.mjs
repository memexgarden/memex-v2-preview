import os from "node:os";
import { join, resolve } from "node:path";

const GIB = 1024 ** 3;

function parsePositiveInt(raw) {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : undefined;
}

function defaultDevSlotRoot(env, platform) {
  const configured = env.DEV_SLOT_ROOT?.trim();
  if (configured) return resolve(configured);
  return platform === "win32"
    ? join(os.tmpdir(), "dev-slots")
    : "/tmp/dev-slots";
}

function defaultHeavyLimit(totalMemBytes) {
  const memGiB = totalMemBytes / GIB;
  if (memGiB <= 36) return 1;
  if (memGiB <= 72) return 2;
  return 3;
}

function parseHeldPools(env) {
  return new Set(
    (env.DEV_SLOT_HELD_POOLS ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

export function resolveSharedCheckSlotConfig(
  env = process.env,
  { totalMemBytes = os.totalmem(), platform = process.platform } = {},
) {
  const explicitRoot = env.MEMEX_HEAVY_CHECK_SLOT_ROOT?.trim();
  const sharedWithDevSlot = !explicitRoot;
  const slotRoot = explicitRoot
    ? resolve(explicitRoot)
    : join(defaultDevSlotRoot(env, platform), "heavy");
  const slotLimit =
    parsePositiveInt(env.MEMEX_HEAVY_CHECK_CONCURRENCY) ??
    parsePositiveInt(env.DEV_SLOT_HEAVY_LIMIT) ??
    defaultHeavyLimit(totalMemBytes);
  const held = parseHeldPools(env);
  const isHeldByParent =
    Boolean(env.MEMEX_SHARED_CHECK_RUN) ||
    (sharedWithDevSlot && (env.DEV_SLOT_BYPASS === "1" || held.has("heavy")));
  const nextHeld = new Set(held);
  if (sharedWithDevSlot) nextHeld.add("heavy");
  return {
    slotRoot,
    slotLimit,
    sharedWithDevSlot,
    isHeldByParent,
    slotDirName: (index) =>
      sharedWithDevSlot ? `slot-${index}` : String(index),
    workerHeldPools: [...nextHeld].join(","),
  };
}

export function buildSlotOwner({ pid, name, runId, cwd, command }) {
  return {
    pid,
    pool: "heavy",
    cwd,
    command,
    acquiredAt: Date.now(),
    name,
    ...(runId ? { runId } : {}),
  };
}
