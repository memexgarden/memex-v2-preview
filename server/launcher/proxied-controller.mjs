import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { rm } from "node:fs/promises";
import net from "node:net";
import process from "node:process";
import { privateWrite } from "./config.mjs";
import {
  resolveSpecIdleSleepMinutes,
  logInfo,
  stopProcessGroup,
  buildChildEnv,
  logError,
  readLogTail,
  waitForProxiedReady,
  isBenignSocketError,
  closeSocketAfterFlush,
  listenLoopback,
} from "./activator-common.mjs";

export function createProxiedServiceController(spec, ctx) {
  let server = null;
  let child = null;
  let stopped = false;
  let state = "starting";
  let lastError = null;
  let startPromise = null;
  let stopPromise = null;
  let idleStopping = false;
  let idleTimer = null;
  let idleSleepMinutes = resolveSpecIdleSleepMinutes(
    spec,
    ctx.getIdleSleepMinutes(),
  );
  const openConnections = new Set();

  const snapshot = () => ({
    kind: "proxied",
    listenPort: spec.listenPort,
    backendPort: spec.backendPort,
    idleSleepMinutes,
    state,
    pid: child && child.exitCode === null ? child.pid : null,
    openConnections: openConnections.size,
    logPath: spec.logPath,
    readyCheck: spec.readyCheck,
    ...(lastError ? { error: lastError } : {}),
  });

  const cancelIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const scheduleIdleStop = () => {
    cancelIdleTimer();
    if (
      stopped ||
      ctx.isShuttingDown() ||
      !child ||
      child.exitCode !== null ||
      openConnections.size > 0 ||
      startPromise ||
      stopPromise
    ) {
      return;
    }
    const idleMinutes =
      idleSleepMinutes > 0 ? idleSleepMinutes : ctx.getIdleSleepMinutes();
    if (idleMinutes <= 0) return;
    const idleMs = idleMinutes * 60_000;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      void stopBackendForIdle();
    }, idleMs);
  };

  const updateIdleSleepMinutes = (nextMinutes) => {
    if (!Number.isInteger(nextMinutes) || nextMinutes <= 0) return;
    if (nextMinutes === idleSleepMinutes) return;
    const previous = idleSleepMinutes;
    idleSleepMinutes = nextMinutes;
    logInfo(
      `Updated idleSleepMinutes for proxied service "${spec.name}" (${previous}m -> ${idleSleepMinutes}m).`,
    );
    if (idleTimer !== null) {
      scheduleIdleStop();
    }
  };

  const writeServicePidFile = (childPid) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const record = {
          name: spec.name,
          pid: childPid,
          activatorPid: process.pid,
          port: spec.listenPort,
          backendPort: spec.backendPort,
          command: spec.command,
          args: spec.args,
          logPath: spec.logPath,
          startedAt: new Date().toISOString(),
        };
        yield* privateWrite(
          spec.pidFile,
          `${JSON.stringify(record, null, 2)}\n`,
        );
      }),
    );

  const stopBackendForIdle = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        if (
          stopped ||
          ctx.isShuttingDown() ||
          !child ||
          child.exitCode !== null ||
          openConnections.size > 0 ||
          startPromise ||
          stopPromise
        ) {
          return;
        }
        const targetChild = child;
        const idleMinutes =
          idleSleepMinutes > 0 ? idleSleepMinutes : ctx.getIdleSleepMinutes();
        idleStopping = true;
        state = "stopping";
        ctx.persistState();
        logInfo(
          `Stopping idle proxied service "${spec.name}" (PID ${targetChild.pid}) after ${idleMinutes}m with 0 open connections...`,
        );

        stopPromise = Effect.runPromise(
          Effect.gen(function* () {
            yield* Effect.ensuring(
              stopProcessGroup(targetChild.pid, spec.stopSignal),
              Effect.gen(function* () {
                if (child === targetChild) {
                  child = null;
                }
                idleStopping = false;
                stopPromise = null;
                yield* Effect.ignore(
                  io(() => rm(spec.pidFile, { force: true })),
                );
                if (!stopped && !ctx.isShuttingDown()) {
                  state = "sleeping";
                  lastError = null;
                  logInfo(
                    `Proxied service "${spec.name}" is now asleep (127.0.0.1:${spec.listenPort} armed).`,
                  );
                  ctx.persistState();
                }
              }),
            );
          }),
        );
        yield* io(() => stopPromise);
      }),
    );

  const ensureBackendReady = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        if (stopPromise) {
          yield* io(() => stopPromise);
        }
        if (stopped || ctx.isShuttingDown()) {
          return yield* Effect.fail(
            new Error(`Activator stopping; refusing to wake "${spec.name}"`),
          );
        }
        if (state === "running" && child && child.exitCode === null) {
          return;
        }
        if (startPromise) {
          return yield* io(() => startPromise);
        }

        cancelIdleTimer();
        state = "starting";
        lastError = null;
        ctx.persistState();

        const startedAt = Date.now();
        startPromise = Effect.runPromise(
          Effect.gen(function* () {
            let logFd;
            try {
              logFd = openSync(spec.logPath, "a", 0o600);
            } catch (error) {
              return yield* Effect.fail(
                new Error(
                  `Failed to open log file ${spec.logPath}: ${error.message}`,
                ),
              );
            }

            logInfo(
              `Waking proxied service "${spec.name}" (127.0.0.1:${spec.listenPort} -> 127.0.0.1:${spec.backendPort})...`,
            );

            let spawned;
            try {
              spawned = spawn(spec.command, spec.args, {
                cwd: spec.cwd,
                env: buildChildEnv(spec.env),
                detached: true,
                stdio: ["ignore", logFd, logFd],
              });
            } finally {
              closeSync(logFd);
            }

            child = spawned;
            void writeServicePidFile(spawned.pid).catch((error) =>
              logError(`Failed to write PID file for "${spec.name}"`, error),
            );
            ctx.persistState();

            spawned.once("error", (error) => {
              logError(
                `Proxied service "${spec.name}" child process error`,
                error,
              );
            });

            spawned.once("exit", (code, signal) => {
              if (child === spawned) {
                child = null;
              }
              cancelIdleTimer();
              void rm(spec.pidFile, { force: true }).catch(() => {});

              if (idleStopping || stopped || ctx.isShuttingDown()) {
                return;
              }

              // Unexpected crash while awake.
              for (const conn of openConnections) {
                conn.upstream?.destroy();
                conn.clientSocket.destroy();
              }
              openConnections.clear();
              state = "sleeping";
              lastError = `Exited unexpectedly (code=${code}, signal=${signal})`;
              ctx.persistState();
              void Effect.runPromise(readLogTail(spec.logPath)).then((tail) => {
                logError(
                  `Proxied service "${spec.name}" (PID ${spawned.pid}) exited unexpectedly (code=${code}, signal=${signal})${tail ? `\n--- tail ${spec.logPath} ---\n${tail}` : ""}`,
                );
              });
            });

            try {
              yield* guarded(
                waitForProxiedReady(spec, {
                  timeoutMs: spec.readyTimeoutMs ?? 120_000,
                  intervalMs: 100,
                  isAlive: () =>
                    child === spawned &&
                    spawned.exitCode === null &&
                    !stopped &&
                    !ctx.isShuttingDown(),
                }),
              );
            } catch (error) {
              const tail = yield* readLogTail(spec.logPath);
              logError(
                `Proxied service "${spec.name}" failed readiness check${tail ? `\n--- tail ${spec.logPath} ---\n${tail}` : ""}`,
                error,
              );
              if (spawned.exitCode === null) {
                yield* stopProcessGroup(spawned.pid, spec.stopSignal);
              }
              if (child === spawned) {
                child = null;
              }
              yield* Effect.ignore(io(() => rm(spec.pidFile, { force: true })));
              state = "sleeping";
              lastError = error.message;
              ctx.persistState();
              return yield* Effect.fail(error);
            }

            const elapsedMs = Date.now() - startedAt;
            state = "running";
            lastError = null;
            logInfo(
              `Proxied service "${spec.name}" ready on 127.0.0.1:${spec.backendPort} (PID ${spawned.pid}, wake ${elapsedMs}ms).`,
            );
            ctx.persistState();
          }),
        ).finally(() => {
          startPromise = null;
          if (openConnections.size === 0) {
            scheduleIdleStop();
          }
        });

        return yield* io(() => startPromise);
      }),
    );

  const handleConnection = (clientSocket) => {
    if (stopped || ctx.isShuttingDown()) {
      clientSocket.destroy();
      return;
    }

    const conn = { clientSocket, upstream: null };
    openConnections.add(conn);
    cancelIdleTimer();

    clientSocket.once("close", () => {
      openConnections.delete(conn);
      conn.upstream?.destroy();
      if (openConnections.size === 0) {
        scheduleIdleStop();
      }
    });

    clientSocket.on("error", (error) => {
      if (!isBenignSocketError(error)) {
        logError(`Proxy client socket error for "${spec.name}"`, error);
      }
      conn.upstream?.destroy();
    });

    void ensureBackendReady()
      .then(() => {
        if (clientSocket.destroyed || stopped || ctx.isShuttingDown()) {
          clientSocket.destroy();
          return;
        }
        const upstream = net.connect({
          host: "127.0.0.1",
          port: spec.backendPort,
        });
        conn.upstream = upstream;

        upstream.once("close", () => {
          closeSocketAfterFlush(clientSocket);
        });
        upstream.on("error", (error) => {
          if (!isBenignSocketError(error)) {
            logError(
              `Proxy upstream socket error for "${spec.name}" (127.0.0.1:${spec.backendPort})`,
              error,
            );
          }
          clientSocket.destroy();
        });

        clientSocket.pipe(upstream);
        upstream.pipe(clientSocket);
        clientSocket.resume();
      })
      .catch((error) => {
        logError(
          `Closing client connection to "${spec.name}" after wake failure`,
          error,
        );
        clientSocket.destroy();
      });
  };

  const arm = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        if (stopped || ctx.isShuttingDown()) return;
        const listeningServer = yield* io(() =>
          listenLoopback(spec.listenPort),
        );
        if (stopped || ctx.isShuttingDown()) {
          listeningServer.close();
          return;
        }
        server = listeningServer;
        server.on("error", (error) => {
          lastError = error.message;
          logError(
            `Listening socket error for proxied service "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
            error,
          );
          ctx.persistState();
        });
        server.on("connection", handleConnection);
        state = "sleeping";
        lastError = null;
        logInfo(
          `Armed proxied service "${spec.name}" on 127.0.0.1:${spec.listenPort} -> backend 127.0.0.1:${spec.backendPort} (idle=${idleSleepMinutes}m).`,
        );
        ctx.persistState();
      }),
    );

  const stop = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        stopped = true;
        cancelIdleTimer();
        for (const conn of openConnections) {
          conn.upstream?.destroy();
          conn.clientSocket.destroy();
        }
        openConnections.clear();
        if (server) {
          const s = server;
          server = null;
          yield* io(() => new Promise((resolve) => s.close(() => resolve())));
        }
        if (stopPromise) {
          yield* io(() => stopPromise.catch(() => {}));
        }
        const activeChild = child;
        child = null;
        if (activeChild && activeChild.exitCode === null) {
          logInfo(
            `Stopping proxied service "${spec.name}" (PID ${activeChild.pid})...`,
          );
          yield* stopProcessGroup(activeChild.pid, spec.stopSignal);
        }
        yield* Effect.ignore(io(() => rm(spec.pidFile, { force: true })));
        state = "stopped";
      }),
    );

  return {
    name: spec.name,
    kind: "proxied",
    arm,
    stop,
    snapshot,
    updateIdleSleepMinutes,
  };
}
