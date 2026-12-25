import { Effect } from "effect";
import { spawn } from "node:child_process";
import { open, rename, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { guarded, io } from "./io.mjs";
import { privateWrite, readJson } from "./local-environment.mjs";
export {
  LAUNCHER_ONLY_ENV_KEYS,
  isLauncherOnlyEnvKey,
} from "./socket-sleep.mjs";

export const DEFAULT_LOCAL_IDLE_SHUTDOWN_MINUTES = 20;

const IDLE_ACTIVITY_FILENAME = "idle-activity.json";
const DEFAULT_ACTIVITY_THROTTLE_MS = 5_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_POLL_INTERVAL_MS = 15_000;
const MIN_POLL_INTERVAL_MS = 50;
const POSTGRES_CHECK_TIMEOUT_MS = 5_000;

export const CORE_PROBE_PATHS = new Set([
  "/healthz",
  "/readyz",
  "/ping",
  "/api/v1/auth/healthz",
  "/api/v1/auth/health",
  "/api/v1/health",
]);

const GATEWAY_PROBE_PATHS = new Set([
  ...CORE_PROBE_PATHS,
  "/api/v1/realtime/api/ping",
]);

const INTERNAL_POSTGRES_ROLES = [
  "memex_realtime",
  "authenticator",
  "memex_auth_service",
  "memex_core_pg",
  "memex_always_on_pg",
  "memex_serverless_pg",
  "memex_workers_pg",
  "memex_worker_listener",
  "memex_provider_pg",
];

function parseNonNegativeIntEnv(env, key) {
  const raw = typeof env?.[key] === "string" ? env[key].trim() : "";
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) {
    throw new Error(
      `Invalid ${key}: ${JSON.stringify(raw)} (expected a non-negative integer; 0 disables).`,
    );
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(
      `Invalid ${key}: ${JSON.stringify(raw)} (expected a non-negative integer; 0 disables).`,
    );
  }
  return parsed;
}

export function resolveLocalIdleShutdownMinutes(config) {
  if (config?.mode !== "local") return 0;
  const configured = parseNonNegativeIntEnv(
    config?.env,
    "MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES",
  );
  return configured === null ? DEFAULT_LOCAL_IDLE_SHUTDOWN_MINUTES : configured;
}

export function resolveLocalIdleShutdownMs(config) {
  if (config?.mode !== "local") return 0;
  const configuredMs = parseNonNegativeIntEnv(
    config?.env,
    "MEMEX_LOCAL_IDLE_SHUTDOWN_MS",
  );
  if (configuredMs !== null) return configuredMs;
  return resolveLocalIdleShutdownMinutes(config) * 60_000;
}

export function resolveIdleMonitorPollIntervalMs(idleTimeoutMs) {
  if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) {
    return MAX_POLL_INTERVAL_MS;
  }
  return Math.min(
    MAX_POLL_INTERVAL_MS,
    Math.max(MIN_POLL_INTERVAL_MS, Math.floor(idleTimeoutMs / 4)),
  );
}

export function idleActivityFilePath(config) {
  return path.join(config.stateDir, IDLE_ACTIVITY_FILENAME);
}

export function resolveLocalIdleActivityFile(config) {
  return config?.mode === "local" && resolveLocalIdleShutdownMs(config) > 0
    ? idleActivityFilePath(config)
    : null;
}

export function withLocalIdleActivityEnv(service, config) {
  const activityFile =
    service?.name === "core" ? resolveLocalIdleActivityFile(config) : null;
  return activityFile
    ? { ...(service.env ?? {}), MEMEX_LOCAL_IDLE_ACTIVITY_FILE: activityFile }
    : (service?.env ?? {});
}

export function isCoreProbeRequest(request) {
  const method = String(request?.method ?? "").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  const pathname = String(request?.url ?? "/").split("?")[0];
  return CORE_PROBE_PATHS.has(pathname);
}

export function isGatewayActivityLogLine(line) {
  if (typeof line !== "string") return false;
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return false;
  let entry;
  try {
    entry = JSON.parse(trimmed);
  } catch {
    return false;
  }
  if (!entry || typeof entry !== "object") return false;
  if (
    typeof entry.logger !== "string" ||
    !entry.logger.startsWith("http.log.access") ||
    entry.msg !== "handled request"
  ) {
    return false;
  }
  if (entry.memex_internal_caller === "workers") {
    return false;
  }
  const method = String(entry.request?.method ?? "").toUpperCase();
  const pathname = String(entry.request?.uri ?? "").split("?")[0];
  if (
    (method === "GET" || method === "HEAD") &&
    ((pathname === "/" && entry.status === 403) ||
      GATEWAY_PROBE_PATHS.has(pathname))
  ) {
    return false;
  }
  return true;
}

const writeActivityJsonAtomic = Effect.fnUntraced(function* (filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  yield* privateWrite(tmpPath, `${JSON.stringify(data, null, 2)}\n`);
  yield* io(() => rename(tmpPath, filePath));
});

export const recordStackActivityEffect = Effect.fnUntraced(function* (
  activityFile,
  { nowMs = Date.now(), source = "activity" } = {},
) {
  if (!activityFile) return;
  yield* writeActivityJsonAtomic(activityFile, {
    lastActivityAt: nowMs,
    source,
    pid: process.pid,
    updatedAt: new Date(nowMs).toISOString(),
  });
});

export function recordStackActivity(activityFile, options) {
  return Effect.runPromise(recordStackActivityEffect(activityFile, options));
}

export const readStackActivityMsEffect = Effect.fnUntraced(
  function* (activityFile) {
    if (!activityFile) return 0;
    try {
      const parsed = yield* guarded(readJson(activityFile, null));
      if (
        parsed &&
        typeof parsed.lastActivityAt === "number" &&
        Number.isFinite(parsed.lastActivityAt) &&
        parsed.lastActivityAt > 0
      ) {
        return parsed.lastActivityAt;
      }
      return 0;
    } catch {
      return 0;
    }
  },
);

export function readStackActivityMs(activityFile) {
  return Effect.runPromise(readStackActivityMsEffect(activityFile));
}

export function createThrottledActivityToucher(
  getActivityFile,
  {
    throttleMs = DEFAULT_ACTIVITY_THROTTLE_MS,
    ignoreServices = ["workers"],
  } = {},
) {
  const ignored = new Set(ignoreServices);
  let lastTouchAt = 0;
  return (serviceName) => {
    const activityFile = getActivityFile();
    if (!activityFile || ignored.has(serviceName)) return;
    const now = Date.now();
    if (now - lastTouchAt < throttleMs) return;
    lastTouchAt = now;
    void recordStackActivity(activityFile, {
      nowMs: now,
      source: `activator:${serviceName}`,
    }).catch(() => {});
  };
}

export function createLocalActivityTracker({
  activityFile,
  servers = [],
  hasBackgroundTasks = () => false,
  throttleMs = DEFAULT_ACTIVITY_THROTTLE_MS,
  heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
} = {}) {
  const resolvedFile =
    typeof activityFile === "string" ? activityFile.trim() : "";
  if (!resolvedFile) return null;

  let stopped = false;
  let inFlightCount = 0;
  let lastWrittenAt = 0;
  let heartbeatTimer = null;
  const listeners = [];

  const stopHeartbeat = () => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const touch = (source, { force = false } = {}) => {
    if (stopped) return;
    const now = Date.now();
    if (!force && lastWrittenAt > 0 && now - lastWrittenAt < throttleMs) {
      return;
    }
    lastWrittenAt = now;
    void recordStackActivity(resolvedFile, { nowMs: now, source }).catch(
      () => {},
    );
  };

  const ensureHeartbeat = () => {
    if (stopped || heartbeatTimer !== null) return;
    heartbeatTimer = setInterval(() => {
      if (stopped) {
        stopHeartbeat();
        return;
      }
      if (inFlightCount > 0 || Boolean(hasBackgroundTasks?.())) {
        touch("core-active");
      } else {
        stopHeartbeat();
      }
    }, heartbeatIntervalMs);
    heartbeatTimer.unref?.();
  };

  const trackUntilClosed = (target, startSource, endSource) => {
    inFlightCount += 1;
    touch(startSource);
    ensureHeartbeat();
    let closed = false;
    const onClose = () => {
      if (closed) return;
      closed = true;
      inFlightCount = Math.max(0, inFlightCount - 1);
      touch(endSource);
      if (inFlightCount === 0 && !hasBackgroundTasks?.()) {
        stopHeartbeat();
      }
    };
    target.once("close", onClose);
  };

  for (const server of servers) {
    if (!server || typeof server.on !== "function") continue;
    const onRequest = (request, response) => {
      if (isCoreProbeRequest(request)) return;
      trackUntilClosed(response, "core-request", "core-request-end");
    };
    server.on("request", onRequest);
    listeners.push(() => server.off("request", onRequest));

    if (
      typeof server.listenerCount === "function" &&
      server.listenerCount("upgrade") > 0
    ) {
      const onUpgrade = (_request, socket) => {
        trackUntilClosed(socket, "core-upgrade", "core-upgrade-end");
      };
      server.on("upgrade", onUpgrade);
      listeners.push(() => server.off("upgrade", onUpgrade));
    }
  }

  return {
    touch,
    stop() {
      stopped = true;
      stopHeartbeat();
      for (const detach of listeners) {
        detach();
      }
      listeners.length = 0;
    },
  };
}

export const scanGatewayLogForActivityEffect = Effect.fnUntraced(function* (
  logPath,
  offset = 0,
) {
  if (!logPath) return { nextOffset: offset, sawActivity: false };
  let info;
  try {
    info = yield* guarded(io(() => stat(logPath)));
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return { nextOffset: 0, sawActivity: false };
    }
    return { nextOffset: offset, sawActivity: false };
  }

  const startOffset = info.size < offset ? 0 : offset;
  if (info.size <= startOffset) {
    return { nextOffset: startOffset, sawActivity: false };
  }

  const length = info.size - startOffset;
  let handle;
  try {
    handle = yield* guarded(io(() => open(logPath, "r")));
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = yield* guarded(
      io(() => handle.read(buffer, 0, length, startOffset)),
    );
    if (bytesRead <= 0) {
      return { nextOffset: startOffset, sawActivity: false };
    }
    const chunk = buffer.subarray(0, bytesRead);
    const lastNewline = chunk.lastIndexOf(0x0a);
    if (lastNewline === -1) {
      return { nextOffset: startOffset, sawActivity: false };
    }
    const completeText = chunk.subarray(0, lastNewline).toString("utf8");
    const nextOffset = startOffset + lastNewline + 1;
    let sawActivity = false;
    for (const line of completeText.split(/\r?\n/)) {
      if (isGatewayActivityLogLine(line)) {
        sawActivity = true;
      }
    }
    return { nextOffset, sawActivity };
  } catch {
    return { nextOffset: startOffset, sawActivity: false };
  } finally {
    if (handle) {
      yield* Effect.ignore(io(() => handle.close()));
    }
  }
});

export function scanGatewayLogForActivity(logPath, offset = 0) {
  return Effect.runPromise(scanGatewayLogForActivityEffect(logPath, offset));
}

export const queryExternalPostgresActivityMsEffect = Effect.fnUntraced(
  function* ({
    psqlBin,
    pgSocketDir,
    pgPort,
    pgUser,
    pgDatabase,
    idleTimeoutMs,
  } = {}) {
    if (!psqlBin || !pgSocketDir || !pgPort || !pgUser || !pgDatabase) return 0;
    const windowMs = Math.max(1_000, Math.floor(Number(idleTimeoutMs) || 0));
    const roleList = INTERNAL_POSTGRES_ROLES.map((role) => `'${role}'`).join(
      ", ",
    );
    const sql = `
SELECT COALESCE(
  MAX(
    CASE
      WHEN state = 'active' THEN (EXTRACT(EPOCH FROM now()) * 1000)::bigint
      ELSE (EXTRACT(EPOCH FROM GREATEST(backend_start, COALESCE(query_start, backend_start), COALESCE(state_change, backend_start))) * 1000)::bigint
    END
  ),
  0
)
FROM pg_stat_activity
WHERE pid <> pg_backend_pid()
  AND backend_type = 'client backend'
  AND usename NOT IN (${roleList})
  AND COALESCE(application_name, '') NOT LIKE 'pg_cron%'
  AND COALESCE(application_name, '') <> 'memex-idle-waker'
  AND (
    state = 'active'
    OR GREATEST(backend_start, COALESCE(query_start, backend_start), COALESCE(state_change, backend_start)) > now() - (${windowMs}::bigint * interval '1 millisecond')
  );
`.trim();

    return yield* io(
      () =>
        new Promise((resolve) => {
          const child = spawn(
            psqlBin,
            [
              "-h",
              pgSocketDir,
              "-p",
              String(pgPort),
              "-U",
              pgUser,
              "-d",
              pgDatabase,
              "-X",
              "-q",
              "-t",
              "-A",
              "-c",
              sql,
            ],
            { stdio: ["ignore", "pipe", "ignore"] },
          );
          let stdout = "";
          const timer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              // Already exited.
            }
            resolve(0);
          }, POSTGRES_CHECK_TIMEOUT_MS);
          timer.unref?.();

          child.stdout.on("data", (chunk) => {
            stdout += chunk.toString("utf8");
          });
          child.once("error", () => {
            clearTimeout(timer);
            resolve(0);
          });
          child.once("close", (code) => {
            clearTimeout(timer);
            if (code !== 0) {
              resolve(0);
              return;
            }
            const parsed = Number.parseInt(stdout.trim(), 10);
            resolve(Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0);
          });
        }),
    );
  },
);

export function queryExternalPostgresActivityMs(options) {
  return Effect.runPromise(queryExternalPostgresActivityMsEffect(options));
}
