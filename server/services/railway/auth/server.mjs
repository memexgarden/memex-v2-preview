import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import path from "node:path";
import { finished } from "node:stream";
import { fileURLToPath } from "node:url";
import { Cause, Effect, Result } from "effect";
import { Pool } from "pg";
import {
  createReadinessCheck,
  formatDatabaseError,
  retryStartupDatabaseStep,
} from "./database-readiness.mjs";
import { createIdentity } from "./identity.mjs";
import { checkIdentitySchema } from "./migrations.mjs";
import { attempt } from "./operation.mjs";
import { createOAuthTransport } from "./oauth.mjs";
import { createSetupProviderVerification } from "./setup-provider-verification.mjs";
import { oauthProviderConfiguration } from "./oauth-providers.mjs";
import { AuthAccountStorage } from "./auth-account-storage.mjs";
import { createSessionTransport } from "./sessions.mjs";
import { createExtensionSessionLinkTransport } from "./extension-session-link.mjs";
import { AdminAccountLogic, createAdminTransport } from "./admin.mjs";
import { applyBackendNetworkDefaults } from "../../../launcher/network-defaults.mjs";

// The launcher kills the service 15 seconds after the stop signal.
const SHUTDOWN_TIMEOUT_MS = 14_000;
const MAX_BODY_BYTES = 65536;

/** Reads the body, or returns null when it is too large. */
const readBody = (incoming) =>
  attempt(async () => {
    const chunks = [];
    let bytes = 0;
    // The caller still has to answer on this connection.
    for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) return null;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  });

const createAuthRuntimeEffect = Effect.fnUntraced(function* (env) {
  const required = (name) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing ${name}`);
    return value;
  };

  const gatewaySecret = env.MEMEX_AUTH_GATEWAY_SECRET?.trim();
  const gatewaySecretDigest =
    gatewaySecret && Buffer.byteLength(gatewaySecret) >= 32
      ? createHash("sha256").update(gatewaySecret).digest()
      : null;

  function authClientAddress(incoming) {
    const address = incoming.headers["x-memex-auth-client-ip"];
    const proof = incoming.headers["x-memex-auth-gateway-secret"];
    if (
      gatewaySecretDigest &&
      typeof address === "string" &&
      !address.includes("%") &&
      isIP(address) &&
      typeof proof === "string" &&
      timingSafeEqual(
        gatewaySecretDigest,
        createHash("sha256").update(proof).digest(),
      )
    ) {
      return address;
    }
    return incoming.socket.remoteAddress || "127.0.0.1";
  }

  const publicURL = new URL(required("MEMEX_PUBLIC_ORIGIN"));
  if (
    publicURL.origin !== required("MEMEX_PUBLIC_ORIGIN") ||
    (publicURL.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(publicURL.hostname))
  ) {
    throw new Error(
      "MEMEX_PUBLIC_ORIGIN must be the public HTTPS origin or local loopback origin",
    );
  }
  const publicOrigin = publicURL.origin;
  const signingKey = required("MEMEX_AUTH_SIGNING_KEY");
  const secret = required("BETTER_AUTH_SECRET");
  if (Buffer.byteLength(secret) < 32 || secret === signingKey)
    throw new Error("Configure separate strong session and signing keys");
  const trustedOrigins = (env.MEMEX_CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const redirectURLs = (env.MEMEX_AUTH_REDIRECT_URLS || "").split(",");
  // The Chrome Web Store extension when unset, as in the self-hosted server config.
  const extensionOrigins = (
    env.MEMEX_EXTENSION_IDS?.trim() || "jafcdndekgfbdajgmkiogbjackacckdp"
  )
    .split(",")
    .map((value) => value.trim())
    .filter((id) => /^[a-p]{32}$/.test(id))
    .map((id) => "chrome-extension://" + id);

  const mode = env.MEMEX_AUTH_MODE || "serve";
  if (!["prepare", "serve"].includes(mode))
    throw new Error("Unknown MEMEX_AUTH_MODE");

  const rawIdleSleepMinutes = env.MEMEX_IDLE_SLEEP_MINUTES?.trim() ?? "";
  const idleSleepMinutes = /^\d+$/.test(rawIdleSleepMinutes)
    ? Number.parseInt(rawIdleSleepMinutes, 10)
    : 0;
  const poolMax = Number(env.MEMEX_AUTH_PG_POOL_MAX?.trim() || 12);
  if (!Number.isSafeInteger(poolMax) || poolMax < 1)
    throw new Error("Invalid MEMEX_AUTH_PG_POOL_MAX");

  const options = {
    options: "-c search_path=memex_auth,pg_catalog",
    max: poolMax,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    keepAlive: true,
    ...(idleSleepMinutes > 0 ? { min: 0, allowExitOnIdle: true } : {}),
    ...(env.MEMEX_DATABASE_SSL === "true"
      ? { ssl: { rejectUnauthorized: true } }
      : {}),
  };
  const pgPort = env.PGPORT ? Number(env.PGPORT) : undefined;
  const poolConfig = env.MEMEX_DATABASE_URL
    ? { ...options, connectionString: env.MEMEX_DATABASE_URL }
    : {
        ...options,
        ...(env.PGHOST ? { host: env.PGHOST } : {}),
        ...(Number.isFinite(pgPort) ? { port: pgPort } : {}),
        ...(env.PGDATABASE ? { database: env.PGDATABASE } : {}),
        ...(env.PGUSER ? { user: env.PGUSER } : {}),
        password:
          env.PGPASSWORD?.trim() || required("MEMEX_AUTH_DATABASE_PASSWORD"),
      };
  const pool = new Pool(poolConfig);
  // Without a listener, a connection that breaks while a transaction uses it
  // stops the process. The query of that transaction reports the failure.
  pool.on("connect", (client) => client.on("error", () => {}));
  pool.on("error", (error) => {
    // Driver errors on idle connections can contain credentials; log only safe metadata.
    console.error("Memex Auth database pool error", formatDatabaseError(error));
  });

  return yield* Effect.gen(function* () {
    const { genericProviders, socialProviders } = oauthProviderConfiguration({
      publicOrigin,
      env,
    });
    const auth = yield* attempt(() =>
      createIdentity({
        pool,
        publicOrigin,
        secret,
        trustedOrigins: [...trustedOrigins, ...extensionOrigins],
        providers: genericProviders,
        socialProviders,
      }),
    );
    const startupDeadlineMs = Date.now() + 120000;
    yield* retryStartupDatabaseStep(
      "identity schema check",
      checkIdentitySchema({ pool, auth }),
      startupDeadlineMs,
    );

    const checkDatabaseReadiness = createReadinessCheck(pool);
    const accountStorage = new AuthAccountStorage(pool);
    const sessionTransport = createSessionTransport({
      pool,
      accountStorage,
      auth,
      publicOrigin,
      signingKey,
    });
    const origins = new Set([
      publicOrigin,
      ...trustedOrigins,
      ...extensionOrigins,
    ]);
    const adminAccounts = new AdminAccountLogic({ auth, accountStorage });
    const setupProviderVerification =
      env.MEMEX_RUNTIME_MODE === "self-hosted"
        ? createSetupProviderVerification(publicOrigin)
        : null;
    const routes = [
      createExtensionSessionLinkTransport({
        pool,
        auth,
        publicOrigin,
        sessionTransport,
        linkOrigins: origins,
      }),
      createAdminTransport({
        logic: adminAccounts,
        adminHashes: JSON.parse(required("MEMEX_AUTH_ADMIN_HASHES")),
        callers: JSON.parse(required("MEMEX_AUTH_CALLER_HASHES")),
        setupProviderVerification,
      }),
      ...(setupProviderVerification
        ? [{ handle: setupProviderVerification.handleCallback }]
        : []),
      createOAuthTransport({
        pool,
        auth,
        publicOrigin,
        sessionTransport,
        trustedOrigins,
        redirectURLs,
      }),
      sessionTransport,
    ];

    const accepted = new Set();
    let isClosing = false;

    const respond = Effect.fnUntraced(function* (incoming, outgoing) {
      const finish = Effect.fnUntraced(function* (result) {
        outgoing.statusCode = result.status;
        outgoing.setHeader("Cache-Control", "no-store");
        outgoing.setHeader("Referrer-Policy", "no-referrer");
        outgoing.setHeader("X-Content-Type-Options", "nosniff");
        result.headers.forEach((value, key) => {
          if (key !== "set-cookie" && key !== "content-length")
            outgoing.setHeader(key, value);
        });
        const cookies = result.headers.getSetCookie();
        if (cookies.length) outgoing.setHeader("Set-Cookie", cookies);
        // A proxy must not send its next request on this connection.
        if (isClosing) outgoing.setHeader("Connection", "close");
        const body = Buffer.from(yield* attempt(() => result.arrayBuffer()));
        // The request ends when the client has the answer or is gone.
        yield* Effect.callback((resume) => {
          finished(outgoing, () => resume(Effect.void));
          outgoing.end(body);
        });
      });
      yield* Effect.gen(function* () {
        const url = new URL(publicOrigin);
        const incomingURL = new URL(incoming.url, publicOrigin);
        // The instance gateway strips /api/v1/auth before forwarding to the auth cluster.
        url.pathname = incomingURL.pathname.startsWith("/api/v1/auth/")
          ? incomingURL.pathname
          : "/api/v1/auth" + incomingURL.pathname;
        url.search = incomingURL.search;
        if (url.pathname === "/api/v1/auth/healthz") {
          return yield* finish(
            Response.json({
              status: "ok",
              authority: "better-auth",
              mode,
            }),
          );
        }
        if (url.pathname === "/api/v1/auth/health") {
          const ready = yield* Effect.result(checkDatabaseReadiness);
          if (Result.isSuccess(ready)) {
            return yield* finish(
              Response.json({
                status: "ok",
                authority: "better-auth",
                mode,
              }),
            );
          }
          console.warn(
            "Memex Auth readiness check failed",
            formatDatabaseError(ready.failure),
          );
          return yield* finish(
            Response.json(
              {
                status: "degraded",
                authority: "better-auth",
                mode,
              },
              { status: 503 },
            ),
          );
        }
        if (mode !== "serve")
          return yield* finish(
            Response.json(
              {
                message: "Authentication is staged for database cutover",
              },
              { status: 503 },
            ),
          );
        const origin = incoming.headers.origin;
        if (origin && origins.has(origin)) {
          outgoing.setHeader("Access-Control-Allow-Origin", origin);
          outgoing.setHeader("Vary", "Origin");
          outgoing.setHeader("Access-Control-Allow-Credentials", "true");
        } else if (
          origin &&
          !(
            url.pathname === "/api/v1/auth/callback" &&
            origin === "https://appleid.apple.com"
          )
        ) {
          return yield* finish(
            Response.json(
              { message: "Unregistered application origin" },
              { status: 403 },
            ),
          );
        }
        if (incoming.method === "OPTIONS") {
          outgoing.setHeader(
            "Access-Control-Allow-Methods",
            "GET, POST, PUT, DELETE, OPTIONS",
          );
          outgoing.setHeader(
            "Access-Control-Allow-Headers",
            "authorization, x-memex-key, content-type, x-client-info, x-memex-api-version",
          );
          return yield* finish(new Response(null, { status: 204 }));
        }
        const body = yield* readBody(incoming);
        if (!body) {
          yield* finish(
            Response.json(
              { message: "Request body too large" },
              { status: 413 },
            ),
          );
          incoming.destroy();
          return;
        }
        if (
          body.length &&
          (incoming.method === "GET" || incoming.method === "HEAD")
        ) {
          return yield* finish(
            Response.json(
              {
                message: "GET and HEAD requests cannot have a body",
              },
              { status: 400 },
            ),
          );
        }
        const headers = new Headers();
        for (const name of [
          "authorization",
          "content-type",
          "cookie",
          "origin",
          "user-agent",
          "x-memex-api-version",
        ]) {
          if (typeof incoming.headers[name] === "string")
            headers.set(name, incoming.headers[name]);
        }
        // Better Auth sees a single address established by our gateway or
        // the socket. The inbound forwarding chain and proof stay private.
        headers.set("x-forwarded-for", authClientAddress(incoming));
        const request = new Request(url, {
          method: incoming.method,
          headers,
          ...(body.length && { body }),
        });
        for (const route of routes) {
          const response = yield* route.handle(request);
          if (response) return yield* finish(response);
        }
        return yield* finish(
          Response.json(
            { message: "Unknown authentication endpoint" },
            { status: 404 },
          ),
        );
      }).pipe(
        Effect.catchCause((cause) => {
          const error = Cause.squash(cause);
          // Login requests and driver errors can contain credentials. Log only the error class.
          console.error(
            "Memex Auth request failed",
            error instanceof Error ? error.name : "UnknownError",
          );
          return finish(
            Response.json(
              { message: "Authentication service error" },
              { status: 500 },
            ),
          );
        }),
      );
    });

    // Not tied to the connection: an accepted write finishes after its client left.
    function handleRequest(incoming, outgoing) {
      const answered = Effect.runPromise(respond(incoming, outgoing));
      const settle = () => accepted.delete(answered);
      accepted.add(answered);
      answered.then(settle, settle);
      return answered;
    }

    const close = Effect.gen(function* () {
      isClosing = true;
      while (accepted.size) yield* attempt(() => Promise.allSettled(accepted));
      yield* attempt(() => pool.end());
    });

    const createHttpServer = () =>
      createServer(
        { maxHeaderSize: 16384, requestTimeout: 15000 },
        handleRequest,
      );

    return {
      mode,
      pool,
      auth,
      resetLocalPassword: (input) =>
        Effect.runPromise(adminAccounts.resetLocalPassword(input)),
      handleRequest,
      createHttpServer,
      /** Waits for the accepted requests, then closes the pool. */
      close: () => Effect.runPromise(close),
    };
  }).pipe(Effect.onError(() => Effect.ignore(attempt(() => pool.end()))));
});

export function createAuthRuntime(env = process.env) {
  return Effect.runPromise(createAuthRuntimeEffect(env));
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

const resetPassword = Effect.fnUntraced(function* (runtime) {
  if (runtime.mode !== "serve")
    return yield* Effect.fail(
      new Error("Account changes require an active auth instance"),
    );
  const userId = process.argv[3];
  if (!userId || process.stdin.isTTY) {
    return yield* Effect.fail(
      new Error(
        "Usage: memex-auth reset-password <user UUID> with the new password on standard input",
      ),
    );
  }
  const input = yield* attempt(async () => {
    let text = "";
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) {
      text += chunk;
      if (Buffer.byteLength(text) > 4096)
        throw new Error("Password input is too long");
    }
    return text;
  });
  yield* attempt(() =>
    runtime.resetLocalPassword({
      userId,
      password: input.replace(/\r?\n$/, ""),
    }),
  );
});

const stopServer = Effect.fnUntraced(function* (server, runtime) {
  server.close();
  const closed = yield* attempt(() => runtime.close()).pipe(
    Effect.timeout(SHUTDOWN_TIMEOUT_MS),
    Effect.result,
  );
  if (Result.isFailure(closed)) {
    console.error(
      "Memex Auth stopped before its requests finished",
      formatDatabaseError(closed.failure),
    );
  }
  // An abandoned provider request would keep the process alive.
  process.exit(Result.isFailure(closed) ? 1 : 0);
});

if (isEntrypoint) {
  applyBackendNetworkDefaults();
  const command = process.argv[2];
  if (command && command !== "reset-password")
    throw new Error("Unknown Memex Auth command");

  if (command === "reset-password") {
    await Effect.runPromise(
      Effect.acquireUseRelease(
        createAuthRuntimeEffect(process.env),
        resetPassword,
        (runtime) => attempt(() => runtime.close()),
      ),
    );
    process.stdout.write("Password changed and existing sessions revoked.\n");
  } else {
    const runtime = await createAuthRuntime(process.env);
    process.on("unhandledRejection", (reason) => {
      // Driver and auth errors can contain credentials or tokens; log only safe metadata.
      console.error(
        "Memex Auth unhandled promise rejection",
        formatDatabaseError(reason),
      );
    });
    process.on("uncaughtExceptionMonitor", (error, origin) => {
      console.error(
        `Memex Auth uncaught exception monitor origin=${origin}`,
        formatDatabaseError(error),
      );
    });

    const server = runtime.createHttpServer();
    server.listen(
      Number(process.env.PORT || 9999),
      process.env.HOST || "::",
      () => process.stdout.write(`Memex Better Auth ready (${runtime.mode})\n`),
    );
    let isStopping = false;
    // Without a listener, a second stop signal ends the open requests.
    const shutdown = () => {
      if (isStopping) return;
      isStopping = true;
      void Effect.runPromise(stopServer(server, runtime));
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  }
}
