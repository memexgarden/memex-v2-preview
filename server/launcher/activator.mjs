import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
  NATIVE_SOCKET_SLEEP_SERVICES,
  PROXIED_SOCKET_SLEEP_SERVICES,
  resolveProxiedBackendPort,
  resolveServiceIdleSleepMinutes,
  resolveSocketListenPort,
} from "./performance.mjs";
import {
  ACTIVATOR_SERVICE_NAME,
  activatorLogPath,
  activatorPidFilePath,
  activatorSpecPath,
  readActivatorState,
} from "./activator-paths.mjs";
import {
  resolveSpecIdleSleepMinutes,
  writeJsonAtomic,
  logError,
  logInfo,
} from "./activator-common.mjs";
import { createThrottledActivityToucher } from "./idle-activity.mjs";
import { createNativeServiceController } from "./native-controller.mjs";
import { createProxiedServiceController } from "./proxied-controller.mjs";
import { serviceStopWindowMs } from "./stop-windows.mjs";
export { checkProxiedBackendReady } from "./activator-common.mjs";

export {
  ACTIVATOR_SERVICE_NAME,
  activatorLogPath,
  activatorPidFilePath,
  activatorSpecPath,
  readActivatorState,
};

export function buildActivatorServiceSpec(
  config,
  service,
  explicitIdleSleepMinutes = null,
) {
  const listenPort = resolveSocketListenPort(service.name, config);
  const logPath = path.join(config.logsDir, `${service.name}.log`);
  const pidFile = path.join(config.pidsDir, `${service.name}.json`);
  const resolvedIdleSleepMinutes =
    explicitIdleSleepMinutes !== null && explicitIdleSleepMinutes !== undefined
      ? Number(explicitIdleSleepMinutes)
      : resolveServiceIdleSleepMinutes(service.name, config);
  const baseSpec = {
    name: service.name,
    listenPort,
    ...(Number.isInteger(resolvedIdleSleepMinutes) &&
    resolvedIdleSleepMinutes > 0
      ? { idleSleepMinutes: resolvedIdleSleepMinutes }
      : {}),
    command: service.command,
    args: Array.isArray(service.args) ? service.args : [],
    cwd: service.cwd ?? config.repoRoot,
    logPath,
    pidFile,
    stopSignal: service.stopSignal ?? "SIGTERM",
    readyTimeoutMs: service.readyTimeoutMs ?? 120_000,
  };

  if (NATIVE_SOCKET_SLEEP_SERVICES.has(service.name)) {
    return {
      ...baseSpec,
      kind: "native",
      stopWindowMs: serviceStopWindowMs(service),
      env: { ...(service.env ?? {}) },
    };
  }

  if (PROXIED_SOCKET_SLEEP_SERVICES.has(service.name)) {
    const backendPort = resolveProxiedBackendPort(
      service.name,
      config,
      listenPort,
    );
    const env = { ...(service.env ?? {}) };
    let args = baseSpec.args;
    let readyCheck;
    if (service.name === "qdrant") {
      env.QDRANT_PORT = String(backendPort);
      env.QDRANT__SERVICE__HTTP_PORT = String(backendPort);
      readyCheck = {
        type: "qdrant",
        port: backendPort,
        useTls: Boolean(config.qdrantUseTls),
        certPath: config.qdrantCertPath,
        apiKey: config.credentials.qdrantApiKey,
      };
    } else if (service.name === "realtime") {
      env.REALTIME_INTERNAL_PORT = String(backendPort);
      readyCheck = {
        type: "realtime",
        port: backendPort,
        tenantName: config.env.SELF_HOST_TENANT_NAME || "realtime-dev",
      };
    } else if (service.name === "rest") {
      env.PGRST_SERVER_PORT = String(backendPort);
      // PostgREST answers /ready on its admin port only once its schema
      // cache has loaded, so a wake never serves a stale schema.
      readyCheck = {
        type: "rest",
        adminPort: config.ports.restAdmin,
      };
    } else if (service.name === "object-storage") {
      // The registry passes versitygw's listen address in --port.
      args = args.map((arg, index) =>
        index > 0 && args[index - 1] === "--port"
          ? `127.0.0.1:${backendPort}`
          : arg,
      );
      readyCheck = {
        type: "object-storage",
        port: backendPort,
      };
    }
    return {
      ...baseSpec,
      kind: "proxied",
      backendPort,
      args,
      env,
      readyCheck,
    };
  }

  throw new Error(
    `Service "${service.name}" is not configured for idle-sleep activation`,
  );
}

function parseTopLevelIdleSleepMinutes(raw) {
  if (raw === undefined || raw === null || raw === "") return 0;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

const runActivatorProcess = Effect.fnUntraced(function* (specPath) {
  let spec = JSON.parse(yield* io(() => readFile(specPath, "utf8")));
  const initialServices = Array.isArray(spec.services) ? spec.services : [];
  let idleSleepMinutes = parseTopLevelIdleSleepMinutes(spec.idleSleepMinutes);
  if (initialServices.length === 0 && idleSleepMinutes <= 0) {
    return yield* Effect.fail(
      new Error(
        `Activator requires positive integer idleSleepMinutes (got ${JSON.stringify(spec.idleSleepMinutes)})`,
      ),
    );
  }
  for (const serviceSpec of initialServices) {
    const serviceIdle = resolveSpecIdleSleepMinutes(
      serviceSpec,
      idleSleepMinutes,
    );
    if (serviceIdle <= 0) {
      return yield* Effect.fail(
        new Error(
          `Activator service "${serviceSpec?.name ?? "unknown"}" requires positive integer idleSleepMinutes (got ${JSON.stringify(serviceSpec?.idleSleepMinutes ?? spec.idleSleepMinutes)})`,
        ),
      );
    }
  }

  yield* io(() =>
    mkdir(path.dirname(spec.pidFile), { recursive: true, mode: 0o700 }),
  );
  yield* io(() =>
    mkdir(path.dirname(spec.logPath), { recursive: true, mode: 0o700 }),
  );

  const startedAt = new Date().toISOString();
  const controllers = new Map();
  let shuttingDown = false;
  let ready = false;
  let stateWriteChain = Promise.resolve();

  const persistState = () => {
    const servicesState = {};
    for (const [name, controller] of controllers.entries()) {
      servicesState[name] = controller.snapshot();
    }
    const payload = {
      name: ACTIVATOR_SERVICE_NAME,
      pid: process.pid,
      ready,
      idleSleepMinutes,
      logPath: spec.logPath,
      specPath,
      startedAt,
      updatedAt: new Date().toISOString(),
      services: servicesState,
    };
    stateWriteChain = stateWriteChain
      .then(() => Effect.runPromise(writeJsonAtomic(spec.pidFile, payload)))
      .catch((error) => {
        logError(`Failed to persist activator state ${spec.pidFile}`, error);
      });
    return stateWriteChain;
  };

  const recordActivity = createThrottledActivityToucher(
    () => spec.activityFile,
    { run: Effect.runFork },
  );
  const ctx = {
    isShuttingDown: () => shuttingDown,
    getIdleSleepMinutes: () => idleSleepMinutes,
    persistState,
    recordActivity,
  };

  const createController = (serviceSpec) => {
    if (serviceSpec.kind === "native") {
      return createNativeServiceController(serviceSpec, ctx);
    }
    if (serviceSpec.kind === "proxied") {
      return createProxiedServiceController(serviceSpec, ctx);
    }
    throw new Error(
      `Unknown activator service kind "${String(serviceSpec.kind)}" for "${serviceSpec.name}"`,
    );
  };

  const shutdown = Effect.fnUntraced(function* (
    reason = "SIGTERM",
    exitCode = 0,
  ) {
    if (shuttingDown) return;
    shuttingDown = true;
    ready = false;
    logInfo(
      `Received ${reason}; stopping ${controllers.size} managed service(s)...`,
    );
    yield* Effect.forEach(
      controllers.values(),
      (controller) => Effect.exit(controller.stop()),
      { concurrency: "unbounded", discard: true },
    );
    controllers.clear();
    yield* io(() => stateWriteChain.catch(() => {}));
    yield* Effect.ignore(io(() => rm(spec.pidFile, { force: true })));
    yield* Effect.ignore(io(() => rm(specPath, { force: true })));
    logInfo("Activator stopped cleanly.");
    process.exit(exitCode);
  });

  let reloadChain = Promise.resolve();
  const reloadFromSpec = () => {
    reloadChain = reloadChain
      .then(() =>
        Effect.runPromise(
          Effect.gen(function* () {
            if (shuttingDown) return;
            const nextSpec = JSON.parse(
              yield* io(() => readFile(specPath, "utf8")),
            );
            if (nextSpec.idleSleepMinutes !== undefined) {
              const parsedTopLevel = Number(nextSpec.idleSleepMinutes);
              if (Number.isInteger(parsedTopLevel) && parsedTopLevel >= 0) {
                idleSleepMinutes = parsedTopLevel;
              }
            }
            const nextByName = new Map(
              (nextSpec.services ?? []).map((entry) => [entry.name, entry]),
            );
            for (const [name, controller] of controllers.entries()) {
              if (!nextByName.has(name)) {
                logInfo(`Reload: removing "${name}" from activator...`);
                controllers.delete(name);
                yield* controller.stop();
              }
            }
            for (const [name, serviceSpec] of nextByName.entries()) {
              const serviceIdle = resolveSpecIdleSleepMinutes(
                serviceSpec,
                idleSleepMinutes,
              );
              if (!controllers.has(name)) {
                if (serviceIdle <= 0) {
                  logError(
                    `Reload: skipping "${name}" with invalid idleSleepMinutes (${JSON.stringify(serviceSpec?.idleSleepMinutes ?? nextSpec.idleSleepMinutes)})`,
                  );
                  continue;
                }
                logInfo(`Reload: adding "${name}" to activator...`);
                const controller = createController(serviceSpec);
                yield* controller.arm();
                controllers.set(name, controller);
              } else if (serviceIdle > 0) {
                controllers.get(name)?.updateIdleSleepMinutes?.(serviceIdle);
              }
            }
            spec = nextSpec;
            if (controllers.size === 0) {
              logInfo(
                "Reload left 0 managed services; shutting down activator.",
              );
              yield* shutdown("empty-reload", 0);
              return;
            }
            yield* io(() => persistState());
          }),
        ),
      )
      .catch((error) => {
        logError("Reload from spec failed", error);
      });
  };

  process.once("SIGTERM", () => void Effect.runPromise(shutdown("SIGTERM", 0)));
  process.once("SIGINT", () => void Effect.runPromise(shutdown("SIGINT", 0)));
  process.on("SIGHUP", () => reloadFromSpec());
  process.on("uncaughtException", (error) => {
    logError("Uncaught exception in activator", error);
    void Effect.runPromise(shutdown("uncaughtException", 1));
  });
  process.on("unhandledRejection", (reason) => {
    logError("Unhandled promise rejection in activator", reason);
  });

  try {
    for (const serviceSpec of spec.services ?? []) {
      const controller = createController(serviceSpec);
      yield* guarded(controller.arm());
      controllers.set(serviceSpec.name, controller);
    }
  } catch (error) {
    logError("Activator startup failed while arming listeners", error);
    yield* shutdown("startup-failure", 1);
    return;
  }

  ready = true;
  yield* io(() => persistState());
  const serviceSummary = [...controllers.entries()]
    .map(([name, controller]) => {
      const minutes = controller.snapshot().idleSleepMinutes;
      return minutes ? `${name}(${minutes}m)` : name;
    })
    .join(", ");
  logInfo(
    `Activator ready (PID ${process.pid}, idleSleepMinutes=${idleSleepMinutes}, services=[${serviceSummary}]).`,
  );
});

// True through a symlinked install root too (/opt/memex/current).
const isEntrypoint = import.meta.main;

if (isEntrypoint) {
  const specPathArg = process.argv[2];
  if (!specPathArg) {
    process.stderr.write("Usage: node activator.mjs <spec.json>\n");
    process.exit(1);
  }
  Effect.runPromise(runActivatorProcess(specPathArg)).catch((error) => {
    logError("Fatal activator error", error);
    process.exit(1);
  });
}
