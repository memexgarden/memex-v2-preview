import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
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

export async function getServicesStatus({ config, registry }) {
  const rows = [];
  const activatorState = await readActivatorState(config);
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
              ? Boolean(await checkProxiedBackendReady(managed.readyCheck))
              : Boolean(await service.ready());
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

    const record = await readServiceState(config, service.name);
    const running = Boolean(record);
    let healthy = false;
    if (running) {
      try {
        healthy = Boolean(await service.ready());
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
}

export async function tailServiceLogs({
  config,
  serviceName,
  follow = false,
  lines = 80,
}) {
  const logPath = logFilePath(config, serviceName);
  if (!existsSync(logPath)) {
    throw new Error(`No log file found for "${serviceName}" at ${logPath}`);
  }
  const args = ["-n", String(lines), ...(follow ? ["-f"] : []), logPath];
  const child = spawn("tail", args, { stdio: "inherit" });
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
}
