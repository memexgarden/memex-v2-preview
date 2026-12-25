import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import net from "node:net";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  activatorLogPath,
  activatorPidFilePath,
  activatorSpecPath,
  buildActivatorServiceSpec,
  readActivatorState,
} from "./activator.mjs";
import {
  resolveLocalIdleActivityFile,
  withLocalIdleActivityEnv,
} from "./idle-activity.mjs";
import { assertRuntimeAccess } from "./service-access.mjs";
import { privateWrite, readJson } from "./config.mjs";
import { resolveServiceIdleSleepMinutes } from "./performance.mjs";
import { serviceStopWindowMs } from "./stop-windows.mjs";
import {
  assertPortAvailable,
  assertServicePortsAvailable,
} from "./supervisor-ports.mjs";
import {
  readServiceState,
  logFilePath,
  pidFilePath,
  watchdogSpecPath,
  buildChildEnv,
  waitForReady,
  isPidAlive,
  stopProcessTree,
} from "./supervisor-common.mjs";

const WATCHDOG_ENTRY_PATH = fileURLToPath(
  new URL("./watchdog.mjs", import.meta.url),
);
const ACTIVATOR_ENTRY_PATH = fileURLToPath(
  new URL("./activator.mjs", import.meta.url),
);

function servicePorts(service) {
  return [
    service.port,
    ...(Array.isArray(service.extraPorts) ? service.extraPorts : []),
  ].filter((port) => Number.isInteger(port) && port > 0);
}

// Binds a service's ports for its watchdog to hold across restarts (the local
// counterpart of a systemd socket unit). Fd order follows service.port, then
// service.extraPorts.
const bindHeldListenSockets = Effect.fnUntraced(function* (service) {
  const servers = [];
  try {
    for (const port of servicePorts(service)) {
      const server = net.createServer();
      yield* guarded(
        io(
          () =>
            new Promise((resolve, reject) => {
              server.once("error", reject);
              server.listen(
                { host: "127.0.0.1", port, exclusive: true },
                () => {
                  server.off("error", reject);
                  resolve();
                },
              );
            }),
        ),
      );
      servers.push(server);
      const fd = server._handle?.fd;
      if (!Number.isInteger(fd) || fd < 0) {
        throw new Error(
          `Node did not expose a listening socket fd for "${service.name}" on 127.0.0.1:${port}`,
        );
      }
    }
  } catch (error) {
    for (const server of servers) server.close();
    return yield* Effect.fail(error);
  }
  return servers;
});

export const spawnDetachedService = Effect.fnUntraced(
  function* (config, service, log) {
    const existing = yield* readServiceState(config, service.name);
    if (existing) {
      log(`${service.name} is already running (PID ${existing.pid}).`);
      return existing;
    }
    assertRuntimeAccess(service.name, service.env ?? {});
    yield* assertServicePortsAvailable(service, config);
    if (service.beforeStart) {
      yield* service.beforeStart();
    }
    yield* io(() => mkdir(config.logsDir, { recursive: true, mode: 0o700 }));
    yield* io(() => mkdir(config.pidsDir, { recursive: true, mode: 0o700 }));
    const logPath = logFilePath(config, service.name);
    const pidPath = pidFilePath(config, service.name);

    if (service.restartOnExit) {
      const specPath = watchdogSpecPath(config, service.name);
      const spec = {
        name: service.name,
        command: service.command,
        args: service.args,
        cwd: service.cwd ?? config.repoRoot,
        env: withLocalIdleActivityEnv(service, config),
        logPath,
        pidFile: pidPath,
        port: service.port ?? null,
        stopSignal: service.stopSignal ?? "SIGTERM",
        restartDelayMs: service.restartDelayMs ?? 1_000,
      };
      if (service.holdListenSockets) {
        spec.listenFdCount = servicePorts(service).length;
      }
      yield* privateWrite(specPath, `${JSON.stringify(spec, null, 2)}\n`);
      // Bound right before the spawn so this process holds them only briefly.
      const heldSockets = service.holdListenSockets
        ? yield* bindHeldListenSockets(service)
        : [];
      let watchdog;
      try {
        watchdog = spawn(process.execPath, [WATCHDOG_ENTRY_PATH, specPath], {
          cwd: service.cwd ?? config.repoRoot,
          env: buildChildEnv({}),
          detached: true,
          stdio: [
            "ignore",
            "ignore",
            "ignore",
            ...heldSockets.map((server) => server._handle.fd),
          ],
        });
      } finally {
        // The watchdog now holds its own copies; this process must not
        // accept on them.
        for (const server of heldSockets) server.close();
      }
      let watchdogExited = false;
      let watchdogExitCode = null;
      watchdog.once("exit", (code) => {
        watchdogExited = true;
        watchdogExitCode = code;
      });
      watchdog.unref();

      // Wait briefly for the watchdog to spawn the service and write its PID file.
      let record = null;
      const pidDeadline = Date.now() + 10_000;
      // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- watchdogExited is mutated asynchronously by watchdog.once('exit') while awaiting
      while (Date.now() < pidDeadline && !watchdogExited) {
        record = yield* readJson(pidPath, null);
        if (record && record.supervisorPid === watchdog.pid) break;
        yield* Effect.sleep(50);
      }
      log(
        `Started ${service.name} (PID ${record?.pid ?? watchdog.pid}, watchdog ${watchdog.pid}${service.port ? `, port ${service.port}` : ""}); waiting for readiness...`,
      );
      try {
        yield* guarded(
          waitForReady(service, {
            timeoutMs: service.readyTimeoutMs ?? 120_000,
            isAlive: () => !watchdogExited && isPidAlive(watchdog.pid),
          }),
        );
        const latestRecord = (yield* guarded(readJson(pidPath, null))) ?? {
          name: service.name,
          pid: record?.pid ?? watchdog.pid,
          supervisorPid: watchdog.pid,
          port: service.port ?? null,
          command: service.command,
          args: service.args,
          logPath,
          startedAt: new Date().toISOString(),
        };
        log(`${service.name} ready.`);
        return latestRecord;
      } catch (error) {
        const tail = yield* io(() =>
          readFile(logPath, "utf8")
            .then((text) => text.split(/\r?\n/).slice(-30).join("\n"))
            .catch(() => ""),
        );
        yield* Effect.ignore(stopProcessTree(watchdog.pid, "SIGTERM"));
        yield* Effect.ignore(io(() => rm(pidPath, { force: true })));
        yield* Effect.ignore(io(() => rm(specPath, { force: true })));
        return yield* Effect.fail(
          new Error(
            `${error.message}${watchdogExitCode !== null ? ` (exit code ${watchdogExitCode})` : ""}\n--- tail ${logPath} ---\n${tail}`,
          ),
        );
      }
    }

    const outStream = createWriteStream(logPath, { flags: "a", mode: 0o600 });
    yield* io(
      () =>
        new Promise((resolve, reject) => {
          outStream.once("open", resolve);
          outStream.once("error", reject);
        }),
    );

    const child = spawn(service.command, service.args, {
      cwd: service.cwd ?? config.repoRoot,
      env: {
        ...buildChildEnv(withLocalIdleActivityEnv(service, config)),
        MEMEX_STOP_WINDOW_MS: String(serviceStopWindowMs(service)),
      },
      detached: true,
      stdio: ["ignore", outStream, outStream],
    });

    let exited = false;
    let exitCode = null;
    child.once("exit", (code) => {
      exited = true;
      exitCode = code;
    });

    const record = {
      name: service.name,
      pid: child.pid,
      port: service.port ?? null,
      stopSignal: service.stopSignal ?? "SIGTERM",
      command: service.command,
      args: service.args,
      logPath,
      startedAt: new Date().toISOString(),
    };
    yield* privateWrite(pidPath, `${JSON.stringify(record, null, 2)}\n`);
    child.unref();
    outStream.close();

    log(
      `Started ${service.name} (PID ${child.pid}${service.port ? `, port ${service.port}` : ""}); waiting for readiness...`,
    );
    try {
      yield* guarded(
        waitForReady(service, {
          timeoutMs: service.readyTimeoutMs ?? 120_000,
          isAlive: () => !exited && isPidAlive(child.pid),
        }),
      );
      log(`${service.name} ready.`);
      return record;
    } catch (error) {
      const tail = yield* io(() =>
        readFile(logPath, "utf8")
          .then((text) => text.split(/\r?\n/).slice(-30).join("\n"))
          .catch(() => ""),
      );
      yield* Effect.ignore(
        stopProcessTree(
          child.pid,
          service.stopSignal ?? "SIGTERM",
          serviceStopWindowMs(service),
        ),
      );
      yield* Effect.ignore(io(() => rm(pidPath, { force: true })));
      return yield* Effect.fail(
        new Error(
          `${error.message}${exitCode !== null ? ` (exit code ${exitCode})` : ""}\n--- tail ${logPath} ---\n${tail}`,
        ),
      );
    }
  },
);

export const ensureActivatorForServices = Effect.fnUntraced(
  function* (config, services, idleSleepMinutes, log) {
    const existingActivator = yield* readActivatorState(config);
    const specsToAdd = [];
    const alreadyManaged = [];

    for (const service of services) {
      const existingManaged = existingActivator?.services?.[service.name];
      if (existingManaged) {
        log(
          `${service.name} is already managed by activator (PID ${existingActivator.pid}, state=${existingManaged.state}).`,
        );
        alreadyManaged.push({
          name: service.name,
          pid: existingManaged.pid ?? null,
          activatorPid: existingActivator.pid,
          port: existingManaged.listenPort ?? service.port ?? null,
          logPath: logFilePath(config, service.name),
        });
        continue;
      }

      const existingStandalone = yield* readServiceState(config, service.name);
      if (existingStandalone) {
        return yield* Effect.fail(
          new Error(
            `Cannot arm "${service.name}" in idle-sleep activator: standalone process (PID ${existingStandalone.pid}) is already running. Stop it first.`,
          ),
        );
      }

      const serviceIdleSleepMinutes = resolveServiceIdleSleepMinutes(
        service.name,
        config,
      );
      const serviceSpec = buildActivatorServiceSpec(
        config,
        service,
        serviceIdleSleepMinutes,
      );
      const portsToCheck = [
        serviceSpec.listenPort,
        serviceSpec.backendPort,
        ...(Array.isArray(service.extraPorts) ? service.extraPorts : []),
      ].filter(
        (port, index, list) =>
          Number.isInteger(port) && port > 0 && list.indexOf(port) === index,
      );
      for (const port of portsToCheck) {
        yield* assertPortAvailable(port, service.name, config);
      }
      if (service.beforeStart) {
        yield* service.beforeStart();
      }
      specsToAdd.push(serviceSpec);
    }

    if (specsToAdd.length === 0) {
      return alreadyManaged;
    }

    yield* io(() => mkdir(config.logsDir, { recursive: true, mode: 0o700 }));
    yield* io(() => mkdir(config.pidsDir, { recursive: true, mode: 0o700 }));
    const specPath = activatorSpecPath(config);
    const pidPath = activatorPidFilePath(config);
    const logPath = activatorLogPath(config);

    const addedNames = specsToAdd.map((entry) => entry.name);
    let activatorRecord = null;

    const activityFile = resolveLocalIdleActivityFile(config);
    if (existingActivator) {
      const currentSpec = yield* readJson(specPath, null);
      const existingSpecs = Array.isArray(currentSpec?.services)
        ? currentSpec.services
        : [];
      const mergedByName = new Map(
        existingSpecs.map((entry) => [
          entry.name,
          entry.idleSleepMinutes !== undefined
            ? entry
            : currentSpec?.idleSleepMinutes > 0
              ? {
                  ...entry,
                  idleSleepMinutes: currentSpec.idleSleepMinutes,
                }
              : entry,
        ]),
      );
      for (const entry of specsToAdd) {
        mergedByName.set(entry.name, entry);
      }
      const nextSpec = {
        pidFile: pidPath,
        logPath,
        idleSleepMinutes,
        ...(activityFile ? { activityFile } : {}),
        services: [...mergedByName.values()],
      };
      yield* privateWrite(specPath, `${JSON.stringify(nextSpec, null, 2)}\n`);
      try {
        process.kill(existingActivator.pid, "SIGHUP");
      } catch (error) {
        return yield* Effect.fail(
          new Error(
            `Failed to signal idle-sleep activator (PID ${existingActivator.pid}) to reload: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }

      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        if (!isPidAlive(existingActivator.pid)) {
          break;
        }
        const state = yield* readJson(pidPath, null);
        if (
          state &&
          state.pid === existingActivator.pid &&
          state.ready === true &&
          addedNames.every((name) => Boolean(state.services?.[name]))
        ) {
          activatorRecord = state;
          break;
        }
        yield* Effect.sleep(50);
      }

      if (!activatorRecord) {
        const tail = yield* io(() =>
          readFile(logPath, "utf8")
            .then((text) => text.split(/\r?\n/).slice(-30).join("\n"))
            .catch(() => ""),
        );
        return yield* Effect.fail(
          new Error(
            `Idle-sleep activator (PID ${existingActivator.pid}) did not arm [${addedNames.join(", ")}] within 15000ms.\n--- tail ${logPath} ---\n${tail}`,
          ),
        );
      }
    } else {
      const spec = {
        pidFile: pidPath,
        logPath,
        idleSleepMinutes,
        ...(activityFile ? { activityFile } : {}),
        services: specsToAdd,
      };
      yield* privateWrite(specPath, `${JSON.stringify(spec, null, 2)}\n`);

      const outStream = createWriteStream(logPath, {
        flags: "a",
        mode: 0o600,
      });
      yield* io(
        () =>
          new Promise((resolve, reject) => {
            outStream.once("open", resolve);
            outStream.once("error", reject);
          }),
      );

      const child = spawn(process.execPath, [ACTIVATOR_ENTRY_PATH, specPath], {
        cwd: config.repoRoot,
        env: buildChildEnv({}),
        detached: true,
        stdio: ["ignore", outStream, outStream],
      });

      let exited = false;
      let exitCode = null;
      child.once("exit", (code) => {
        exited = true;
        exitCode = code;
      });
      child.unref();
      outStream.close();

      const deadline = Date.now() + 15_000;
      // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- exited is mutated asynchronously by child.once('exit') while awaiting
      while (Date.now() < deadline && !exited) {
        const state = yield* readJson(pidPath, null);
        if (
          state &&
          state.pid === child.pid &&
          state.ready === true &&
          addedNames.every((name) => Boolean(state.services?.[name]))
        ) {
          activatorRecord = state;
          break;
        }
        yield* Effect.sleep(50);
      }

      if (!activatorRecord) {
        const tail = yield* io(() =>
          readFile(logPath, "utf8")
            .then((text) => text.split(/\r?\n/).slice(-30).join("\n"))
            .catch(() => ""),
        );
        yield* Effect.ignore(stopProcessTree(child.pid, "SIGTERM"));
        yield* Effect.ignore(io(() => rm(pidPath, { force: true })));
        yield* Effect.ignore(io(() => rm(specPath, { force: true })));
        return yield* Effect.fail(
          new Error(
            `Idle-sleep activator failed to arm [${addedNames.join(", ")}]${exitCode !== null ? ` (exit code ${exitCode})` : ""}.\n--- tail ${logPath} ---\n${tail}`,
          ),
        );
      }
    }

    log(
      `Armed idle-sleep activator (PID ${activatorRecord.pid}): ${specsToAdd.map((entry) => `${entry.name}:${entry.listenPort}(${entry.idleSleepMinutes ?? idleSleepMinutes}m)`).join(", ")}.`,
    );

    return [
      ...alreadyManaged,
      ...specsToAdd.map((entry) => ({
        name: entry.name,
        pid: activatorRecord.services?.[entry.name]?.pid ?? null,
        activatorPid: activatorRecord.pid,
        port: entry.listenPort,
        logPath: entry.logPath,
      })),
    ];
  },
);
