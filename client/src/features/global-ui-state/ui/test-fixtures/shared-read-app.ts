import { afterAll, beforeAll, onTestFinished, vi } from "vitest";
import { App } from "@supabase/lite";
import { createClient, type Session } from "@supabase/supabase-js";
import { Window } from "happy-dom";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../../testing/e2e/pglite/database";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import type { ComposerServiceInterface } from "@/features/chatgpt-composer/types";
import { AuthService } from "@/features/auth/services/auth-service";
import { setupCoreBackgroundModules } from "@/features/core/live/background-worker/core-modules";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { setupStorage } from "@/features/core/live/storage";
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
const secretKey = "sb_secret_" + crypto.randomUUID().replaceAll("-", "");
let connection: Awaited<ReturnType<typeof openTestDatabase>>;
let app: App;
beforeAll(async () => {
  connection = await openTestDatabase(await createDatabaseTemplate());
  app = new App({
    connection,
    auth: {
      enabled: true,
      jwt_secret: crypto.randomUUID() + crypto.randomUUID(),
      publishable_key: key,
      secret_key: secretKey,
      site_url: origin,
      email: { enable_confirmations: false },
    },
    options: { server: { disableFallback: true } },
  });
  await app.init();
}, 60000);
afterAll(async () => {
  await connection?.close();
});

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
}) {
  // Keep the Node test environment for PGlite's migration files.
  const page = new Window({ url: origin });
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
  const paths: string[] = [];
  const db = createClient<CommonDatabase>(origin, key, {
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
        const hold = held.get(path);
        held.delete(path);
        const response = await app.fetch(request);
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
  const signUp = async () => {
    const email = crypto.randomUUID() + "@example.com";
    const { data, error } = await db.auth.signUp({
      email,
      password: crypto.randomUUID(),
    });
    if (error || !data.session) throw error ?? new Error("Missing session");
    const id = data.session.user.id;
    await connection.driver.query(
      'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1,$2,$2,true)',
      [id, email],
    );
    await connection.driver.query(
      "insert into public.user_profiles (id, email, entitlements) values ($1, $2, coalesce($3::jsonb, '{}'::jsonb)) on conflict (id) do nothing",
      [
        id,
        email,
        options?.entitlements ? JSON.stringify(options.entitlements) : null,
      ],
    );
    await connection.driver.query(
      "insert into public.user_public_profiles (user_id, display_name) values ($1, $2) on conflict (user_id) do nothing",
      [id, email],
    );
    return data.session;
  };
  const second = await signUp();
  const first = await signUp();
  let session = first;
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
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: origin });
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
    getApiUrl: () => origin,
    getFunctionsUrl: () => origin,
  };
  const services = setupBackgroundTestServices(deps);
  // PGlite does not run a Realtime WebSocket server.
  services.contentProcessingRealtime = {
    subscribe: () => undefined,
    unsubscribe: () => undefined,
  };
  services.auth = new (class extends AuthService {
    override getCurrentUser = async () => ({
      uid: session.user.id,
      email: session.user.email ?? null,
      displayName: null,
      photoURL: null,
      created_at: session.user.created_at,
      isAnonymous: false,
    });
    override getCurrentUserWithAccessToken = async () => ({
      ...(await this.getCurrentUser()),
      accessToken: session.access_token,
    });
    override onAuthStateChanged: AuthService["onAuthStateChanged"] = (
      listener,
    ) => {
      authListeners.add(listener);
      return () => authListeners.delete(listener);
    };
    override getCurrentSession: AuthService["getCurrentSession"] = async (
      account,
    ) => {
      if (account && account.userId !== session.user.id) return null;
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
    first,
    second,
    firstUser,
    secondUser,
    switchTo,
    holdNext,
    paths,
    modules,
    services,
    storage,
    webExtAPIs,
    db,
    sql: connection.driver,
  };
}

type SharedReadApp = Awaited<ReturnType<typeof setupSharedReadApp>>;

/** The Storage with the database rights of the server, for server doubles. */
export function createServerStorage() {
  const db = createClient<CommonDatabase>(origin, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      storageKey: crypto.randomUUID(),
    },
    global: {
      fetch: async (input, init) => app.fetch(new Request(input, init)),
    },
  });
  return setupStorage({ database: createDatabaseService(db) });
}

/**
 * Stores a PDF with the Storage of the server, and gives the answer of its
 * save. The server finds the type and the fingerprint from the URL.
 */
export async function storeSavedPdf(userId: string, input: { url?: string }) {
  const { pageInteractions } = createServerStorage();
  const data: ContentEntity = {
    title: "Paper",
    created_at: 1,
    updated_at: 1,
    ...input,
    id: crypto.randomUUID(),
    type: "pdf",
    external_id: crypto.randomUUID().replaceAll("-", "").repeat(2),
  };
  const { contentEntityId, isNew } = await pageInteractions.saveContentEntity({
    data,
    userId,
  });
  await pageInteractions.saveUserLibraryEntry({ userId, contentEntityId });
  const entity = { ...data, id: contentEntityId };
  return { entity, entities: [entity], isNew };
}

/** The items in the library of a user, read without the Storage. */
export async function readStoredItems(
  { sql }: Pick<SharedReadApp, "sql">,
  userId: string,
) {
  const { rows } = await sql.query<{ id: string; type: string; url: string }>(
    "select e.id, e.type, e.metadata->>'url' as url from public.user_content_entities u join public.content_entities e on e.id = u.content_id where u.user_id = $1",
    [userId],
  );
  return rows;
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
  const calls: { input: Input; reply: PromiseWithResolvers<unknown> }[] = [];
  cloud.setMockResponse(name, (input: Input) => {
    const reply = Promise.withResolvers<unknown>();
    onTestFinished(() => reply.resolve({}));
    calls.push({ input, reply });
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
  },
) {
  const bg = await setupSharedBackground(options);
  const ui = await setupGlobalUILogicTest({
    initialUser: options?.signedOut ? undefined : bg.firstUser,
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
  return { ...cs, ...bg };
}
