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
  logError,
  logInfo,
  buildChildEnv,
  readLogTail,
  closeSocketAfterFlush,
  isBenignSocketError,
  listenLoopback,
  stopProcessGroup,
} from "./activator-common.mjs";

export function createNativeServiceController(spec, ctx) {
  let server = null;
  let child = null;
  let stopped = false;
  let state = "starting";
  let lastError = null;
  let idleSleepMinutes = resolveSpecIdleSleepMinutes(
    spec,
    ctx.getIdleSleepMinutes(),
  );
  const activeBridges = new Set();
  const pendingSockets = new Set();

  const snapshot = () => ({
    kind: "native",
    listenPort: spec.listenPort,
    idleSleepMinutes,
    state,
    pid: child && child.exitCode === null ? child.pid : null,
    logPath: spec.logPath,
    ...(lastError ? { error: lastError } : {}),
  });

  const updateIdleSleepMinutes = (nextMinutes) => {
    if (!Number.isInteger(nextMinutes) || nextMinutes <= 0) return;
    idleSleepMinutes = nextMinutes;
  };

  const destroyBridges = () => {
    for (const socket of pendingSockets) socket.destroy();
    pendingSockets.clear();
    for (const bridge of activeBridges) {
      bridge.clientSocket.destroy();
      bridge.upstream.destroy();
    }
    activeBridges.clear();
  };

  const writeServicePidFile = (childPid) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const record = {
          name: spec.name,
          pid: childPid,
          activatorPid: process.pid,
          port: spec.listenPort,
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

  const handleConnection = (clientSocket) => {
    if (stopped || ctx.isShuttingDown()) {
      clientSocket.destroy();
      return;
    }

    if (!child) {
      const currentServer = server;
      const listenFd = currentServer?._handle?.fd;
      if (!Number.isInteger(listenFd) || listenFd < 0) {
        const err = new Error(
          `Listening socket fd unavailable for native service "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
        );
        lastError = err.message;
        state = "error";
        logError(err.message);
        ctx.persistState();
        clientSocket.destroy();
        return;
      }

      let logFd;
      try {
        logFd = openSync(spec.logPath, "a", 0o600);
      } catch (error) {
        lastError = `Failed to open log file ${spec.logPath}: ${error.message}`;
        state = "error";
        logError(lastError, error);
        ctx.persistState();
        clientSocket.destroy();
        return;
      }

      logInfo(
        `Waking native service "${spec.name}" via fd 3 (127.0.0.1:${spec.listenPort})...`,
      );

      let spawned;
      try {
        spawned = spawn(
          "/bin/sh",
          [
            "-c",
            'export LISTEN_FDS=1; export LISTEN_PID=$$; exec "$@"',
            "--",
            spec.command,
            ...spec.args,
          ],
          {
            cwd: spec.cwd,
            env: buildChildEnv(spec.env),
            detached: true,
            stdio: ["ignore", logFd, logFd, listenFd],
          },
        );
      } catch (error) {
        closeSync(logFd);
        lastError = `Failed to spawn native service "${spec.name}": ${error.message}`;
        state = "error";
        logError(lastError, error);
        ctx.persistState();
        clientSocket.destroy();
        return;
      }
      closeSync(logFd);

      child = spawned;
      state = "starting";

      spawned.once("spawn", () => {
        if (stopped || ctx.isShuttingDown()) return;

        // The child holds fd 3. Release the activator's copy before bridging.
        server = null;
        currentServer.close();
        state = "running";
        lastError = null;
        logInfo(
          `Started native service "${spec.name}" (PID ${spawned.pid}, fd 3 on 127.0.0.1:${spec.listenPort}).`,
        );
        void writeServicePidFile(spawned.pid).catch((error) =>
          logError(`Failed to write PID file for "${spec.name}"`, error),
        );
        ctx.persistState();
        for (const socket of pendingSockets) bridgeConnection(socket);
        pendingSockets.clear();
      });

      spawned.once("error", (error) => {
        const message = `Native service "${spec.name}" child process error`;
        logError(message, error);
        if (server === currentServer && child === spawned) {
          child = null;
          lastError = `${message}: ${error.message}`;
          state = "error";
          destroyBridges();
          ctx.persistState();
        }
      });

      spawned.once("exit", (code, signal) => {
        if (child === spawned) {
          child = null;
        }
        destroyBridges();
        void rm(spec.pidFile, { force: true }).catch(() => {});

        if (stopped || ctx.isShuttingDown()) {
          state = "stopped";
          ctx.persistState();
          return;
        }

        if (code === 0 && !signal) {
          logInfo(
            `Native service "${spec.name}" (PID ${spawned.pid}) exited cleanly (code=0, idle sleep); re-arming 127.0.0.1:${spec.listenPort}.`,
          );
          void armWithRetry();
        } else {
          void Effect.runPromise(readLogTail(spec.logPath)).then((tail) => {
            logError(
              `Native service "${spec.name}" (PID ${spawned.pid}) exited unexpectedly (code=${code}, signal=${signal})${tail ? `\n--- tail ${spec.logPath} ---\n${tail}` : ""}`,
            );
          });
          void armWithRetry();
        }
      });
    }
    if (server) pendingSockets.add(clientSocket);
    else bridgeConnection(clientSocket);
  };

  const bridgeConnection = (clientSocket) => {
    // Forward this wake-up connection into the kernel listen backlog owned
    // by the child's fd 3. Subsequent connections go directly to the child.
    const upstream = net.connect({
      host: "127.0.0.1",
      port: spec.listenPort,
    });
    const bridge = { clientSocket, upstream };
    activeBridges.add(bridge);

    const cleanup = () => {
      activeBridges.delete(bridge);
    };
    clientSocket.once("close", () => {
      cleanup();
      upstream.destroy();
    });
    upstream.once("close", () => {
      cleanup();
      closeSocketAfterFlush(clientSocket);
    });
    clientSocket.on("error", (error) => {
      if (!isBenignSocketError(error)) {
        logError(`Wake bridge client socket error for "${spec.name}"`, error);
      }
      upstream.destroy();
    });
    upstream.on("error", (error) => {
      if (!isBenignSocketError(error)) {
        logError(
          `Wake bridge upstream error for "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
          error,
        );
      }
      clientSocket.destroy();
    });

    clientSocket.pipe(upstream);
    upstream.pipe(clientSocket);
    clientSocket.resume();
  };

  const arm = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        if (stopped || ctx.isShuttingDown()) return;
        const listeningServer = yield* io(() =>
          listenLoopback(spec.listenPort),
        );
        const fd = listeningServer._handle?.fd;
        if (!Number.isInteger(fd) || fd < 0) {
          listeningServer.close();
          return yield* Effect.fail(
            new Error(
              `Node did not expose a valid listening socket fd for "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
            ),
          );
        }
        if (stopped || ctx.isShuttingDown()) {
          listeningServer.close();
          return;
        }
        server = listeningServer;
        server.on("error", (error) => {
          lastError = error.message;
          logError(
            `Listening socket error for native service "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
            error,
          );
          ctx.persistState();
        });
        server.on("connection", handleConnection);
        state = "sleeping";
        lastError = null;
        logInfo(
          `Armed native service "${spec.name}" on 127.0.0.1:${spec.listenPort} (fd=${fd}).`,
        );
        ctx.persistState();
      }),
    );

  const armWithRetry = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const deadline = Date.now() + 5_000;
        let attemptError = null;
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopped is mutated asynchronously by stop() while awaiting
        while (!stopped && !ctx.isShuttingDown() && Date.now() < deadline) {
          try {
            yield* guarded(io(() => arm()));
            return;
          } catch (error) {
            attemptError = error;
            if (error?.code !== "EADDRINUSE") break;
            yield* Effect.sleep(50);
          }
        }
        if (stopped || ctx.isShuttingDown()) return;
        lastError = `Failed to re-arm 127.0.0.1:${spec.listenPort}: ${attemptError?.message ?? "unknown error"}`;
        state = "error";
        logError(
          `Failed to re-arm native service "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
          attemptError,
        );
        ctx.persistState();
      }),
    );

  const stop = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        stopped = true;
        destroyBridges();
        if (server) {
          const s = server;
          server = null;
          yield* io(() => new Promise((resolve) => s.close(() => resolve())));
        }
        const activeChild = child;
        child = null;
        if (activeChild && activeChild.exitCode === null) {
          logInfo(
            `Stopping native service "${spec.name}" (PID ${activeChild.pid})...`,
          );
          yield* stopProcessGroup(activeChild.pid, spec.stopSignal);
        }
        yield* Effect.ignore(io(() => rm(spec.pidFile, { force: true })));
        state = "stopped";
      }),
    );

  return {
    name: spec.name,
    kind: "native",
    arm,
    stop,
    snapshot,
    updateIdleSleepMinutes,
  };
}
