import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { rm } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { LAUNCHER_ONLY_ENV_KEYS } from "./socket-sleep.mjs";
import { withoutInstallationAccess } from "./service-access.mjs";
import { readJson } from "./config.mjs";
import { STOP_WINDOW_MS } from "./stop-windows.mjs";

export function pidFilePath(config, serviceName) {
  return path.join(config.pidsDir, `${serviceName}.json`);
}

export function watchdogSpecPath(config, serviceName) {
  return path.join(config.pidsDir, `${serviceName}.watchdog.json`);
}

export function logFilePath(config, serviceName) {
  return path.join(config.logsDir, `${serviceName}.log`);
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

export const readServiceState = Effect.fnUntraced(
  function* (config, serviceName) {
    const record = yield* readJson(pidFilePath(config, serviceName), null);
    if (!record) return null;
    const alive =
      isPidAlive(record.pid) ||
      (Number.isInteger(record.supervisorPid) &&
        isPidAlive(record.supervisorPid));
    if (!alive) {
      yield* Effect.ignore(
        io(() => rm(pidFilePath(config, serviceName), { force: true })),
      );
      yield* Effect.ignore(
        io(() => rm(watchdogSpecPath(config, serviceName), { force: true })),
      );
      return null;
    }
    return record;
  },
);

export const waitForReady = Effect.fnUntraced(function* (
  service,
  { timeoutMs = 120_000, intervalMs = 500, isAlive = () => true } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    if (!isAlive()) {
      return yield* Effect.fail(
        new Error(`Service "${service.name}" exited before becoming ready.`),
      );
    }
    try {
      if ((yield* guarded(service.ready())) && isAlive()) return;
    } catch (error) {
      lastError = error;
    }
    yield* Effect.sleep(intervalMs);
  }
  return yield* Effect.fail(
    new Error(
      `Service "${service.name}" did not become ready within ${timeoutMs}ms${lastError ? `: ${lastError.message}` : ""}`,
    ),
  );
});

export function resolveDependencyOrder(registry, requestedNames) {
  const visited = new Set();
  const visiting = new Set();
  const ordered = [];

  function visit(name) {
    if (visited.has(name)) return;
    if (visiting.has(name)) {
      throw new Error(`Circular service dependency involving "${name}"`);
    }
    const service = registry.get(name);
    if (!service) {
      throw new Error(
        `Unknown service "${name}". Available: ${[...registry.keys()].join(", ")}`,
      );
    }
    visiting.add(name);
    for (const dep of service.dependsOn ?? []) {
      if (requestedSet.has(dep)) visit(dep);
    }
    visiting.delete(name);
    visited.add(name);
    ordered.push(service);
  }

  const requestedSet = new Set(requestedNames);
  for (const name of requestedNames) visit(name);
  return ordered;
}

export function buildChildEnv(serviceEnv) {
  const env = {
    ...withoutInstallationAccess(process.env),
    ...(serviceEnv ?? {}),
  };
  for (const key of LAUNCHER_ONLY_ENV_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(serviceEnv ?? {}, key)) {
      delete env[key];
    }
  }
  return env;
}

export const stopProcessTree = Effect.fnUntraced(function* (
  pid,
  signal = "SIGTERM",
  graceMs = STOP_WINDOW_MS.supervisor,
) {
  if (!isPidAlive(pid)) return;
  const tryKill = (target, sig) => {
    try {
      process.kill(target, sig);
      return true;
    } catch {
      return false;
    }
  };
  // Negative PID signals the detached process group when available.
  if (!tryKill(-pid, signal)) {
    tryKill(pid, signal);
  }
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return;
    yield* Effect.sleep(200);
  }
  if (!tryKill(-pid, "SIGKILL")) {
    tryKill(pid, "SIGKILL");
  }
  const killDeadline = Date.now() + 3_000;
  while (Date.now() < killDeadline && isPidAlive(pid)) {
    yield* Effect.sleep(100);
  }
});
