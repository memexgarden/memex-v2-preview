import { Effect, Exit } from "effect";
import { io } from "./io.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import process from "node:process";
import {
  ACTIVATOR_SERVICE_NAME,
  activatorPidFilePath,
  activatorSpecPath,
  readActivatorState,
} from "./activator.mjs";
import { assertRuntimeAccess } from "./service-access.mjs";
import { activatorStopWindowMs, serviceStopWindowMs } from "./stop-windows.mjs";
import { privateWrite, readJson } from "./config.mjs";
import {
  ALL_SOCKET_SLEEP_SERVICES,
  resolveIdleSleepMinutes,
  resolveServiceIdleSleepMinutes,
} from "./performance.mjs";
import {
  assertPortAvailable,
  assertServicePortsAvailable,
  isPortListeningOnLoopback,
} from "./supervisor-ports.mjs";
import {
  resolveDependencyOrder,
  buildChildEnv,
  waitForReady,
  stopProcessTree,
  isPidAlive,
  pidFilePath,
  readServiceState,
  watchdogSpecPath,
} from "./supervisor-common.mjs";
import {
  hasAnyLiveManagedProcessEffect,
  stopLocalIdleMonitorEffect,
  syncLocalIdleMonitorEffect,
} from "./idle-shutdown.mjs";
import {
  spawnDetachedService,
  ensureActivatorForServices,
} from "./detached-services.mjs";
export {
  readServiceState,
  waitForReady,
  resolveDependencyOrder,
  buildChildEnv,
} from "./supervisor-common.mjs";
export { getServicesStatus, tailServiceLogs } from "./service-status.mjs";

export {
  assertPortAvailable,
  assertServicePortsAvailable,
  isPortListeningOnLoopback,
};

export function detectSocketActivationFds(
  env = process.env,
  expectedPid = process.pid,
) {
  const rawListenFds = env.LISTEN_FDS?.trim() ?? "";
  const rawListenPid = env.LISTEN_PID?.trim() ?? "";
  if (
    /^\d+$/.test(rawListenFds) &&
    /^\d+$/.test(rawListenPid) &&
    Number(rawListenFds) >= 1 &&
    Number(rawListenPid) === expectedPid
  ) {
    return Number(rawListenFds);
  }
  return 0;
}

export const startServices = Effect.fnUntraced(function* ({
  config,
  registry,
  targets,
  foreground = false,
  noDeps = false,
  log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
  const requested =
    !targets || targets.length === 0 || targets.includes("all")
      ? [...registry.keys()]
      : targets;
  const ordered = noDeps
    ? requested.map((name) => {
        const service = registry.get(name);
        if (!service) {
          throw new Error(
            `Unknown service "${name}". Available: ${[...registry.keys()].join(", ")}`,
          );
        }
        return service;
      })
    : resolveDependencyOrder(registry, requested);

  if (!foreground) {
    const idleSleepMinutes = resolveIdleSleepMinutes(config);
    const sleepingServices = ordered.filter(
      (service) =>
        ALL_SOCKET_SLEEP_SERVICES.has(service.name) &&
        resolveServiceIdleSleepMinutes(service.name, config) > 0,
    );

    if (sleepingServices.length === 0) {
      const started = [];
      for (const service of ordered) {
        started.push(yield* spawnDetachedService(config, service, log));
      }
      yield* syncLocalIdleMonitorEffect(config, { log });
      return started;
    }

    const sleepingNames = new Set(
      sleepingServices.map((service) => service.name),
    );
    const dependsOnSleeping = (service, seen = new Set()) => {
      if (seen.has(service.name)) return false;
      seen.add(service.name);
      for (const depName of service.dependsOn ?? []) {
        if (sleepingNames.has(depName)) return true;
        const dep = registry.get(depName);
        if (dep && dependsOnSleeping(dep, seen)) return true;
      }
      return false;
    };

    const preActivatorServices = [];
    const postActivatorServices = [];
    for (const service of ordered) {
      if (sleepingNames.has(service.name)) continue;
      if (dependsOnSleeping(service)) {
        postActivatorServices.push(service);
      } else {
        preActivatorServices.push(service);
      }
    }

    const started = [];
    for (const service of preActivatorServices) {
      started.push(yield* spawnDetachedService(config, service, log));
    }
    const armed = yield* ensureActivatorForServices(
      config,
      sleepingServices,
      idleSleepMinutes,
      log,
    );
    started.push(...armed);
    for (const service of postActivatorServices) {
      started.push(yield* spawnDetachedService(config, service, log));
    }
    yield* syncLocalIdleMonitorEffect(config, { log });
    return started;
  }

  // Foreground supervision mode (used by Railway single-service containers,
  // systemd units, and interactive local debugging).
  const children = [];
  const sidecarController = new AbortController();
  const sidecarPromises = [];
  let shuttingDown = false;

  const isChildRunning = (child) =>
    child.pid !== undefined &&
    child.exitCode === null &&
    child.signalCode === null;

  let shutdownPromise;
  const shutdown = (reason) => {
    if (shutdownPromise) return shutdownPromise;
    shuttingDown = true;
    sidecarController.abort();
    shutdownPromise = Effect.runPromise(
      Effect.gen(function* () {
        log(`Stopping ${children.length} service(s) after ${reason}.`);
        for (const { service, child } of children.toReversed()) {
          if (isChildRunning(child) && !child.killed) {
            child.kill(service.stopSignal ?? "SIGTERM");
          }
        }
        yield* Effect.forEach(
          children,
          Effect.fnUntraced(function* ({ service, child }) {
            const deadline = Date.now() + serviceStopWindowMs(service);
            while (Date.now() < deadline && isChildRunning(child)) {
              yield* Effect.sleep(150);
            }
            if (isChildRunning(child)) child.kill("SIGKILL");
          }),
          { concurrency: "unbounded", discard: true },
        );
      }),
    );
    return shutdownPromise;
  };

  const onSignal = (signal) => {
    void shutdown(signal);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  let failureExitCode = 0;
  const supervise = Effect.gen(function* () {
    const socketActivationFds =
      ordered.length === 1
        ? detectSocketActivationFds(process.env, process.pid)
        : 0;

    for (const service of ordered) {
      if (shuttingDown) break;
      if (socketActivationFds === 0) {
        yield* assertServicePortsAvailable(service, config);
      }
      if (service.beforeStart) {
        yield* service.beforeStart();
      }
      if (shuttingDown) break;
      const childEnv = {
        ...buildChildEnv(service.env),
        MEMEX_STOP_WINDOW_MS: String(serviceStopWindowMs(service)),
      };
      assertRuntimeAccess(service.name, childEnv);
      const spawnCommand =
        socketActivationFds > 0 ? "/bin/sh" : service.command;
      const spawnArgs =
        socketActivationFds > 0
          ? [
              "-c",
              'export LISTEN_PID=$$; exec "$@"',
              "--",
              service.command,
              ...service.args,
            ]
          : service.args;
      const child = spawn(spawnCommand, spawnArgs, {
        cwd: service.cwd ?? config.repoRoot,
        env: childEnv,
        stdio:
          socketActivationFds > 0
            ? [
                "inherit",
                "inherit",
                "inherit",
                ...Array(socketActivationFds).fill("inherit"),
              ]
            : ordered.length === 1
              ? "inherit"
              : ["ignore", "pipe", "pipe"],
      });
      const entry = { service, child };
      children.push(entry);
      yield* io(() => once(child, "spawn"));

      if (ordered.length > 1) {
        const pipeLines = (stream, target) => {
          let buffer = "";
          stream.on("data", (chunk) => {
            buffer += chunk.toString("utf8");
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              target.write(`[${service.name}] ${line}\n`);
            }
          });
          stream.on("end", () => {
            if (buffer) {
              target.write(`[${service.name}] ${buffer}\n`);
            }
          });
        };
        pipeLines(child.stdout, process.stdout);
        pipeLines(child.stderr, process.stderr);
      }

      if (typeof service.sidecar === "function") {
        sidecarPromises.push(
          Promise.resolve(
            service.sidecar({
              signal: sidecarController.signal,
              log,
            }),
          ).catch((error) => {
            if (!sidecarController.signal.aborted) {
              log(
                `Sidecar for "${service.name}" failed: ${error instanceof Error ? error.message : String(error)}`,
              );
            }
          }),
        );
      }

      const allowCleanExit =
        ordered.length === 1 &&
        (socketActivationFds > 0 ||
          Number(childEnv.MEMEX_IDLE_SLEEP_MINUTES) > 0);
      child.once("exit", (code, signal) => {
        if (!shuttingDown) {
          if (allowCleanExit && code === 0 && !signal) {
            log(`Service "${service.name}" exited cleanly (code=0).`);
            shuttingDown = true;
            sidecarController.abort();
            return;
          }
          failureExitCode = code || 1;
          log(
            `Service "${service.name}" exited unexpectedly (code=${code}, signal=${signal}).`,
          );
          void shutdown("SIGTERM");
        }
      });

      if (ordered.length > 1) {
        yield* waitForReady(service, {
          timeoutMs: service.readyTimeoutMs ?? 120_000,
          isAlive: () => isChildRunning(child),
        });
        log(`${service.name} ready.`);
      }
    }

    yield* Effect.forEach(
      children,
      ({ child }) =>
        Effect.callback((resume) => {
          const done = () => resume(Effect.void);
          if (!isChildRunning(child)) return done();
          child.once("exit", done);
          return Effect.sync(() => child.off("exit", done));
        }),
      { concurrency: "unbounded", discard: true },
    );
    yield* io(() => shutdownPromise);
  });
  yield* Effect.onExit(supervise, (exit) =>
    Effect.ensuring(
      Effect.gen(function* () {
        if (Exit.isFailure(exit))
          yield* io(() => shutdown("a startup failure"));
        sidecarController.abort();
        yield* io(() => Promise.allSettled(sidecarPromises));
      }),
      Effect.sync(() => {
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
      }),
    ),
  );

  if (failureExitCode !== 0) {
    process.exitCode = failureExitCode;
  }
  return [];
});

export const stopServices = Effect.fnUntraced(function* ({
  config,
  registry,
  targets,
  log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
  const isAll = !targets || targets.length === 0 || targets.includes("all");
  const stopActivatorExplicitly =
    !isAll && targets.includes(ACTIVATOR_SERVICE_NAME);
  const serviceTargets = isAll
    ? [...registry.keys()]
    : targets.filter((name) => name !== ACTIVATOR_SERVICE_NAME);
  const ordered =
    serviceTargets.length > 0
      ? resolveDependencyOrder(registry, serviceTargets).toReversed()
      : [];

  const activatorState = yield* readActivatorState(config);
  if (activatorState) {
    if (isAll || stopActivatorExplicitly) {
      const managedNames = Object.keys(activatorState.services ?? {});
      log(
        `Stopping ${ACTIVATOR_SERVICE_NAME} (PID ${activatorState.pid}${managedNames.length > 0 ? `, managing: ${managedNames.join(", ")}` : ""})...`,
      );
      yield* stopProcessTree(
        activatorState.pid,
        "SIGTERM",
        activatorStopWindowMs(
          [...registry.values()].filter(({ name }) =>
            managedNames.includes(name),
          ),
        ),
      );
      yield* Effect.ignore(
        io(() => rm(activatorPidFilePath(config), { force: true })),
      );
      yield* Effect.ignore(
        io(() => rm(activatorSpecPath(config), { force: true })),
      );
      log(`${ACTIVATOR_SERVICE_NAME} stopped.`);
    } else {
      const managedToStop = ordered.filter((service) =>
        Boolean(activatorState.services?.[service.name]),
      );
      if (managedToStop.length > 0) {
        const removeNames = new Set(
          managedToStop.map((service) => service.name),
        );
        const specPath = activatorSpecPath(config);
        const currentSpec = yield* readJson(specPath, null);
        const remainingSpecs = (currentSpec?.services ?? []).filter(
          (entry) => !removeNames.has(entry.name),
        );

        if (remainingSpecs.length === 0) {
          log(
            `Stopping ${ACTIVATOR_SERVICE_NAME} (PID ${activatorState.pid}) after removing [${[...removeNames].join(", ")}]...`,
          );
          yield* stopProcessTree(
            activatorState.pid,
            "SIGTERM",
            activatorStopWindowMs(managedToStop),
          );
          yield* Effect.ignore(
            io(() =>
              rm(activatorPidFilePath(config), {
                force: true,
              }),
            ),
          );
          yield* Effect.ignore(io(() => rm(specPath, { force: true })));
          log(`${ACTIVATOR_SERVICE_NAME} stopped.`);
        } else {
          const nextSpec = {
            ...currentSpec,
            services: remainingSpecs,
          };
          yield* privateWrite(
            specPath,
            `${JSON.stringify(nextSpec, null, 2)}\n`,
          );
          try {
            process.kill(activatorState.pid, "SIGHUP");
          } catch {
            // Activator exited concurrently; handled below.
          }
          const deadline = Date.now() + activatorStopWindowMs(managedToStop);
          let confirmed = false;
          while (Date.now() < deadline) {
            const state = yield* readActivatorState(config);
            if (
              state?.pid === activatorState.pid &&
              [...removeNames].every((name) => !state.services?.[name])
            ) {
              confirmed = true;
              break;
            }
            if (!isPidAlive(activatorState.pid)) break;
            yield* Effect.sleep(100);
          }
          if (confirmed) {
            for (const name of removeNames) {
              yield* Effect.ignore(
                io(() =>
                  rm(pidFilePath(config, name), {
                    force: true,
                  }),
                ),
              );
              log(`${name} stopped (removed from activator).`);
            }
          } else if (isPidAlive(activatorState.pid)) {
            return yield* Effect.fail(
              new Error(
                `Timed out waiting for the activator to remove ${[...removeNames].join(", ")}.`,
              ),
            );
          }
        }
      }
    }
  }

  for (const service of ordered) {
    const record = yield* readServiceState(config, service.name);
    if (!record) continue;
    if (Number.isInteger(record.supervisorPid)) {
      log(
        `Stopping ${service.name} (PID ${record.pid}, watchdog ${record.supervisorPid})...`,
      );
      yield* stopProcessTree(record.supervisorPid, "SIGTERM");
      if (isPidAlive(record.pid)) {
        yield* stopProcessTree(
          record.pid,
          service.stopSignal ?? "SIGTERM",
          serviceStopWindowMs(service),
        );
      }
    } else {
      log(`Stopping ${service.name} (PID ${record.pid})...`);
      yield* stopProcessTree(
        record.pid,
        service.stopSignal ?? "SIGTERM",
        serviceStopWindowMs(service),
      );
    }
    yield* Effect.ignore(
      io(() => rm(pidFilePath(config, service.name), { force: true })),
    );
    yield* Effect.ignore(
      io(() => rm(watchdogSpecPath(config, service.name), { force: true })),
    );
    log(`${service.name} stopped.`);
  }

  if (isAll || !(yield* hasAnyLiveManagedProcessEffect(config.pidsDir))) {
    yield* stopLocalIdleMonitorEffect(config, { log });
  }
});
