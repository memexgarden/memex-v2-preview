import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { readFile, rename } from "node:fs/promises";
import net from "node:net";
import process from "node:process";
import { LAUNCHER_ONLY_ENV_KEYS } from "./socket-sleep.mjs";
import { withoutInstallationAccess } from "./service-access.mjs";
import { privateWrite } from "./config.mjs";
import {
  objectStorageReadyOnPort,
  qdrantReadyOnPort,
  realtimeReadyOnPort,
  restReadyOnPort,
} from "./probes.mjs";
import { isPidAlive } from "./activator-paths.mjs";

export const checkProxiedBackendReady = Effect.fnUntraced(
  function* (readyCheck) {
    if (!readyCheck || typeof readyCheck !== "object") {
      return yield* Effect.fail(
        new Error("Missing readyCheck configuration for proxied service"),
      );
    }
    if (readyCheck.type === "qdrant") {
      return yield* qdrantReadyOnPort({
        port: readyCheck.port,
        useTls: Boolean(readyCheck.useTls),
        certPath: readyCheck.certPath ?? "",
        apiKey: readyCheck.apiKey ?? "",
      });
    }
    if (readyCheck.type === "realtime") {
      return yield* realtimeReadyOnPort({
        port: readyCheck.port,
        tenantName: readyCheck.tenantName || "realtime-dev",
      });
    }
    if (readyCheck.type === "rest") {
      return yield* restReadyOnPort({ adminPort: readyCheck.adminPort });
    }
    if (readyCheck.type === "object-storage") {
      return yield* objectStorageReadyOnPort({ port: readyCheck.port });
    }
    return yield* Effect.fail(
      new Error(
        `Unsupported proxied service readyCheck type: "${String(readyCheck.type)}"`,
      ),
    );
  },
);

export function resolveSpecIdleSleepMinutes(
  serviceSpec,
  fallbackIdleSleepMinutes = 0,
) {
  const candidate =
    serviceSpec?.idleSleepMinutes !== undefined &&
    serviceSpec?.idleSleepMinutes !== null
      ? Number(serviceSpec.idleSleepMinutes)
      : Number(fallbackIdleSleepMinutes ?? 0);
  return Number.isInteger(candidate) && candidate > 0 ? candidate : 0;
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

export function logInfo(message) {
  process.stdout.write(`[activator ${new Date().toISOString()}] ${message}\n`);
}

export function logError(message, error) {
  const detail =
    error === undefined
      ? ""
      : `: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  process.stderr.write(
    `[activator ${new Date().toISOString()}] ERROR ${message}${detail}\n`,
  );
}

export const readLogTail = Effect.fnUntraced(function* (
  logPath,
  maxLines = 25,
) {
  try {
    const text = yield* guarded(io(() => readFile(logPath, "utf8")));
    return text.split(/\r?\n/).slice(-maxLines).join("\n").trim();
  } catch {
    return "";
  }
});

export const stopProcessGroup = Effect.fnUntraced(function* (
  pid,
  signal = "SIGTERM",
  graceMs = 15_000,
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
  if (!tryKill(-pid, signal)) {
    tryKill(pid, signal);
  }
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return;
    yield* Effect.sleep(150);
  }
  if (!tryKill(-pid, "SIGKILL")) {
    tryKill(pid, "SIGKILL");
  }
  const killDeadline = Date.now() + 3_000;
  while (Date.now() < killDeadline && isPidAlive(pid)) {
    yield* Effect.sleep(100);
  }
});

export function isBenignSocketError(error) {
  const code = error && typeof error === "object" ? error.code : undefined;
  return (
    code === "ECONNRESET" || code === "EPIPE" || code === "ERR_STREAM_DESTROYED"
  );
}

export function closeSocketAfterFlush(socket) {
  if (socket.destroyed) return;
  if (socket.writableFinished) {
    socket.destroy();
    return;
  }
  socket.once("finish", () => {
    if (!socket.destroyed) {
      socket.destroy();
    }
  });
  socket.end();
}

export const writeJsonAtomic = Effect.fnUntraced(function* (filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  yield* privateWrite(tmpPath, `${JSON.stringify(data, null, 2)}\n`);
  yield* io(() => rename(tmpPath, filePath));
});

export function listenLoopback(port) {
  return Effect.callback((resume) => {
    const server = net.createServer({ pauseOnConnect: true });
    const onError = (error) => {
      server.off("listening", onListening);
      resume(Effect.fail(error));
    };
    const onListening = () => {
      server.off("error", onError);
      resume(Effect.succeed(server));
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ host: "127.0.0.1", port, exclusive: true });
    return Effect.sync(() => server.close());
  });
}

export const waitForProxiedReady = Effect.fnUntraced(function* (
  spec,
  { timeoutMs = 120_000, intervalMs = 100, isAlive },
) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    if (!isAlive()) {
      return yield* Effect.fail(
        new Error(
          `Proxied service "${spec.name}" exited before becoming ready on 127.0.0.1:${spec.backendPort}.`,
        ),
      );
    }
    try {
      if (yield* guarded(checkProxiedBackendReady(spec.readyCheck))) return;
    } catch (error) {
      lastError = error;
    }
    yield* Effect.sleep(intervalMs);
  }
  return yield* Effect.fail(
    new Error(
      `Proxied service "${spec.name}" did not become ready on 127.0.0.1:${spec.backendPort} within ${timeoutMs}ms${lastError ? `: ${lastError.message}` : ""}`,
    ),
  );
});
