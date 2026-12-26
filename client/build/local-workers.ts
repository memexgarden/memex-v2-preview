import os from "node:os";
import process from "node:process";

const GIB = 1024 ** 3;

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

/**
 * Default worker cap for local Vitest and Playwright runs.
 * Returns `undefined` on CI or when bypassed so runners keep full parallelism.
 */
export function resolveLocalWorkers(
  env: NodeJS.ProcessEnv = process.env,
): number | undefined {
  if (env.CI === "true" || env.DEV_SLOT_BYPASS === "1") {
    return undefined;
  }
  const override = parsePositiveInteger(
    env.DEV_LOCAL_WORKERS,
    "DEV_LOCAL_WORKERS",
  );
  if (override !== undefined) {
    return override;
  }
  const parallelism = Math.max(1, os.availableParallelism());
  const memGiB = os.totalmem() / GIB;
  if (memGiB <= 36) {
    return Math.max(1, Math.min(2, Math.floor(parallelism / 4) || 1));
  }
  if (memGiB <= 72) {
    return Math.max(1, Math.min(4, Math.floor(parallelism / 2) || 1));
  }
  return Math.max(1, Math.min(6, Math.floor(parallelism / 2) || 1));
}
