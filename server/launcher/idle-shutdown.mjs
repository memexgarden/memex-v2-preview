import { Effect } from "effect";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { writeJsonAtomic } from "./activator-common.mjs";
import { ACTIVATOR_SERVICE_NAME, isPidAlive } from "./activator-paths.mjs";
import { privateWrite, readJson } from "./config.mjs";
import {
  idleActivityFilePath,
  queryExternalPostgresActivityMsEffect,
  readStackActivityMsEffect,
  recordStackActivityEffect,
  resolveIdleMonitorPollIntervalMs,
  resolveLocalIdleShutdownMs,
  scanGatewayLogForActivityEffect,
} from "./idle-activity.mjs";
import { isProgramInstalled } from "./installer.mjs";
import { guarded, io } from "./io.mjs";
import {
  detectPlatform,
  loadManifest,
  programBinaryPath,
  resolveProgramEntry,
} from "./manifest.mjs";
import { SERVICE_RESTART_ORDER } from "./performance.mjs";
import { stopProcessTree } from "./supervisor-common.mjs";

export const IDLE_MONITOR_SERVICE_NAME = "idle-monitor";

const IDLE_MONITOR_ENTRY_PATH = fileURLToPath(import.meta.url);

export function idleMonitorPidFilePath(config) {
  return path.join(config.pidsDir, `${IDLE_MONITOR_SERVICE_NAME}.json`);
}

export function idleMonitorSpecPath(config) {
  return path.join(config.pidsDir, `${IDLE_MONITOR_SERVICE_NAME}.spec.json`);
}

export function idleMonitorLogPath(config) {
  return path.join(config.logsDir, `${IDLE_MONITOR_SERVICE_NAME}.log`);
}

function isServicePidFilename(filename) {
  if (!filename.endsWith(".json")) return false;
  if (filename.endsWith(".watchdog.json") || filename.endsWith(".spec.json")) {
    return false;
  }
  return (
    filename !== `${IDLE_MONITOR_SERVICE_NAME}.json` &&
    filename !== `${ACTIVATOR_SERVICE_NAME}.json`
  );
}

function sortServicesForShutdown(entries) {
  const orderIndex = new Map(
    SERVICE_RESTART_ORDER.map((name, index) => [name, index]),
  );
  return [...entries].sort((left, right) => {
    const leftIdx = orderIndex.get(left.name) ?? SERVICE_RESTART_ORDER.length;
    const rightIdx = orderIndex.get(right.name) ?? SERVICE_RESTART_ORDER.length;
    if (leftIdx !== rightIdx) return rightIdx - leftIdx;
    return left.name.localeCompare(right.name);
  });
}

const resolveOptionalPsqlBin = Effect.fnUntraced(function* (config) {
  if (!config?.cacheDir) return null;
  try {
    const manifest = yield* guarded(loadManifest());
    const entry = resolveProgramEntry(manifest, "postgres", detectPlatform());
    if (!(yield* guarded(isProgramInstalled(config.cacheDir, entry)))) {
      return null;
    }
    return programBinaryPath(config.cacheDir, entry, "psql");
  } catch {
    return null;
  }
});

export const hasAnyLiveManagedProcessEffect = Effect.fnUntraced(
  function* (pidsDir) {
    let filenames;
    try {
      filenames = yield* guarded(io(() => readdir(pidsDir)));
    } catch {
      return false;
    }

    const activatorPidPath = path.join(
      pidsDir,
      `${ACTIVATOR_SERVICE_NAME}.json`,
    );
    const activatorRecord = yield* Effect.orElseSucceed(
      readJson(activatorPidPath, null),
      () => null,
    );
    if (activatorRecord && isPidAlive(activatorRecord.pid)) {
      return true;
    }

    for (const filename of filenames) {
      if (!isServicePidFilename(filename)) continue;
      const record = yield* Effect.orElseSucceed(
        readJson(path.join(pidsDir, filename), null),
        () => null,
      );
      if (!record) continue;
      if (
        isPidAlive(record.pid) ||
        (Number.isInteger(record.supervisorPid) &&
          isPidAlive(record.supervisorPid))
      ) {
        return true;
      }
    }
    return false;
  },
);

export function hasAnyLiveManagedProcess(pidsDir) {
  return Effect.runPromise(hasAnyLiveManagedProcessEffect(pidsDir));
}

export const stopStackFromPidDirEffect = Effect.fnUntraced(function* ({
  pidsDir,
  activityFile = null,
  log = () => {},
} = {}) {
  const activatorPidPath = path.join(pidsDir, `${ACTIVATOR_SERVICE_NAME}.json`);
  const activatorSpecFile = path.join(
    pidsDir,
    `${ACTIVATOR_SERVICE_NAME}.spec.json`,
  );
  const activatorRecord = yield* Effect.orElseSucceed(
    readJson(activatorPidPath, null),
    () => null,
  );
  if (activatorRecord) {
    if (isPidAlive(activatorRecord.pid)) {
      log(`Stopping ${ACTIVATOR_SERVICE_NAME} (PID ${activatorRecord.pid})...`);
      yield* stopProcessTree(activatorRecord.pid, "SIGTERM", 20_000);
    }
    for (const [serviceName, serviceState] of Object.entries(
      activatorRecord.services ?? {},
    )) {
      if (isPidAlive(serviceState?.pid)) {
        log(
          `Stopping leftover activator child "${serviceName}" (PID ${serviceState.pid})...`,
        );
        yield* stopProcessTree(serviceState.pid, "SIGTERM", 10_000);
      }
    }
    yield* Effect.ignore(io(() => rm(activatorPidPath, { force: true })));
    yield* Effect.ignore(io(() => rm(activatorSpecFile, { force: true })));
  }

  let filenames = [];
  try {
    filenames = yield* guarded(io(() => readdir(pidsDir)));
  } catch {
    return;
  }

  const serviceEntries = [];
  for (const filename of filenames) {
    if (!isServicePidFilename(filename)) continue;
    const filePath = path.join(pidsDir, filename);
    const record = yield* Effect.orElseSucceed(
      readJson(filePath, null),
      () => null,
    );
    const name = record?.name || filename.replace(/\.json$/, "");
    serviceEntries.push({ name, filePath, record });
  }

  for (const entry of sortServicesForShutdown(serviceEntries)) {
    const { name, filePath, record } = entry;
    const watchdogSpec = path.join(pidsDir, `${name}.watchdog.json`);
    const stopSignal =
      record?.stopSignal || (name === "postgres" ? "SIGINT" : "SIGTERM");

    if (record && Number.isInteger(record.supervisorPid)) {
      if (isPidAlive(record.supervisorPid)) {
        log(
          `Stopping ${name} (PID ${record.pid}, watchdog ${record.supervisorPid})...`,
        );
        yield* stopProcessTree(record.supervisorPid, "SIGTERM");
      }
      const latestRecord = yield* Effect.orElseSucceed(
        readJson(filePath, null),
        () => null,
      );
      const pidsToCheck = new Set(
        [record.pid, latestRecord?.pid].filter((pid) => Number.isInteger(pid)),
      );
      for (const pid of pidsToCheck) {
        if (isPidAlive(pid)) {
          log(`Stopping remaining ${name} child (PID ${pid})...`);
          yield* stopProcessTree(pid, stopSignal);
        }
      }
    } else if (record && isPidAlive(record.pid)) {
      log(`Stopping ${name} (PID ${record.pid})...`);
      yield* stopProcessTree(record.pid, stopSignal);
    }

    yield* Effect.ignore(io(() => rm(filePath, { force: true })));
    yield* Effect.ignore(io(() => rm(watchdogSpec, { force: true })));
  }

  const remaining = yield* Effect.orElseSucceed(
    io(() => readdir(pidsDir)),
    () => [],
  );
  for (const filename of remaining) {
    if (filename.endsWith(".watchdog.json")) {
      yield* Effect.ignore(
        io(() => rm(path.join(pidsDir, filename), { force: true })),
      );
    }
  }
  if (activityFile) {
    yield* Effect.ignore(io(() => rm(activityFile, { force: true })));
  }
});

export function stopStackFromPidDir(options) {
  return Effect.runPromise(stopStackFromPidDirEffect(options));
}

export const readIdleMonitorStateEffect = Effect.fnUntraced(function* (config) {
  const pidFile = idleMonitorPidFilePath(config);
  const record = yield* Effect.orElseSucceed(
    readJson(pidFile, null),
    () => null,
  );
  if (!record) return null;
  if (!isPidAlive(record.pid)) {
    yield* Effect.ignore(io(() => rm(pidFile, { force: true })));
    yield* Effect.ignore(
      io(() => rm(idleMonitorSpecPath(config), { force: true })),
    );
    return null;
  }
  return record;
});

export function readIdleMonitorState(config) {
  return Effect.runPromise(readIdleMonitorStateEffect(config));
}

export const stopLocalIdleMonitorEffect = Effect.fnUntraced(function* (
  config,
  { log = () => {} } = {},
) {
  const existing = yield* readIdleMonitorStateEffect(config);
  if (existing) {
    log(`Stopping ${IDLE_MONITOR_SERVICE_NAME} (PID ${existing.pid})...`);
    yield* stopProcessTree(existing.pid, "SIGTERM", 5_000);
  }
  yield* Effect.ignore(
    io(() => rm(idleMonitorPidFilePath(config), { force: true })),
  );
  yield* Effect.ignore(
    io(() => rm(idleMonitorSpecPath(config), { force: true })),
  );
  yield* Effect.ignore(
    io(() => rm(idleActivityFilePath(config), { force: true })),
  );
});

export function stopLocalIdleMonitor(config, options) {
  return Effect.runPromise(stopLocalIdleMonitorEffect(config, options));
}

export const ensureLocalIdleMonitorEffect = Effect.fnUntraced(function* (
  config,
  { log = () => {}, psqlBin = null, pollIntervalMs = null } = {},
) {
  const idleTimeoutMs = resolveLocalIdleShutdownMs(config);
  if (idleTimeoutMs <= 0) {
    yield* stopLocalIdleMonitorEffect(config, { log });
    return null;
  }

  yield* io(() => mkdir(config.logsDir, { recursive: true, mode: 0o700 }));
  yield* io(() => mkdir(config.pidsDir, { recursive: true, mode: 0o700 }));

  const activityFile = idleActivityFilePath(config);
  yield* recordStackActivityEffect(activityFile, { source: "launcher-start" });

  const resolvedPollIntervalMs =
    Number.isInteger(pollIntervalMs) && pollIntervalMs > 0
      ? pollIntervalMs
      : resolveIdleMonitorPollIntervalMs(idleTimeoutMs);

  const pidFile = idleMonitorPidFilePath(config);
  const specFile = idleMonitorSpecPath(config);
  const logPath = idleMonitorLogPath(config);
  const gatewayLogPath = path.join(config.logsDir, "gateway.log");

  const nextSpec = {
    pidFile,
    specFile,
    logPath,
    pidsDir: config.pidsDir,
    activityFile,
    gatewayLogPath,
    idleTimeoutMs,
    pollIntervalMs: resolvedPollIntervalMs,
    postgresCheck: psqlBin
      ? {
          psqlBin,
          pgSocketDir: config.pgSocketDir,
          pgPort: config.ports?.postgres,
          pgUser: config.pgUser,
          pgDatabase: config.pgDatabase,
        }
      : null,
  };

  const existing = yield* readIdleMonitorStateEffect(config);
  if (existing) {
    const existingSpec = yield* Effect.orElseSucceed(
      readJson(specFile, null),
      () => null,
    );
    if (
      existingSpec &&
      existingSpec.idleTimeoutMs === nextSpec.idleTimeoutMs &&
      existingSpec.pollIntervalMs === nextSpec.pollIntervalMs &&
      existingSpec.pidsDir === nextSpec.pidsDir &&
      existingSpec.activityFile === nextSpec.activityFile &&
      existingSpec.gatewayLogPath === nextSpec.gatewayLogPath
    ) {
      return existing;
    }
    yield* stopProcessTree(existing.pid, "SIGTERM", 5_000);
    yield* Effect.ignore(io(() => rm(pidFile, { force: true })));
  }

  yield* privateWrite(specFile, `${JSON.stringify(nextSpec, null, 2)}\n`);

  const outStream = createWriteStream(logPath, { flags: "a", mode: 0o600 });
  yield* io(
    () =>
      new Promise((resolve, reject) => {
        outStream.once("open", resolve);
        outStream.once("error", reject);
      }),
  );

  const child = spawn(process.execPath, [IDLE_MONITOR_ENTRY_PATH, specFile], {
    cwd: config.repoRoot,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "",
    },
    detached: true,
    stdio: ["ignore", outStream, outStream],
  });

  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  child.unref();
  outStream.close();

  const deadline = Date.now() + 10_000;
  let record = null;
  // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- exited is mutated asynchronously by child.once('exit') while awaiting
  while (Date.now() < deadline && !exited) {
    const candidate = yield* Effect.orElseSucceed(
      readJson(pidFile, null),
      () => null,
    );
    if (candidate && candidate.pid === child.pid) {
      record = candidate;
      break;
    }
    yield* Effect.sleep(50);
  }

  if (!record) {
    yield* Effect.ignore(stopProcessTree(child.pid, "SIGTERM", 3_000));
    yield* Effect.ignore(io(() => rm(pidFile, { force: true })));
    yield* Effect.ignore(io(() => rm(specFile, { force: true })));
    return yield* Effect.fail(
      new Error(`Failed to start local idle shutdown monitor (${logPath}).`),
    );
  }

  const label =
    idleTimeoutMs % 60_000 === 0
      ? `${idleTimeoutMs / 60_000}m`
      : `${idleTimeoutMs}ms`;
  log(
    `Armed local idle auto-shutdown (PID ${record.pid}, timeout ${label}; set MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES=0 to disable).`,
  );
  return record;
});

export function ensureLocalIdleMonitor(config, options) {
  return Effect.runPromise(ensureLocalIdleMonitorEffect(config, options));
}

export const syncLocalIdleMonitorEffect = Effect.fnUntraced(function* (
  config,
  { log = () => {} } = {},
) {
  if (config?.mode !== "local") return null;
  if (resolveLocalIdleShutdownMs(config) <= 0) {
    yield* stopLocalIdleMonitorEffect(config, { log });
    return null;
  }
  const psqlBin = yield* resolveOptionalPsqlBin(config);
  return yield* ensureLocalIdleMonitorEffect(config, { log, psqlBin });
});

export function syncLocalIdleMonitor(config, options) {
  return Effect.runPromise(syncLocalIdleMonitorEffect(config, options));
}

const runIdleMonitorProcess = Effect.fnUntraced(function* (specPath) {
  const spec = JSON.parse(yield* io(() => readFile(specPath, "utf8")));
  const idleTimeoutMs = Number(spec.idleTimeoutMs);
  if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) {
    return yield* Effect.fail(
      new Error(
        `Idle monitor requires positive idleTimeoutMs (got ${JSON.stringify(spec.idleTimeoutMs)}).`,
      ),
    );
  }
  const pollIntervalMs =
    Number.isInteger(spec.pollIntervalMs) && spec.pollIntervalMs > 0
      ? spec.pollIntervalMs
      : resolveIdleMonitorPollIntervalMs(idleTimeoutMs);

  const log = (message) => {
    process.stdout.write(
      `[${IDLE_MONITOR_SERVICE_NAME} ${new Date().toISOString()}] ${message}\n`,
    );
  };

  let stopping = false;
  const stopController = new AbortController();
  const cleanupSelf = Effect.fnUntraced(function* () {
    yield* Effect.ignore(io(() => rm(spec.pidFile, { force: true })));
    yield* Effect.ignore(
      io(() => rm(spec.specFile || specPath, { force: true })),
    );
  });

  const onSignal = (signal) => {
    if (stopping) return;
    stopping = true;
    stopController.abort();
    log(`Received ${signal}; exiting without stopping stack.`);
  };
  process.once("SIGTERM", () => onSignal("SIGTERM"));
  process.once("SIGINT", () => onSignal("SIGINT"));

  yield* writeJsonAtomic(spec.pidFile, {
    name: IDLE_MONITOR_SERVICE_NAME,
    pid: process.pid,
    idleTimeoutMs,
    pollIntervalMs,
    logPath: spec.logPath,
    startedAt: new Date().toISOString(),
  });

  let gatewayLogOffset = 0;
  if (spec.gatewayLogPath) {
    const initialStat = yield* Effect.orElseSucceed(
      io(() => stat(spec.gatewayLogPath)),
      () => null,
    );
    if (initialStat && initialStat.size > 0) {
      gatewayLogOffset = initialStat.size;
    }
  }

  let lastActivityAt = Math.max(
    Date.now(),
    yield* readStackActivityMsEffect(spec.activityFile),
  );
  log(
    `Monitoring local stack in ${spec.pidsDir} (idleTimeoutMs=${idleTimeoutMs}, pollIntervalMs=${pollIntervalMs}).`,
  );

  // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by SIGTERM/SIGINT handlers while awaiting
  while (!stopping) {
    try {
      yield* guarded(
        io(() =>
          delay(pollIntervalMs, undefined, { signal: stopController.signal }),
        ),
      );
    } catch (error) {
      if (error && typeof error === "object" && error.name === "AbortError") {
        break;
      }
      return yield* Effect.fail(error);
    }
    if (stopping) break;

    if (!(yield* hasAnyLiveManagedProcessEffect(spec.pidsDir))) {
      log("All managed services are already stopped; exiting idle monitor.");
      yield* cleanupSelf();
      process.exit(0);
    }

    const recordedActivityMs = yield* readStackActivityMsEffect(
      spec.activityFile,
    );
    if (recordedActivityMs > lastActivityAt) {
      lastActivityAt = recordedActivityMs;
    }

    if (spec.gatewayLogPath) {
      const scan = yield* scanGatewayLogForActivityEffect(
        spec.gatewayLogPath,
        gatewayLogOffset,
      );
      gatewayLogOffset = scan.nextOffset;
      if (scan.sawActivity) {
        lastActivityAt = Date.now();
      }
    }

    if (Date.now() - lastActivityAt < idleTimeoutMs) {
      continue;
    }

    if (spec.postgresCheck) {
      const pgRecord = yield* Effect.orElseSucceed(
        readJson(path.join(spec.pidsDir, "postgres.json"), null),
        () => null,
      );
      if (pgRecord && isPidAlive(pgRecord.pid)) {
        const externalPgActivityMs =
          yield* queryExternalPostgresActivityMsEffect({
            ...spec.postgresCheck,
            idleTimeoutMs,
          });
        if (externalPgActivityMs > lastActivityAt) {
          lastActivityAt = externalPgActivityMs;
        }
        if (Date.now() - lastActivityAt < idleTimeoutMs) {
          continue;
        }
      }
    }

    log(
      `Stack idle for ${Math.round((Date.now() - lastActivityAt) / 1000)}s (last activity ${new Date(lastActivityAt).toISOString()}); stopping all supervised services...`,
    );
    yield* stopStackFromPidDirEffect({
      pidsDir: spec.pidsDir,
      activityFile: spec.activityFile,
      log,
    });
    log("Local idle auto-shutdown complete.");
    yield* cleanupSelf();
    process.exit(0);
  }

  yield* cleanupSelf();
  process.exit(0);
});

if (import.meta.main) {
  const specPath = process.argv[2];
  if (!specPath) {
    process.stderr.write("Usage: node idle-shutdown.mjs <spec.json>\n");
    process.exit(1);
  }
  await Effect.runPromise(runIdleMonitorProcess(specPath)).catch((error) => {
    process.stderr.write(
      `[${IDLE_MONITOR_SERVICE_NAME}] fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exit(1);
  });
}
