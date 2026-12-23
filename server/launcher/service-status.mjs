import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import process from "node:process";
import {
  ACTIVATOR_SERVICE_NAME,
  activatorLogPath,
  checkProxiedBackendReady,
  readActivatorState,
} from "./activator.mjs";
import {
  ALL_SOCKET_SLEEP_SERVICES,
  resolveServiceIdleSleepMinutes,
} from "./performance.mjs";
import {
  isPidAlive,
  logFilePath,
  readServiceState,
} from "./supervisor-common.mjs";

function hasAnySocketSleepService(config) {
  for (const serviceName of ALL_SOCKET_SLEEP_SERVICES) {
    if (resolveServiceIdleSleepMinutes(serviceName, config) > 0) {
      return true;
    }
  }
  return false;
}

export const getServicesStatus = Effect.fnUntraced(function* ({
  config,
  registry,
}) {
  const rows = [];
  const activatorState = yield* readActivatorState(config);
  for (const service of registry.values()) {
    const managed = activatorState?.services?.[service.name] ?? null;
    if (managed) {
      const managedState = managed.state || "sleeping";
      const managedPid =
        Number.isInteger(managed.pid) && isPidAlive(managed.pid)
          ? managed.pid
          : null;
      if (managedState === "sleeping") {
        rows.push({
          name: service.name,
          state: "sleeping",
          healthy: true,
          pid: null,
          activatorPid: activatorState.pid,
          port: managed.listenPort ?? service.port ?? null,
          ...(managed.backendPort ? { backendPort: managed.backendPort } : {}),
          logPath: logFilePath(config, service.name),
        });
        continue;
      }
      if (managedState === "starting" || managedState === "stopping") {
        rows.push({
          name: service.name,
          state: managedState,
          healthy: false,
          pid: managedPid,
          activatorPid: activatorState.pid,
          port: managed.listenPort ?? service.port ?? null,
          ...(managed.backendPort ? { backendPort: managed.backendPort } : {}),
          logPath: logFilePath(config, service.name),
        });
        continue;
      }
      if (managedState === "running" && managedPid !== null) {
        let healthy = false;
        try {
          healthy =
            managed.kind === "proxied" && managed.readyCheck
              ? Boolean(
                  yield* guarded(checkProxiedBackendReady(managed.readyCheck)),
                )
              : Boolean(yield* guarded(service.ready()));
        } catch {
          healthy = false;
        }
        rows.push({
          name: service.name,
          state: "running",
          healthy,
          pid: managedPid,
          activatorPid: activatorState.pid,
          port: managed.listenPort ?? service.port ?? null,
          ...(managed.backendPort ? { backendPort: managed.backendPort } : {}),
          logPath: logFilePath(config, service.name),
        });
        continue;
      }
      rows.push({
        name: service.name,
        state: managedState === "error" ? "error" : "stopped",
        healthy: false,
        pid: managedPid,
        activatorPid: activatorState.pid,
        port: managed.listenPort ?? service.port ?? null,
        ...(managed.backendPort ? { backendPort: managed.backendPort } : {}),
        ...(managed.error ? { error: managed.error } : {}),
        logPath: logFilePath(config, service.name),
      });
      continue;
    }

    const record = yield* readServiceState(config, service.name);
    const running = Boolean(record);
    let healthy = false;
    if (running) {
      try {
        healthy = Boolean(yield* guarded(service.ready()));
      } catch {
        healthy = false;
      }
    }
    rows.push({
      name: service.name,
      state: running ? "running" : "stopped",
      healthy: running ? healthy : false,
      pid: record?.pid ?? null,
      port: service.port ?? null,
      logPath: logFilePath(config, service.name),
    });
  }

  if (activatorState || hasAnySocketSleepService(config)) {
    const running = Boolean(activatorState);
    const managedStates = Object.values(activatorState?.services ?? {});
    const healthy =
      running &&
      activatorState.ready === true &&
      !managedStates.some((entry) => entry?.state === "error");
    rows.push({
      name: ACTIVATOR_SERVICE_NAME,
      state: running ? "running" : "stopped",
      healthy,
      pid: activatorState?.pid ?? null,
      port: null,
      logPath: activatorLogPath(config),
    });
  }

  return rows;
});

export const tailServiceLogs = Effect.fnUntraced(function* ({
  config,
  serviceName,
  follow = false,
  lines = 80,
}) {
  const logPath = logFilePath(config, serviceName);
  if (follow && ALL_SOCKET_SLEEP_SERVICES.has(serviceName)) {
    // A sleeping service creates its log only when it first wakes.
    closeSync(openSync(logPath, "a", 0o600));
  }
  if (!existsSync(logPath)) {
    return yield* Effect.fail(
      new Error(`No log file found for "${serviceName}" at ${logPath}`),
    );
  }
  const args = ["-n", String(lines), ...(follow ? ["-f"] : []), logPath];
  const child = spawn("tail", args, { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => child.kill());
  }
  yield* io(
    () =>
      new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", resolve);
      }),
  );
});
