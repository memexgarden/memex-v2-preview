// @vitest-environment node
import { App } from "@supabase/lite";
import { createClient } from "@supabase/supabase-js";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../../../../../testing/e2e/pglite/database";
import { testPublishableKey } from "../../../../../../../../../testing/e2e/pglite/project";
import {
  MOBILE_SAVED_PAGE_PATH,
  MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
  type MobileSavedPageActionName,
} from "@app/common/features/mobile-saved-page/types";
import { setupMobileAppTest } from "~/features/core/tests/setup";
import type { SavedPageContext } from "../../../logic/types";
import { webViewMessage } from "../../test-welcome-screen-setup";
import { SavedPageHostLogic } from "./saved-page-host-logic";
import {
  SavedPageRendererLogic,
  type SavedPageRendererInputs,
} from "./saved-page-renderer-logic";

const apiUrl = "http://127.0.0.1:54321";
let connection: Awaited<ReturnType<typeof openTestDatabase>>;
let app: App;

beforeAll(async () => {
  connection = await openTestDatabase(await createDatabaseTemplate());
  app = new App({
    connection,
    auth: {
      enabled: true,
      jwt_secret: crypto.randomUUID() + crypto.randomUUID(),
      publishable_key: testPublishableKey,
      secret_key: "sb_secret_" + crypto.randomUUID().replaceAll("-", ""),
      site_url: apiUrl,
      email: { enable_confirmations: false },
    },
    options: { server: { disableFallback: true } },
  });
  await app.init();
}, 60000);

afterAll(async () => connection?.close());

async function setupSavedPageDatabase() {
  const db = createClient(apiUrl, testPublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      storageKey: crypto.randomUUID(),
    },
    global: { fetch: (input, init) => app.fetch(new Request(input, init)) },
  });
  const email = crypto.randomUUID() + "@example.com";
  const { data, error } = await db.auth.signUp({
    email,
    password: crypto.randomUUID(),
  });
  if (error || !data.session) throw error ?? new Error("Missing session");
  const { session } = data;
  const userId = session.user.id;
  const original: SavedPageContext = {
    apiUrl,
    functionsUrl: apiUrl + "/api/v1/functions",
    publishableKey: testPublishableKey,
    userId,
    authSession: {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresAt: session.expires_at ?? null,
      tokenType: session.token_type,
      providerToken: null,
      providerRefreshToken: null,
    },
  };
  const sql = connection.driver;
  await sql.query(
    'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1,$2,$2,true)',
    [userId, email],
  );
  await sql.query(
    "insert into public.user_profiles (id,email) values ($1,$2)",
    [userId, email],
  );
  const insert = async (query: string) =>
    (await sql.query<{ id: string }>(query, [userId])).rows[0].id;
  const contentId = await insert(
    "insert into public.content_entities (user_id,type,external_id) values ($1,'web',gen_random_uuid()::text) returning id",
  );
  await sql.query(
    "insert into public.user_content_entities (user_id,content_id) values ($1,$2)",
    [userId, contentId],
  );
  const addTag = () =>
    insert(
      "insert into public.user_tags (id,user_id,type,name) values (gen_random_uuid(),$1,'tag',gen_random_uuid()::text) returning id",
    );
  const tagId = await addTag();
  await sql.query(
    "insert into public.user_content_entity_tags (user_id,content_entity_id,tag_id) values ($1,$2,$3)",
    [userId, contentId, tagId],
  );
  const tagIds = async () =>
    (
      await sql.query<{ tag_id: string }>(
        "select tag_id from public.user_content_entity_tags where user_id=$1 and content_entity_id=$2",
        [userId, contentId],
      )
    ).rows.map((row) => row.tag_id);
  const processingRequestId = await insert(
    "insert into public.content_processing_requests (source,user_id,original_payload,fetch_status) values ('media-transcription',$1,'{}','pending') returning id",
  );
  const complete = () =>
    sql.query(
      "update public.content_processing_requests set fetch_status='completed', content_entity_id=$2 where id=$1",
      [processingRequestId, contentId],
    );

  // Lite serves PostgREST directly, without the Memex gateway.
  const reads: string[] = [];
  const firstRead = Promise.withResolvers<Response>();
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      url.pathname = url.pathname.replace(/^\/api\/v1\/rest\//, "/rest/v1/");
      const headers = new Headers(request.headers);
      headers.set("apikey", headers.get("x-memex-key")!);
      headers.delete("x-memex-key");
      if (request.method === "GET") reads.push(url.pathname);
      const response = await app.fetch(
        new Request(url, {
          method: request.method,
          headers,
          body: request.body ? await request.arrayBuffer() : undefined,
        }),
      );

      if (request.method === "GET") firstRead.resolve(response);
      return response;
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return {
    original,
    contentId,
    tagId,
    addTag,
    tagIds,
    processingRequestId,
    complete,
    reads,
    firstRead: firstRead.promise,
  };
}

const pageUrl = new URL(MOBILE_SAVED_PAGE_PATH, "http://127.0.0.1:3000").href;

async function setupTest() {
  const { background, services } = await setupMobileAppTest({});
  const host = new SavedPageHostLogic({});
  await host.initialize();
  const context = Promise.withResolvers<SavedPageContext>();
  const database = await setupSavedPageDatabase();
  const scripts: string[] = [];
  const inputs = {
    webViewRef: {
      current: {
        injectJavaScript: (script: string) => {
          scripts.push(script);
        },
      } as NonNullable<SavedPageRendererInputs["webViewRef"]["current"]>,
    },
    pageUrl,
    screenId: crypto.randomUUID(),
    themeVariant: "light",
    processingRequestId: database.processingRequestId,
    saveError: null,
    saveQueue: { items: [], error: null },
    readerReady: false,
    readerError: null,
    canAnnotate: true,
  } satisfies SavedPageRendererInputs;
  host.remoteInterface.present("share", {
    visible: true,
    screenId: inputs.screenId,
    saveQueue: inputs.saveQueue,
    readerReady: false,
    canAnnotate: true,
    getContext: () => context.promise,
    onBack() {},
    onPresented() {},
    onAnnotate() {},
    onRetrySave() {},
    onRetryQueuedSave: async () => {},
    onResumeQueue() {},
  });
  const renderer = new SavedPageRendererLogic({
    initialInputs: inputs,
    savedPage: background.savedPage,
    host: host.remoteInterface,
    errorHandling: services.errorHandling,
  });
  await renderer.initialize();
  onTestFinished(async () => {
    await renderer.cleanup();
    await host.cleanup();
    vi.restoreAllMocks();
  });
  const reload = () => {
    const event = webViewMessage(pageUrl, "");
    renderer.handleLoadStart({
      ...event,
      nativeEvent: { ...event.nativeEvent, navigationType: "other" },
    });
    renderer.handleMessage(
      webViewMessage(pageUrl, { type: MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE }),
    );
  };
  reload();
  const send = (methodName: MobileSavedPageActionName, ...args: unknown[]) => {
    const id = crypto.randomUUID();
    renderer.handleMessage(
      webViewMessage(pageUrl, {
        type: MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
        request: {
          type: "RPC_REQUEST",
          id,
          moduleName: "savedPage",
          methodName,
          args,
        },
      }),
    );
    return id;
  };
  const cancel = (id: string) =>
    renderer.handleMessage(
      webViewMessage(pageUrl, {
        type: MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE,
        id,
      }),
    );
  const replies = () =>
    scripts.filter((script) =>
      script.includes(MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE),
    );
  return {
    renderer,
    context,
    ...database,
    background,
    inputs,
    services,
    send,
    cancel,
    reload,
    replies,
  };
}

it.each(["reload", "replace", "cleanup"])(
  "does not start stale reads after context resolves on %s",
  async (change) => {
    const t = await setupTest();
    const page = vi.spyOn(t.background.savedPage, "loadSavedPage");
    const tags = vi.spyOn(t.background.savedPage, "loadSavedPageTags");
    t.send("loadSavedPage", t.inputs.processingRequestId);
    t.send("loadSavedPageTags");
    if (change === "reload") t.reload();
    if (change === "replace")
      t.renderer.receiveInputs({ ...t.inputs, screenId: crypto.randomUUID() });
    if (change === "cleanup") await t.renderer.cleanup();
    t.context.resolve(t.original);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page).not.toHaveBeenCalled();
    expect(tags).not.toHaveBeenCalled();
    expect(t.reads).toEqual([]);
    expect(t.replies()).toEqual([]);
  },
);

it("stops the processing poll when another share takes the same WebView", async () => {
  const t = await setupTest();
  t.context.resolve(t.original);
  t.send("loadSavedPage", t.inputs.processingRequestId);
  expect((await t.firstRead).ok).toBe(true);
  t.renderer.receiveInputs({ ...t.inputs, screenId: crypto.randomUUID() });
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(t.reads).toEqual(["/rest/v1/content_processing_requests"]);
  expect(t.replies()).toEqual([]);
});

it("cancels a replaced processing request without losing the concurrent tag reply", async () => {
  const t = await setupTest();
  t.send("loadSavedPage", t.inputs.processingRequestId);
  const tags = t.send("loadSavedPageTags");
  t.renderer.receiveInputs({
    ...t.inputs,
    processingRequestId: crypto.randomUUID(),
  });
  t.context.resolve(t.original);
  await vi.waitFor(() => expect(t.replies().join("")).toContain(tags));
  expect(t.reads).toEqual(["/rest/v1/user_tags"]);
  expect(t.replies()[0]).toContain(t.tagId);
  expect(t.replies()).toHaveLength(1);
});

it("keeps both reads live across a theme change", async () => {
  const t = await setupTest();
  await t.complete();
  const page = t.send("loadSavedPage", t.inputs.processingRequestId);
  const tags = t.send("loadSavedPageTags");
  t.renderer.receiveInputs({ ...t.inputs, themeVariant: "dark" });
  t.context.resolve(t.original);
  await vi.waitFor(() => expect(t.replies()).toHaveLength(2));
  expect(t.replies().find((script) => script.includes(page))).toContain(
    t.contentId,
  );
  expect(t.replies().find((script) => script.includes(tags))).toContain(
    t.tagId,
  );
});

it.each(["replace", "cleanup"])(
  "finishes accepted writes and reports stale failures on %s",
  async (change) => {
    const t = await setupTest();
    const capture = vi.spyOn(t.services.errorHandling, "captureError");
    const failure = new Error("save failed");
    const note = vi
      .spyOn(t.services.welcomeCloud, "savePageAnnotation")
      .mockRejectedValue(failure);
    const { tagId, contentId } = t;
    const addedTagId = await t.addTag();
    expect(await t.tagIds()).toEqual([tagId]);
    t.send("savePageNote", {
      contentId,
      annotationId: crypto.randomUUID(),
      note: "note",
      annotation: null,
    });
    const write = t.send("savePageTags", {
      contentId,
      addedTagIds: [addedTagId],
      removedTagIds: [tagId],
    });
    t.cancel(write);
    if (change === "cleanup") await t.renderer.cleanup();
    else
      t.renderer.receiveInputs({ ...t.inputs, screenId: crypto.randomUUID() });
    t.context.resolve(t.original);
    await vi.waitFor(() => expect(note).toHaveBeenCalled());
    await vi.waitFor(async () =>
      expect(await t.tagIds()).toEqual([addedTagId]),
    );
    expect(note.mock.calls[0][0]).toBe(t.original);
    expect(capture).toHaveBeenCalledWith(failure, expect.anything());
    expect(t.replies()).toEqual([]);
  },
);

it("answers a current context failure on the requesting page", async () => {
  const t = await setupTest();
  const id = t.send("loadSavedPageTags");
  const error = new Error("Session ended");
  t.context.reject(error);
  await vi.waitFor(() => expect(t.replies()[0]).toContain(id));
  expect(t.replies()[0]).toContain(error.message);
});

it("reports a rejected tag relationship after teardown", async () => {
  const t = await setupTest();
  const capture = vi.spyOn(t.services.errorHandling, "captureError");
  t.send("savePageTags", {
    contentId: t.contentId,
    addedTagIds: [crypto.randomUUID()],
    removedTagIds: [],
  });
  await t.renderer.cleanup();
  t.context.resolve(t.original);
  await vi.waitFor(() =>
    expect(capture).toHaveBeenCalledWith(expect.anything(), {
      context: "mobile-saved-page:savePageTags",
      errorClass: "yellow",
    }),
  );
  expect(await t.tagIds()).toEqual([t.tagId]);
  expect(t.replies()).toEqual([]);
});

it("stops only the cancelled poll and answers its replacement", async () => {
  const t = await setupTest();
  t.context.resolve(t.original);
  const id = t.send("loadSavedPage", t.inputs.processingRequestId);
  expect((await t.firstRead).ok).toBe(true);
  t.cancel(id);
  await t.complete();
  const next = t.send("loadSavedPage", t.inputs.processingRequestId);
  t.cancel(id);
  await vi.waitFor(() => expect(t.replies().join("")).toContain(next));
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(t.replies()).toHaveLength(1);
  expect(
    t.reads.filter((path) => path.endsWith("/content_processing_requests")),
  ).toHaveLength(2);
});

it("cancels one pending tag read without interrupting a concurrent read", async () => {
  const t = await setupTest();
  const id = t.send("loadSavedPageTags");
  const next = t.send("loadSavedPageTags");
  t.cancel(id);
  t.context.resolve(t.original);
  await vi.waitFor(() => expect(t.replies().join("")).toContain(next));
  expect(t.reads).toEqual(["/rest/v1/user_tags"]);
  expect(t.replies()).toHaveLength(1);
});
