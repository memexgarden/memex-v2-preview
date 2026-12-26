import { App, setExperimental } from "@supabase/lite";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { FaviconDiscoveryService } from "@app/common/features/favicons/services/favicon-discovery-service";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { loadSelfHostedServerConfig } from "../../../server/src/features/self-hosting/runtime/config.ts";
import * as functionNames from "../../../server/src/features/cloud-functions/utils/registry.ts";
import { createTestBackendServices } from "../../../server/src/features/core/tests/test-services.ts";
import { loadTiktokFixture } from "../../../server/src/features/tiktok/testing/fixtures.ts";
import { TypeSafeService } from "../../../server/src/features/typesafe/services/type-safe-service.ts";
import { createSelfHostedFunctionRuntime } from "../../../server/src/features/self-hosting/runtime/function-runtime.ts";
import { createSelfHostedStaticWebRuntime } from "../../../server/src/features/self-hosting/runtime/static-web.ts";
import {
  toWebRequest,
  writeWebResponse,
} from "../../../server/src/features/core/utils/node-http.ts";
import { createAuthTokens } from "./auth-tokens.ts";
import {
  createDatabaseTemplate,
  openTestDatabase,
  readDatabaseTemplate,
} from "./database.ts";
import { createTestObjectStorage } from "./object-storage.ts";
import { servePostgresAddress } from "./postgres-address.ts";
import { testPublishableKey as publishableKey } from "./project.ts";

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("Pass the test app port allocated by the E2E runner.");
}

const origin = `http://127.0.0.1:${port}`;
const secretKey =
  process.env.MEMEX_E2E_SECRET_KEY ??
  `sb_secret_${randomUUID().replaceAll("-", "")}`;
const jwtSecret = randomUUID() + randomUUID();
const authTokens = createAuthTokens({
  issuer: `${origin}/api/v1/auth`,
  liteSecret: jwtSecret,
});
for (const name of [
  "MEMEX_PUBLIC_API_URL",
  "MEMEX_INTERNAL_URL",
  "MEMEX_INTERNAL_AUTH_URL",
  "MEMEX_INTERNAL_REST_URL",
  "MEMEX_FUNCTIONS_URL",
  "DATABASE_URL",
  "DIRECT_DATABASE_URL",
  "MEMEX_DIRECT_DATABASE_URL",
])
  delete process.env[name];
Object.assign(process.env, {
  MEMEX_API_URL: origin,
  MEMEX_PUBLIC_ORIGIN: origin,
  MEMEX_ANON_KEY: publishableKey,
  MEMEX_SERVICE_ROLE_KEY: secretKey,
  MEMEX_STORAGE_KEY: secretKey,
  MEMEX_AUTH_KEY: secretKey,
  MEMEX_AUTH_PUBLIC_KEY: authTokens.publicKey,
  MEMEX_FUNCTIONS_TEST_MODE: "true",
  MEMEX_SOCIAL_PROVIDER_MODE: "disabled",
  X_SYNC_TOKEN_ENCRYPTION_KEY: randomUUID(),
  X_OAUTH_CLIENT_ID: randomUUID(),
  X_OAUTH_CLIENT_SECRET: randomUUID(),
  X_SYNC_WEBHOOK_ID: randomUUID(),
});
const dataRoute = /^\/api\/v1\/(auth|rest|storage)(?=\/|$)/;
const functionApp = new AsyncLocalStorage<
  Awaited<ReturnType<typeof createApplication>>
>();
/** The answers that a test gives for outside addresses. All others fail. */
const outsideAnswers = new Map<
  string,
  { status: number; contentType: string; bodyBase64: string }
>();
/** Requests for these addresses wait until the test sets the answer again. */
const heldAddresses = new Map<string, PromiseWithResolvers<void>>();
function releaseAddress(address: string): void {
  heldAddresses.get(address)?.resolve();
  heldAddresses.delete(address);
}
/** The search index accepts what a save writes to it, and has no reads. */
const isIndexWrite = ({ pathname }: URL) =>
  /^\/collections\/\w+\/points(\/(payload|delete|vectors|vectors\/delete))?$/.test(
    pathname,
  );
// The check of an outside address must not depend on a real name server.
dns.lookup = (async () => [
  { address: "93.184.216.34", family: 4 },
]) as unknown as typeof dns.lookup;
syncBuiltinESMExports();
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== origin) {
    const answer = outsideAnswers.get(url.href);
    if (url.origin === process.env.QDRANT_URL && isIndexWrite(url))
      return Promise.resolve(
        Response.json({ status: "ok", result: { status: "completed" } }),
      );
    if (answer)
      return Promise.resolve(heldAddresses.get(url.href)?.promise).then(
        () =>
          new Response(Buffer.from(answer.bodyBase64, "base64"), {
            status: answer.status,
            headers: { "content-type": answer.contentType },
          }),
      );
    return Promise.reject(new Error(`External E2E request: ${url.origin}`));
  }
  const active = functionApp.getStore();
  if (!active || !dataRoute.test(url.pathname)) {
    return Promise.reject(
      new Error(`Unsupported server E2E request: ${url.pathname}`),
    );
  }
  return dispatchDataRequest(new Request(input, init), active);
};

const config = loadSelfHostedServerConfig({
  PORT: String(port),
  MEMEX_INSTANCE_ID: randomUUID(),
  MEMEX_PUBLIC_ORIGIN: origin,
  MEMEX_SERVER_VERSION: "0.0.0",
  MEMEX_MIN_EXTENSION_VERSION: "0.0.0",
  MEMEX_PUBLISHABLE_KEY: publishableKey,
  MEMEX_SOCIAL_PROVIDER_MODE: "disabled",
  MEMEX_WEB_ROOT: fileURLToPath(
    new URL("../../../dist/client/web-self-hosted", import.meta.url),
  ),
  MEMEX_API_URL: origin,
  MEMEX_SERVICE_ROLE_KEY: secretKey,
  PROVIDER_RUNTIME_URL: origin,
  MEMEX_TRANSCRIPTION_RUNTIME_URL: origin,
  MEMEX_MODEL_ORIGIN: origin,
});
/** The model that checks a saved page accepts each page. */
const approvePage: typeof fetch = async (_input, init) => {
  const { model, questions } = JSON.parse(String(init?.body)) as {
    model: string;
    questions: Record<string, { criteria: Record<string, string> }>;
  };
  const approved = ["usable", "same_page_complete"];
  const answers = Object.entries(questions).map(([name, { criteria }]) => {
    const choice = approved.find((answer) => answer in criteria);
    if (!choice) throw new Error(`No test answer for the question ${name}`);
    const probabilities = Object.keys(criteria).map((answer) => [
      answer,
      answer === choice ? 1 : 0,
    ]);
    return [
      name,
      {
        type: "choice",
        choice,
        confidence: 1,
        probabilities: Object.fromEntries(probabilities),
      },
    ];
  });
  return Response.json({
    model,
    answers: Object.fromEntries(answers),
    usage: { input_tokens: 1, output_tokens: 1 },
  });
};
/** The recorded TikTok video, under the ID that the save asks for. */
const fetchRecordedTiktok = async (videoId: string): Promise<unknown> => {
  const { mockedPayload, videoId: recordedId } = loadTiktokFixture();
  return JSON.parse(
    JSON.stringify(mockedPayload).replaceAll(recordedId, videoId),
  );
};
/**
 * A site has no icon unless a test sets one. A failed lookup is repeated, which
 * takes about 20 seconds for each saved page.
 */
const iconSites = new FaviconDiscoveryService({
  fetchFn: async (url, init) =>
    outsideAnswers.has(new URL(url).href)
      ? fetch(url, init)
      : new Response(null, { status: 404 }),
});
const staticWeb = createSelfHostedStaticWebRuntime(config);
const logger = new ConsoleLoggerService({ minLevel: "info" });
const functions = createSelfHostedFunctionRuntime({
  config,
  logger,
  functionNames,
  createServices: () => ({
    ...createTestBackendServices({
      overrides: { tiktok: { fetchPostDetail: fetchRecordedTiktok } },
    }),
    faviconDiscovery: iconSites,
    typeSafe: new TypeSafeService({ apiKey: "test", fetch: approvePage }),
    pdfIngestionRunner: {
      initializePdfSource: async (input) =>
        (await import("./pdf-worker.ts")).initializePdfSource(input),
    },
  }),
});
setExperimental("storage", true);
const templateFile = process.env.MEMEX_E2E_DATABASE_TEMPLATE;
const snapshot = await (templateFile
  ? readDatabaseTemplate(templateFile)
  : createDatabaseTemplate());

async function createApplication() {
  const connection = await openTestDatabase(snapshot);
  try {
    const app = new App({
      connection,
      auth: {
        enabled: true,
        jwt_secret: jwtSecret,
        publishable_key: publishableKey,
        secret_key: secretKey,
        site_url: origin,
        email: { enable_confirmations: false },
      },
      storage: { enabled: true },
      options: { server: { disableFallback: true } },
    });
    app._storageAdapter = createTestObjectStorage();
    await app.init();
    await connection.driver.exec(
      `insert into storage.buckets (id, name, public)
       select name, name, false
         from unnest(array['images', 'media', 'pdf-assets', 'content-bodies']) as name
       on conflict do nothing`,
    );
    return { app, connection };
  } catch (error) {
    await connection.close();
    throw error;
  }
}

// All requests share the one session of PGlite, and Lite sends the statements of
// a transaction one by one. A turn keeps the others out of that transaction.
let lastTurn: Promise<unknown> = Promise.resolve();
function runAlone<Result>(work: () => Promise<Result>): Promise<Result> {
  const turn = lastTurn.then(work);
  lastTurn = turn.catch(() => {});
  return turn;
}

/** Records the session as the auth service does, and signs its token. */
async function issueSession(
  response: Response,
  connection: Awaited<ReturnType<typeof openTestDatabase>>,
): Promise<Response> {
  if (!response.headers.get("content-type")?.includes("application/json"))
    return response;
  const body = (await response.json()) as { access_token?: unknown } | null;
  const { status } = response;
  if (typeof body?.access_token !== "string")
    return Response.json(body, { status });
  const { claims, token } = authTokens.issue(body.access_token);
  await connection.driver.query(
    `insert into memex_auth."user" (id, name, email, "emailVerified", "isAnonymous")
     select id, coalesce(email, id::text), coalesce(email, id::text),
            email_confirmed_at is not null, is_anonymous
       from auth.users where id = $1
     on conflict (id) do nothing`,
    [claims.sub],
  );
  await connection.driver.query(
    `insert into memex_auth.session (id, token, "userId", "expiresAt", "updatedAt")
     values ($1::uuid, $1::text, $2, to_timestamp($3), now())
     on conflict (id) do update set "expiresAt" = excluded."expiresAt"`,
    [claims.session_id, claims.sub, claims.exp],
  );
  return Response.json({ ...body, access_token: token }, { status });
}

async function readAuthAdminUser(
  request: Request,
  connection: Awaited<ReturnType<typeof openTestDatabase>>,
  userId: string,
): Promise<Response> {
  if (request.headers.get("authorization") !== `Bearer ${secretKey}`) {
    return Response.json(
      { message: "Service authentication required" },
      { status: 401 },
    );
  }
  const result = await connection.driver.query(
    `select id, aud, role, email, email_confirmed_at, phone, is_anonymous,
                raw_app_meta_data as app_metadata, raw_user_meta_data as user_metadata,
                created_at, updated_at, last_sign_in_at,
                (select coalesce(jsonb_agg(to_jsonb(i) ||
                          jsonb_build_object('identity_id', i.id)), '[]')
                   from auth.identities i where i.user_id = users.id) as identities
         from auth.users where id = $1 and deleted_at is null`,
    [userId],
  );
  const user = result.rows[0];
  return user
    ? Response.json(user)
    : Response.json({ message: "User not found" }, { status: 404 });
}

const uploadSigning = /^\/storage\/v1(?=\/object\/upload\/sign\/)/;
const isObjectRead = /^\/storage\/v1\/object\//;
/** Lite answers `signedUrl` where the storage client reads `url`. */
async function nameUploadUrl(response: Response): Promise<Response> {
  if (!response.ok) return response;
  const { signedUrl, ...answer } = (await response.json()) as {
    signedUrl: string;
  };
  return Response.json({
    ...answer,
    url: signedUrl.replace(uploadSigning, ""),
  });
}

/** Lite leaves out the code that the storage service gives for a missing file. */
async function nameMissingObject(response: Response): Promise<Response> {
  const answer = (await response.json()) as { message?: string };
  return Response.json(
    answer.message === "Object not found"
      ? { ...answer, code: "NoSuchKey" }
      : answer,
    { status: response.status },
  );
}

async function dispatchDataRequest(
  request: Request,
  { app, connection }: Awaited<ReturnType<typeof createApplication>>,
) {
  const userId = /^\/api\/v1\/auth\/admin\/users\/([0-9a-f-]{36})$/i.exec(
    new URL(request.url).pathname,
  )?.[1];
  const liteRequest = await toLiteRequest(request);
  return runAlone(async () => {
    if (request.method === "GET" && userId)
      return readAuthAdminUser(request, connection, userId);
    const response = await app.fetch(liteRequest);
    const { pathname } = new URL(liteRequest.url);
    if (pathname.startsWith("/auth/"))
      return issueSession(response, connection);
    if (request.method === "GET" && isObjectRead.test(pathname) && !response.ok)
      return nameMissingObject(response);
    return request.method === "POST" && uploadSigning.test(pathname)
      ? nameUploadUrl(response)
      : response;
  });
}

// Lite serves each data API at /<service>/v1 and reads the key from `apikey`.
async function toLiteRequest(request: Request): Promise<Request> {
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(dataRoute, "/$1/v1");
  const headers = new Headers(request.headers);
  const key = headers.get("x-memex-key");
  if (key !== null) {
    headers.delete("x-memex-key");
    headers.set("apikey", key);
  }
  const bearer = /^Bearer (.+)$/i.exec(headers.get("authorization") ?? "")?.[1];
  const liteToken = bearer && authTokens.toLite(bearer);
  if (liteToken) headers.set("authorization", `Bearer ${liteToken}`);
  return new Request(url, {
    method: request.method,
    headers,
    body: request.body ? await request.arrayBuffer() : undefined,
    signal: request.signal,
  });
}

let application = await createApplication();
const postgres = await servePostgresAddress({
  getDatabase: () => application.connection.driver,
  runAlone,
});
process.env.MEMEX_DIRECT_DATABASE_URL = postgres.url;
let resetQueue = Promise.resolve();
const activeRequests = new Set<Promise<unknown>>();

async function withApplication<Result>(
  handle: (active: typeof application) => Promise<Result>,
): Promise<Result> {
  for (;;) {
    const pendingReset = resetQueue;
    await pendingReset;
    if (pendingReset !== resetQueue) continue;
    const request = handle(application);
    activeRequests.add(request);
    try {
      return await request;
    } finally {
      activeRequests.delete(request);
    }
  }
}

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? "/", origin);
    if (request.method === "POST" && url.pathname === "/__e2e/reset") {
      // A save goes on after its answer and would write to the new database. Its
      // own requests wait for a reset, so the reset starts after them.
      for (const address of heldAddresses.keys()) releaseAddress(address);
      await Promise.allSettled(activeRequests);
      await functions.waitForBackgroundTasks();
      const reset = resetQueue.then(async () => {
        await Promise.allSettled(activeRequests);
        outsideAnswers.clear();
        const next = await createApplication();
        const previous = application;
        application = next;
        await previous.connection.close();
      });
      resetQueue = reset.catch(() => {});
      await reset;
      response.writeHead(204).end();
      return;
    }

    if (request.method === "POST" && url.pathname === "/__e2e/query") {
      const webRequest = await toWebRequest({
        request,
        url,
        maxBodyBytes: config.maxRequestBodyBytes,
      });
      const { sql, params } = (await webRequest.json()) as {
        sql: string;
        params?: unknown[];
      };
      const result = await withApplication(({ connection: { driver } }) =>
        runAlone<unknown>(() =>
          params ? driver.query(sql, params) : driver.exec(sql),
        ),
      );
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(result));
      return;
    }

    if (request.method === "POST" && url.pathname === "/__e2e/outside") {
      const webRequest = await toWebRequest({
        request,
        url,
        maxBodyBytes: config.maxRequestBodyBytes,
      });
      const { address, isHeld, ...answer } = await webRequest.json();
      const { href } = new URL(address);
      releaseAddress(href);
      if (isHeld) heldAddresses.set(href, Promise.withResolvers());
      outsideAnswers.set(href, answer);
      response.writeHead(204).end();
      return;
    }

    if (request.method === "GET" && url.pathname === "/__e2e/account-state") {
      const userId = url.searchParams.get("userId");
      if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) {
        response.writeHead(400).end();
        return;
      }
      const result = await withApplication(({ connection }) =>
        runAlone(() =>
          connection.driver.query<{
            sessions: number;
            email: string | null;
          }>(
            `select
                        (select count(*)::integer from auth.sessions where user_id = $1) as sessions,
                        (select email from public.user_profiles where id = $1) as email`,
            [userId],
          ),
        ),
      );
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(result.rows[0]));
      return;
    }

    if (dataRoute.test(url.pathname)) {
      const webRequest = await toWebRequest({
        request,
        url,
        maxBodyBytes: config.maxRequestBodyBytes,
      });
      await withApplication(async (active) => {
        const result = await dispatchDataRequest(webRequest, active);
        await writeWebResponse({
          requestMethod: webRequest.method,
          source: result,
          target: response,
        });
      });
      return;
    }

    if (url.pathname.startsWith("/api/v1/functions/")) {
      await withApplication((active) =>
        functionApp.run(active, () =>
          functions.dispatch({ request, response, url }),
        ),
      );
      return;
    }

    if (await staticWeb.serve({ request, response, url })) return;
    response.writeHead(404).end("No matching endpoint in the E2E app.");
  })().catch((error: unknown) => {
    console.error(error);
    if (response.headersSent) {
      response.destroy();
    } else {
      response.writeHead(500).end("E2E app request failed.");
    }
  });
});

server.once("error", () => {
  process.exitCode = 1;
  void application.connection.close();
});
// The client tests run on a database template. Their fake timers also stop the
// timers of `fetch`, which then waits on a kept connection until the server
// closes it, or sends a request while it closes. So no connection is kept.
if (templateFile) server.maxRequestsPerSocket = 1;
server.listen(port, "127.0.0.1");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    postgres.close();
    server.close(() => {
      // The server keeps Postgres connections open, so the process would stay.
      void resetQueue
        .then(() => application.connection.close())
        .finally(() => process.exit());
    });
    server.closeAllConnections();
  });
}
