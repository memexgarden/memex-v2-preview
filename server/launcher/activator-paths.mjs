import { Effect } from "effect";
import { io } from "./io.mjs";
import { rm } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { readJson } from "./config.mjs";

export const ACTIVATOR_SERVICE_NAME = "activator";

export function activatorPidFilePath(config) {
  return path.join(config.pidsDir, `${ACTIVATOR_SERVICE_NAME}.json`);
}

export function activatorSpecPath(config) {
  return path.join(config.pidsDir, `${ACTIVATOR_SERVICE_NAME}.spec.json`);
}

export function activatorLogPath(config) {
  return path.join(config.logsDir, `${ACTIVATOR_SERVICE_NAME}.log`);
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export const readActivatorState = Effect.fnUntraced(function* (config) {
  const pidFile = activatorPidFilePath(config);
  const record = yield* readJson(pidFile, null);
  if (!record) return null;
  if (!isPidAlive(record.pid)) {
    yield* Effect.ignore(io(() => rm(pidFile, { force: true })));
    yield* Effect.ignore(
      io(() => rm(activatorSpecPath(config), { force: true })),
    );
    return null;
  }
  return record;
});
