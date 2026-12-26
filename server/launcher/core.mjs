import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import process from "node:process";
import { pathToFileURL } from "node:url";
import {
  assertListeningOnPort,
  listenHttpServer,
  parsePort,
  sendJson,
} from "./core-http.mjs";
import { createAcceptedWork, stopParts, waitUntil } from "./core-stop.mjs";
import { applyBackendNetworkDefaults } from "./network-defaults.mjs";
import { createServerClose } from "./server-close.mjs";
import { resolveStopLimitMs } from "./stop-windows.mjs";
import { createLocalActivityTracker } from "./idle-activity.mjs";
import {
  startIdleRestartIfEnabled,
  startIdleWakerIfEnabled,
} from "./core-idle.mjs";

function isEnabled(value, defaultValue = true) {
  if (value == null || value === "") return defaultValue;
  return value !== "false" && value !== "0";
}

// Listening sockets that core's supervisor (a systemd socket unit, or the
// launcher watchdog locally) passes in and holds across core restarts. They
// arrive as fds 3.. in core's module order: auth, storage-gateway,
// functions-always-on, functions-serverless, server.
function resolveCoreListenFds(env) {
  const rawFds = env.LISTEN_FDS?.trim() ?? "";
  const rawPid = env.LISTEN_PID?.trim() ?? "";
  if (!/^\d+$/.test(rawFds) || !/^\d+$/.test(rawPid)) return null;
  if (Number(rawPid) !== process.pid) return null;
  const count = Number(rawFds);
  if (count < 1) return null;
  return Array.from({ length: count }, (_, index) => 3 + index);
}

const installProcessErrorHandlers = Effect.fnUntraced(function* (env) {
  const entryPath = env.MEMEX_CORE_ERROR_HANDLER_ENTRY?.trim();
  if (entryPath && existsSync(entryPath)) {
    try {
      const mod = yield* guarded(
        io(() => import(pathToFileURL(entryPath).href)),
      );
      if (typeof mod.installCoreProcessErrorHandlers === "function") {
        mod.installCoreProcessErrorHandlers();
        return;
      }
    } catch (error) {
      console.warn(
        `[core] failed to load core error handler at ${entryPath}:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  let exiting = false;
  const onFatal = (label, error) => {
    console.error(`[core] fatal ${label}:`, error);
    if (exiting) return;
    exiting = true;
    process.exit(1);
  };
  process.on("unhandledRejection", (reason) =>
    onFatal("unhandledRejection", reason),
  );
  process.on("uncaughtException", (error) =>
    onFatal("uncaughtException", error),
  );
});

function buildAuthEnv(env) {
  const authEnv = { ...env };
  const explicitAuthDatabaseUrl = env.MEMEX_AUTH_DATABASE_URL?.trim();
  if (explicitAuthDatabaseUrl) {
    authEnv.MEMEX_DATABASE_URL = explicitAuthDatabaseUrl;
  } else {
    // Core uses MEMEX_DATABASE_URL for its idle waker;
    // auth must connect with its dedicated memex_auth_service role unless
    // MEMEX_AUTH_DATABASE_URL is explicitly configured.
    delete authEnv.MEMEX_DATABASE_URL;
  }
  if (env.MEMEX_AUTH_PGHOST?.trim()) authEnv.PGHOST = env.MEMEX_AUTH_PGHOST;
  if (env.MEMEX_AUTH_PGPORT?.trim()) authEnv.PGPORT = env.MEMEX_AUTH_PGPORT;
  if (env.MEMEX_AUTH_PGDATABASE?.trim()) {
    authEnv.PGDATABASE = env.MEMEX_AUTH_PGDATABASE;
  }
  if (env.MEMEX_AUTH_PGUSER?.trim()) authEnv.PGUSER = env.MEMEX_AUTH_PGUSER;
  if (env.MEMEX_AUTH_PGPASSWORD?.trim()) {
    authEnv.PGPASSWORD = env.MEMEX_AUTH_PGPASSWORD;
  } else if (env.MEMEX_AUTH_DATABASE_PASSWORD?.trim()) {
    authEnv.PGPASSWORD = env.MEMEX_AUTH_DATABASE_PASSWORD;
  }
  return authEnv;
}

function createAuthModule({ env, host }) {
  const entry = env.MEMEX_CORE_AUTH_ENTRY?.trim();
  if (!entry) {
    throw new Error("MEMEX_CORE_AUTH_ENTRY is required when auth is enabled");
  }
  const port = parsePort(env.MEMEX_CORE_AUTH_PORT, 9999, "auth");
  const bindHost = env.MEMEX_CORE_AUTH_HOST?.trim() || host;
  const mode = env.MEMEX_AUTH_MODE || "serve";

  let runtimePromise = null;
  let runtimeInstance = null;

  const loadRuntime = Effect.fnUntraced(function* () {
    if (!runtimePromise) {
      runtimePromise = Effect.runPromise(
        Effect.gen(function* () {
          const mod = yield* io(() => import(pathToFileURL(entry).href));
          const runtime = yield* io(() =>
            mod.createAuthRuntime(buildAuthEnv(env)),
          );
          runtimeInstance = runtime;
          return runtime;
        }),
      ).catch((error) => {
        runtimePromise = null;
        throw error;
      });
    }
    return yield* io(() => runtimePromise);
  });

  const server = createServer(
    { maxHeaderSize: 16384, requestTimeout: 15000 },
    (req, res) =>
      Effect.runPromise(
        Effect.gen(function* () {
          try {
            const pathname = (req.url ?? "/").split("?")[0];
            if (
              req.method === "GET" &&
              (pathname === "/healthz" || pathname === "/api/v1/auth/healthz")
            ) {
              sendJson(
                res,
                200,
                { status: "ok", authority: "better-auth", mode },
                {
                  "Cache-Control": "no-store",
                  "Referrer-Policy": "no-referrer",
                  "X-Content-Type-Options": "nosniff",
                },
              );
              return;
            }
            const runtime = yield* guarded(loadRuntime());
            yield* guarded(io(() => runtime.handleRequest(req, res)));
          } catch (error) {
            console.error(
              "[core:auth] request failed:",
              error instanceof Error ? error.name : "UnknownError",
            );
            sendJson(
              res,
              500,
              { message: "Authentication service error" },
              {
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff",
              },
            );
          }
        }),
      ),
  );

  return {
    name: "auth",
    server,
    close: createServerClose(server),
    listen: (fd) =>
      Effect.runPromise(
        listenHttpServer(server, {
          port,
          host: bindHost,
          label: "auth",
          fd,
        }),
      ),
    // close() waits for the requests whose client left.
    finish: Effect.suspend(() =>
      runtimeInstance ? io(() => runtimeInstance.close()) : Effect.void,
    ),
  };
}

function createStorageModule({ env, host }) {
  const entry = env.MEMEX_CORE_STORAGE_ENTRY?.trim();
  if (!entry) {
    throw new Error(
      "MEMEX_CORE_STORAGE_ENTRY is required when storage-gateway is enabled",
    );
  }
  const port = parsePort(env.MEMEX_CORE_STORAGE_PORT, 8083, "storage-gateway");
  const bindHost = env.MEMEX_CORE_STORAGE_HOST?.trim() || host;

  let handlerPromise = null;
  let handlerInstance = null;
  const accepted = createAcceptedWork();

  const loadHandler = Effect.fnUntraced(function* () {
    if (!handlerPromise) {
      handlerPromise = Effect.runPromise(
        Effect.gen(function* () {
          const mod = yield* io(() => import(pathToFileURL(entry).href));
          handlerInstance = yield* io(() =>
            mod.createStorageGatewayHandler(env),
          );
          return handlerInstance;
        }),
      ).catch((error) => {
        handlerPromise = null;
        throw error;
      });
    }
    return yield* io(() => handlerPromise);
  });

  const server = createServer((req, res) =>
    accepted.track(
      Effect.runPromise(
        Effect.gen(function* () {
          if (req.url === "/healthz" && req.method === "GET") {
            res.writeHead(200).end("ok");
            return;
          }
          try {
            const handler = yield* guarded(loadHandler());
            handler(req, res);
          } catch (error) {
            console.error("[core:storage-gateway] load/request failed:", error);
            sendJson(res, 500, {
              statusCode: "500",
              error: "Internal",
              message: "Internal server error",
              code: "InternalError",
            });
          }
        }),
      ),
    ),
  );
  server.keepAliveTimeout = 60_000;
  server.headersTimeout = 65_000;
  server.requestTimeout = 130_000;

  return {
    name: "storage-gateway",
    server,
    close: createServerClose(server),
    listen: (fd) =>
      Effect.runPromise(
        listenHttpServer(server, {
          port,
          host: bindHost,
          label: "storage-gateway",
          fd,
        }),
      ),
    // The handler returns before its write ends.
    finish: Effect.gen(function* () {
      yield* accepted.finished;
      if (handlerInstance) yield* io(() => handlerInstance.drain());
    }),
  };
}

const readManifestFile = Effect.fnUntraced(function* (functionsEntry, tier) {
  const baseUrl = pathToFileURL(functionsEntry).href;
  try {
    const tierManifest = JSON.parse(
      yield* guarded(
        io(() => readFile(new URL(`./${tier}/manifest.json`, baseUrl), "utf8")),
      ),
    );
    if (tierManifest.tier !== tier) {
      throw new Error(
        `Functions manifest tier mismatch: expected "${tier}", got "${tierManifest.tier}"`,
      );
    }
    return tierManifest;
  } catch (error) {
    if (!(
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )) {
      return yield* Effect.fail(error);
    }
  }
  return JSON.parse(
    yield* io(() => readFile(new URL("./manifest.json", baseUrl), "utf8")),
  );
});

const createFunctionsModules = Effect.fnUntraced(function* ({ env, host }) {
  const entry = env.MEMEX_CORE_FUNCTIONS_ENTRY?.trim();
  if (!entry) {
    return yield* Effect.fail(
      new Error(
        "MEMEX_CORE_FUNCTIONS_ENTRY is required when functions are enabled",
      ),
    );
  }
  const alwaysOnPort = parsePort(
    env.MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT,
    18081,
    "functions-always-on",
  );
  const serverlessPort = parsePort(
    env.MEMEX_CORE_FUNCTIONS_SERVERLESS_PORT,
    8085,
    "functions-serverless",
  );
  const bindHost = env.MEMEX_CORE_FUNCTIONS_HOST?.trim() || host;

  const [alwaysOnManifest, serverlessManifest] = yield* Effect.all(
    [
      readManifestFile(entry, "always-on"),
      readManifestFile(entry, "serverless"),
    ],
    { concurrency: "unbounded" },
  );

  let runtimePromise = null;
  let runtimeInstance = null;
  const tierHandlers = new Map();
  const lifetime = new AbortController();

  const loadRuntime = Effect.fnUntraced(function* () {
    if (!runtimePromise) {
      runtimePromise = Effect.runPromise(
        Effect.gen(function* () {
          const mod = yield* io(() => import(pathToFileURL(entry).href));
          const runtime = mod.createFunctionsRuntime({
            env,
            baseUrl: pathToFileURL(entry).href,
          });
          runtimeInstance = runtime;
          runtime.resumeInterruptedSaves(serverlessManifest, {
            signal: lifetime.signal,
          });
          return runtime;
        }),
      ).catch((error) => {
        runtimePromise = null;
        throw error;
      });
    }
    return yield* io(() => runtimePromise);
  });

  const getTierHandler = Effect.fnUntraced(function* (manifest) {
    const key = manifest.tier;
    if (!tierHandlers.has(key)) {
      const runtime = yield* loadRuntime();
      tierHandlers.set(key, runtime.createTierHandler(manifest));
    }
    return tierHandlers.get(key);
  });

  function createTierServerModule(tierName, manifest, port) {
    const accepted = createAcceptedWork();
    const server = createServer((req, res) =>
      accepted.track(
        Effect.runPromise(
          Effect.gen(function* () {
            if (!req.url?.startsWith("/")) {
              res.writeHead(400).end();
              return;
            }
            const pathname = req.url.split("?")[0];
            if (
              (req.method === "GET" || req.method === "HEAD") &&
              pathname === "/ping"
            ) {
              sendJson(
                res,
                200,
                {
                  tier: manifest.tier,
                  functions: Array.isArray(manifest.functions)
                    ? manifest.functions.length
                    : 0,
                  snapshot: manifest.snapshot,
                },
                { "Cache-Control": "no-store" },
              );
              return;
            }
            try {
              const handler = yield* guarded(getTierHandler(manifest));
              yield* guarded(io(() => handler(req, res)));
            } catch (error) {
              console.error(`[core:${tierName}] load/request failed:`, error);
              sendJson(res, 500, { error: "Internal server error" });
            }
          }),
        ),
      ),
    );
    if (manifest.tier === "always-on" || manifest.tier === "self-hosted") {
      server.keepAliveTimeout = 60_000;
    }
    server.headersTimeout = Math.max(server.keepAliveTimeout + 5_000, 30_000);

    return {
      name: tierName,
      server,
      close: createServerClose(server),
      listen: (fd) =>
        Effect.runPromise(
          listenHttpServer(server, {
            port,
            host: bindHost,
            label: tierName,
            fd,
          }),
        ),
      finish: Effect.gen(function* () {
        yield* accepted.finished;
        if (runtimeInstance) {
          yield* io(() => runtimeInstance.waitForBackgroundTasks());
        }
      }),
    };
  }

  const alwaysOnModule = createTierServerModule(
    "functions-always-on",
    alwaysOnManifest,
    alwaysOnPort,
  );
  const serverlessModule = createTierServerModule(
    "functions-serverless",
    serverlessManifest,
    serverlessPort,
  );

  return {
    modules: [alwaysOnModule, serverlessModule],
    // The first load of the functions continues what a stopped process left.
    resumeInterruptedSaves: () =>
      Effect.runPromise(loadRuntime().pipe(Effect.asVoid)),
    stopResuming: () => lifetime.abort(),
    hasBackgroundTasks: () => (runtimeInstance?.backgroundTasks?.size ?? 0) > 0,
  };
});

const createSelfHostedServerModule = Effect.fnUntraced(function* ({
  env,
  host,
  listenFd,
}) {
  const entry = env.MEMEX_CORE_SERVER_ENTRY?.trim();
  if (!entry) {
    return yield* Effect.fail(
      new Error(
        "MEMEX_CORE_SERVER_ENTRY is required when self-hosted server is enabled",
      ),
    );
  }
  const port = parsePort(
    env.MEMEX_CORE_SERVER_PORT || env.PORT,
    3210,
    "server",
  );
  const bindHost = env.MEMEX_CORE_SERVER_HOST?.trim() || host;
  const mod = yield* io(() => import(pathToFileURL(entry).href));
  const serverConfig = mod.loadSelfHostedServerConfig({
    ...env,
    HOST: bindHost,
    PORT: String(port),
  });
  const server = mod.startSelfHostedServer(
    serverConfig,
    listenFd === undefined ? {} : { listenFd },
  );
  const close = createServerClose(server);
  if (!server.listening) {
    yield* io(() => once(server, "listening"));
  }
  if (listenFd !== undefined) {
    assertListeningOnPort(server, { port, label: "server", fd: listenFd });
  }
  return {
    name: "server",
    server,
    close,
    listen: () => {
      return Promise.resolve();
    },
    finish: Effect.void,
    hasBackgroundTasks: mod.hasRunningBackup,
  };
});

export const startCoreRuntimeEffect = Effect.fnUntraced(function* (
  env = process.env,
) {
  applyBackendNetworkDefaults();
  yield* installProcessErrorHandlers(env);

  const host = env.HOST?.trim() || "::";
  const listenFds = resolveCoreListenFds(env);
  const modules = [];
  // The server calls the functions, and both call auth and storage.
  const stopStages = [];
  let hasFunctionTasks = () => false;
  let resumeInterruptedSaves = () => Promise.resolve();
  let stopResuming = () => {};

  if (isEnabled(env.MEMEX_CORE_ENABLE_AUTH, true)) {
    modules.push(createAuthModule({ env, host }));
  }
  if (isEnabled(env.MEMEX_CORE_ENABLE_STORAGE, true)) {
    modules.push(createStorageModule({ env, host }));
  }
  stopStages.push([...modules]);
  if (isEnabled(env.MEMEX_CORE_ENABLE_FUNCTIONS, true)) {
    const functionsGroup = yield* createFunctionsModules({ env, host });
    modules.push(...functionsGroup.modules);
    stopStages.unshift(functionsGroup.modules);
    hasFunctionTasks = functionsGroup.hasBackgroundTasks;
    resumeInterruptedSaves = functionsGroup.resumeInterruptedSaves;
    stopResuming = functionsGroup.stopResuming;
  }
  if (isEnabled(env.MEMEX_CORE_ENABLE_SERVER, false)) {
    const serverModule = yield* createSelfHostedServerModule({
      env,
      host,
      listenFd: listenFds?.[modules.length],
    });
    modules.push(serverModule);
    stopStages.unshift([serverModule]);
  }

  if (modules.length === 0) {
    return yield* Effect.fail(new Error("[core] no modules enabled"));
  }
  if (listenFds && listenFds.length !== modules.length) {
    return yield* Effect.fail(
      new Error(
        `[core] received ${listenFds.length} listening sockets (LISTEN_FDS) for ${modules.length} modules (${modules.map((mod) => mod.name).join(", ")})`,
      ),
    );
  }

  yield* io(() =>
    Promise.all(modules.map((mod, index) => mod.listen(listenFds?.[index]))),
  );
  const idleWaker = yield* startIdleWakerIfEnabled(env, {
    resumeInterruptedSaves,
  });
  process.stdout.write(
    `[core] ready (${modules.map((mod) => mod.name).join(", ")})\n`,
  );
  // With idle sleep on, the waker loads the functions only when needed.
  if (!idleWaker) {
    void resumeInterruptedSaves().catch((error) =>
      console.error("[core] interrupted saves could not resume:", error),
    );
  }

  const background = [];
  if (typeof idleWaker?.stop === "function") {
    background.push({ name: "idle waker", finish: io(() => idleWaker.stop()) });
  }
  for (const mod of modules) {
    if (!mod.hasBackgroundTasks) continue;
    background.push({
      name: "backup",
      finish: waitUntil(() => !mod.hasBackgroundTasks()),
    });
  }
  let localActivityTracker = null;
  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    localActivityTracker?.stop();
    stopResuming();
    void Effect.runPromise(
      stopParts({
        stages: stopStages,
        background,
        limitMs: resolveStopLimitMs(env),
      }),
    ).then((exitCode) => process.exit(exitCode));
  }

  // systemd signals the whole service, and the supervisor then its child.
  // Without a listener the second signal ends the drain.
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  const coreServers = modules.map((mod) => mod.server);
  const coreHasBackgroundTasks = () =>
    hasFunctionTasks() || modules.some((mod) => mod.hasBackgroundTasks?.());

  localActivityTracker = createLocalActivityTracker({
    run: Effect.runFork,
    activityFile: env.MEMEX_LOCAL_IDLE_ACTIVITY_FILE,
    servers: coreServers,
    hasBackgroundTasks: coreHasBackgroundTasks,
  });

  const idleRestart = yield* startIdleRestartIfEnabled(env, {
    socketActivated: listenFds !== null,
    servers: coreServers,
    hasBackgroundTasks: coreHasBackgroundTasks,
    onIdle: ({ idleMinutes }) => {
      process.stdout.write(
        `[core] idle for ${idleMinutes} min after use; exiting so the supervisor restarts core with fresh memory\n`,
      );
      shutdown();
    },
  });

  return { modules, shutdown, idleRestart };
});
export function startCoreRuntime(env) {
  return Effect.runPromise(startCoreRuntimeEffect(env));
}

// True through a symlinked install root too (/opt/memex/current).
const isEntrypoint = import.meta.main;

if (isEntrypoint) {
  await Effect.runPromise(startCoreRuntimeEffect(process.env));
}
