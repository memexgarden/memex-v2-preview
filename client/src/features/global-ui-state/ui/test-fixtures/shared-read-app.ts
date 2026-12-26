import { afterAll, beforeAll, inject, onTestFinished, vi } from "vitest";
import { App } from "@supabase/lite";
import { createClient, type Session } from "@supabase/supabase-js";
import { Window } from "happy-dom";
import {
  openTestDatabase,
  readDatabaseTemplate,
} from "../../../../../../testing/e2e/pglite/database";
import {
  takeTestServer,
  type TestServerAccess,
} from "../../../../../../testing/e2e/pglite/test-server";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { CloudFunctionsService } from "@/features/cloud-functions/services/cloud-functions-service";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import type { ComposerServiceInterface } from "@/features/chatgpt-composer/types";
import { AuthService } from "@/features/auth/services/auth-service";
import { setupCoreBackgroundModules } from "@/features/core/live/background-worker/core-modules";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { setupStorage } from "@/features/core/live/storage";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./global-ui-harness";
import {
  buildTestEntitlements,
  setupContentScriptLogicTest,
} from "./content-script-harness";

const origin = "http://127.0.0.1:54321";
const key = "sb_publishable_memex_pglite_e2e";
const localSecretKey = "sb_secret_" + crypto.randomUUID().replaceAll("-", "");
let connection: Awaited<ReturnType<typeof openTestDatabase>>;
let app: App;
let server: TestServerAccess | undefined;
let usesTestServer = false;

/**
 * Lets the tests of this file save through the server of the browser tests, on
 * its own database. Call it at the top level of the test file. The tests of a
 * file share that database, so each test needs its own accounts and content.
 */
export function runOnTestServer(): void {
  usesTestServer = true;
}

beforeAll(async () => {
  if (usesTestServer) {
    server = await takeTestServer(inject("testServerPool"));
    return;
  }
  const template = await fetch(`${inject("testServerPool")}/template`);
  if (!template.ok) throw new Error(await template.text());
  connection = await openTestDatabase(
    await readDatabaseTemplate(await template.json()),
  );
  app = new App({
    connection,
    auth: {
      enabled: true,
      jwt_secret: crypto.randomUUID() + crypto.randomUUID(),
      publishable_key: key,
      secret_key: localSecretKey,
      site_url: origin,
      email: { enable_confirmations: false },
    },
    options: { server: { disableFallback: true } },
  });
  await app.init();
}, 60000);
afterAll(async () => {
  await server?.giveBack();
  await connection?.close();
});

/** The server that `runOnTestServer` gave to this file. */
export function takenTestServer(): TestServerAccess {
  if (!server) throw new Error("The test file does not call runOnTestServer");
  return server;
}

/** Sets what the real server gets from an address outside Memex. */
export function answerOutside(
  answer: Parameters<TestServerAccess["answerOutside"]>[0],
): Promise<void> {
  return takenTestServer().answerOutside(answer);
}

/**
 * PostgREST takes only a table with both keys in its primary key as a junction.
 * The test server takes each table with both keys, and then refuses a library
 * read with its content as ambiguous. The name of the key gives it the same row.
 */
function namesContentKey(request: Request): Request {
  const url = new URL(request.url);
  const select = url.searchParams.get("select");
  if (!url.pathname.endsWith("/user_content_entities") || !select)
    return request;
  url.searchParams.set(
    "select",
    select.replace(
      "content_entities!inner",
      "content_entities!user_content_entities_content_id_fkey!inner",
    ),
  );
  return new Request(url, request);
}

async function setupSharedBackground(options?: {
  entitlements?: UsageEntitlement;
  /** The composer of the chat host that Memex runs in. */
  composerService?: ComposerServiceInterface;
  /** Storage of a real browser, for a test of data that must persist. */
  localArea?: BrowserStorageArea;
  /** Nobody is signed in, until Memex starts an anonymous account. */
  visitor?: boolean;
}) {
  const apiOrigin = server?.origin ?? origin;
  const sql: TestServerAccess["sql"] = server?.sql ?? connection.driver;
  // Keep the Node test environment for PGlite's migration files.
  const page = new Window({ url: apiOrigin });
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", page.document);
  vi.stubGlobal("localStorage", page.localStorage);
  vi.stubGlobal("sessionStorage", page.sessionStorage);
  vi.stubGlobal("location", page.location);
  onTestFinished(async () => {
    vi.unstubAllGlobals();
    await page.happyDOM.close();
  });
  const held = new Map<
    string,
    (response: Response, request: Request) => Promise<Response>
  >();
  const failing = new Set<string>();
  const requestHolds: {
    method: string;
    names: string[];
    requests: { release(): void; fail(): void }[];
  }[] = [];
  const paths: string[] = [];
  const db = createClient<CommonDatabase>(apiOrigin, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: crypto.randomUUID(),
    },
    global: {
      fetch: async (input, init) => {
        const request = namesContentKey(new Request(input, init));
        const path = new URL(request.url).pathname.split("/").at(-1)!;
        paths.push(path);
        if (failing.has(path)) throw new TypeError("Failed to fetch");
        const requestHold = requestHolds.find(
          ({ method, names }) =>
            method === request.method && names.includes(path),
        );
        if (requestHold) {
          const sent = Promise.withResolvers<void>();
          onTestFinished(() => sent.resolve());
          requestHold.requests.push({
            release: sent.resolve,
            fail: () => sent.reject(new TypeError("Failed to fetch")),
          });
          await sent.promise;
        }
        const hold = held.get(path);
        held.delete(path);
        const response = await (server ?? app).fetch(request);
        return hold ? hold(response, request) : response;
      },
    },
  });
  const holdNext = (path: string) => {
    const reached = Promise.withResolvers<Request>();
    const release = Promise.withResolvers<void>();
    held.set(path, async (response, request) => {
      reached.resolve(request);
      await release.promise;
      return response;
    });
    onTestFinished(() => release.resolve());
    return {
      reached: reached.promise,
      release: release.resolve,
      fail: release.reject,
    };
  };
  /** Holds each request to these tables before it goes to the server. */
  const holdRequests = (method: string, names: string[]) => {
    const requests: { release(): void; fail(): void }[] = [];
    requestHolds.push({ method, names, requests });
    return requests;
  };
  /** Each request fails until the returned function runs. */
  const failRequests = (path: string) => {
    failing.add(path);
    return () => failing.delete(path);
  };
  // The real server saves only for an account with credits.
  const storedEntitlements =
    options?.entitlements ?? (server && buildTestEntitlements());
  const registerAccount = async () => {
    const { data, error } = await db.auth.signUp({
      email: crypto.randomUUID() + "@example.com",
      password: crypto.randomUUID(),
    });
    if (error || !data.session) throw error ?? new Error("Missing session");
    return data.session;
  };
  const signUp = async () => {
    const account = await registerAccount();
    const { id, email } = account.user;
    await sql.query(
      'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1,$2,$2,true) on conflict (id) do nothing',
      [id, email],
    );
    await sql.query(
      "insert into public.user_profiles (id, email, entitlements) values ($1, $2, coalesce($3::jsonb, '{}'::jsonb)) on conflict (id) do nothing",
      [
        id,
        email,
        storedEntitlements ? JSON.stringify(storedEntitlements) : null,
      ],
    );
    await sql.query(
      "insert into public.user_public_profiles (user_id, display_name) values ($1, $2) on conflict (user_id) do nothing",
      [id, email],
    );
    return account;
  };
  const second = await signUp();
  const first = await signUp();
  let session = first;
  let isVisitor = options?.visitor ?? false;
  const authListeners = new Set<
    Parameters<AuthService["onAuthStateChanged"]>[0]
  >();
  const switchTo = async (next: Session) => {
    const { error } = await db.auth.setSession(next);
    if (error) throw error;
    session = next;
    const user = await services.auth.getCurrentUser();
    for (const notify of authListeners) notify(user);
  };
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: apiOrigin });
  Object.assign(webExtAPIs.storage.local, options?.localArea);
  const transport = new DirectRpcTransport();
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  };
  const deps = {
    ...rpc,
    webExtAPIs,
    db,
    getPublishableKey: () => key,
    getApiUrl: () => apiOrigin,
    getFunctionsUrl: () => apiOrigin,
  };
  const services = setupBackgroundTestServices(deps);
  // PGlite does not run a Realtime WebSocket server.
  services.contentProcessingRealtime = {
    subscribe: () => undefined,
    unsubscribe: () => undefined,
  };
  services.auth = new (class extends AuthService {
    private readUser = () => ({
      uid: session.user.id,
      email: session.user.email ?? null,
      displayName: null,
      photoURL: null,
      created_at: session.user.created_at,
      isAnonymous: session.user.is_anonymous ?? false,
    });
    override getCurrentUser = async () => (isVisitor ? null : this.readUser());
    override getCurrentUserWithAccessToken = async () =>
      isVisitor
        ? null
        : { ...this.readUser(), accessToken: session.access_token };
    // The auth of the test server takes no anonymous sign-in.
    override signInAnonymously = async () => {
      const next = await registerAccount();
      await sql.query(
        "update auth.users set is_anonymous = true where id = $1",
        [next.user.id],
      );
      next.user.is_anonymous = true;
      isVisitor = false;
      await switchTo(next);
      return this.readUser();
    };
    override onAuthStateChanged: AuthService["onAuthStateChanged"] = (
      listener,
    ) => {
      authListeners.add(listener);
      return () => authListeners.delete(listener);
    };
    override getCurrentSession: AuthService["getCurrentSession"] = async (
      account,
    ) => {
      if (isVisitor || (account && account.userId !== session.user.id))
        return null;
      return {
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresAt: session.expires_at ?? null,
        tokenType: session.token_type,
        providerToken: null,
        providerRefreshToken: null,
      };
    };
  })(deps);
  const storage = setupStorage({ database: createDatabaseService(db) });
  const cloud = services.cloudFunctions;
  if (!(cloud instanceof TestCloudFunctionsService))
    throw new Error("Expected the test cloud service");
  cloud.setMockResponse("get-current-user-settings", async () => ({
    settings: await storage.user.getCurrentUserSettings(session.user.id),
  }));
  const createServerFunctions = () => {
    if (!server) throw new Error("The test file does not call runOnTestServer");
    const { origin } = server;
    return new CloudFunctionsService({
      ...deps,
      getServices: () => services,
      getFunctionsUrl: () => origin,
      getAuthClient: () => ({
        getSession: async () => (isVisitor ? null : session) as never,
        refreshSession: async () => session as never,
      }),
    } as never);
  };
  const answerOnServer = (name: string) => {
    const serverFunctions = createServerFunctions();
    cloud.setMockResponse(name, ((
      input: never,
      callOptions?: { accessToken?: string; signal?: AbortSignal },
    ) =>
      serverFunctions.callFunction(
        name as never,
        input,
        callOptions,
      )) as never);
  };
  if (server) {
    for (const name of [
      "save-content-entity",
      "upload-image",
      "enqueue-auto-tagging-backfill",
      "prepare-pdf-source-upload",
      "delete-content-entity",
      "save-user-library-entry",
      "set-annotation-private",
      "upload-user-avatar",
      "upload-user-banner",
      "sync-x-profile",
      "get-agent-reference-context",
      "claim-shared-resource-invite",
      "resolve-shared-invite",
      ...(isVisitor ? ["initialize-user"] : []),
    ])
      answerOnServer(name);
    cloud.setMockResponse("stream-search", (input: Record<string, unknown>) =>
      createServerFunctions().streamJsonCall("stream-search", input),
    );
  }
  const modules = setupCoreBackgroundModules({
    ...rpc,
    webExtAPIs,
    services,
    storage,
    composerService: options?.composerService,
  });
  // A page save starts the onboarding module and does not wait for it.
  const onboardingSaves: Promise<unknown>[] = [];
  const { trackContentSaved } = modules.onboarding;
  modules.onboarding.trackContentSaved = (params) => {
    const save = trackContentSaved.call(modules.onboarding, params);
    onboardingSaves.push(save);
    return save;
  };
  onTestFinished(async () => {
    await modules.pageInteractions.cleanup();
    await Promise.allSettled(onboardingSaves);
    await Promise.all(Object.values(modules).map((module) => module.cleanup()));
    transport.destroy();
  });
  const entitlements = options?.entitlements
    ? { entitlements: options.entitlements }
    : {};
  const firstUser = buildTestUser({
    id: first.user.id,
    email: first.user.email!,
    ...entitlements,
  });
  const secondUser = buildTestUser({
    id: second.user.id,
    email: second.user.email!,
    ...entitlements,
  });
  return {
    cloud,
    answerOnServer,
    first,
    second,
    firstUser,
    secondUser,
    switchTo,
    holdNext,
    holdRequests,
    failRequests,
    paths,
    modules,
    services,
    storage,
    db,
    webExtAPIs,
    db,
    sql,
  };
}

type SharedReadApp = Awaited<ReturnType<typeof setupSharedReadApp>>;

/** A client with the database rights of the server. */
export function createServerClient() {
  const target = server ?? app;
  return createClient<CommonDatabase>(
    server?.origin ?? origin,
    server?.secretKey ?? localSecretKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        storageKey: crypto.randomUUID(),
      },
      global: {
        fetch: async (input, init) => target.fetch(new Request(input, init)),
      },
    },
  );
}

/** The Storage with the database rights of the server, for server doubles. */
export function createServerStorage() {
  return setupStorage({
    database: createDatabaseService(createServerClient()),
  });
}

/** Adds a saved page with one own note of the first user to the database. */
export async function seedOwnNote({
  sql,
  firstUser,
}: Pick<SharedReadApp, "sql" | "firstUser">) {
  const externalId: string = crypto.randomUUID();
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities(user_id,type,metadata,external_id) values ($1,'annotation',$2,null),($1,'web','{}',$3) returning id",
    [
      firstUser.id,
      JSON.stringify({ content: { type: "doc", content: [] } }),
      externalId,
    ],
  );
  const [note, page] = rows.map((row) => row.id);
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2),($1,$3)",
    [firstUser.id, note, page],
  );
  await sql.query(
    "insert into public.content_entities_relationships(source_id,target_id) values ($1,$2)",
    [note, page],
  );
  return { note, page, externalId };
}

/** A cached page that the server already has. */
export function buildSavedPage(id: string, externalId?: string) {
  const page = buildPageEntity(id, { external_id: externalId });
  return { ...page, unsaved: false } as ContentEntity;
}

/** Holds each call of one cloud function until the test answers it. */
export function holdCloudCalls<Input extends object>(
  cloud: SharedReadApp["cloud"],
  name: string,
) {
  const calls: {
    input: Input;
    reply: PromiseWithResolvers<unknown>;
    signal?: AbortSignal;
  }[] = [];
  cloud.setMockResponse(name, (input: Input, options?: RequestInit) => {
    const reply = Promise.withResolvers<unknown>();
    onTestFinished(() => reply.resolve({}));
    calls.push({ input, reply, signal: options?.signal ?? undefined });
    return reply.promise;
  });
  return {
    calls,
    async next(index = 0) {
      await vi.waitFor(
        () => {
          if (!calls[index]) throw new Error(`${name} was not called`);
        },
        { timeout: 10_000 },
      );
      return calls[index];
    },
  };
}

export async function setupSharedReadApp(
  options?: Parameters<typeof setupSharedBackground>[0] & {
    /** Starts the global Logic without a user and without a session. */
    signedOut?: boolean;
  } & Pick<
      NonNullable<Parameters<typeof setupGlobalUILogicTest>[0]>,
      "initialInputs" | "rpcTransport"
    >,
) {
  const bg = await setupSharedBackground(options);
  const ui = await setupGlobalUILogicTest({
    initialUser:
      options?.signedOut || options?.visitor ? undefined : bg.firstUser,
    initialInputs: options?.initialInputs,
    rpcTransport: options?.rpcTransport,
    modules: bg.modules,
  });
  return { ...ui, ...bg, uiServices: ui.services };
}

export async function setupSharedContentScriptApp(
  options: Omit<
    Parameters<typeof setupContentScriptLogicTest>[0],
    "modules" | "user"
  >,
) {
  const bg = await setupSharedBackground({
    entitlements: buildTestEntitlements(),
  });
  const cs = await setupContentScriptLogicTest({
    ...options,
    modules: bg.modules,
    user: bg.firstUser,
  });
  return { ...cs, ...bg, uiServices: cs.services };
}
