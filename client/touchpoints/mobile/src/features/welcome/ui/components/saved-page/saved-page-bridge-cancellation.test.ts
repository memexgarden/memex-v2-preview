// @vitest-environment node
import { getEventListeners } from "node:events";
import { App } from "@supabase/lite";
import { createClient } from "@supabase/supabase-js";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../../../../../testing/e2e/pglite/database";
import { testPublishableKey } from "../../../../../../../../../testing/e2e/pglite/project";
import {
  MOBILE_SAVED_PAGE_PATH,
  MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
  type MobileSavedPageActionName,
} from "@app/common/features/mobile-saved-page/types";
import { createSavedPageStorage } from "~/features/core/live/create-saved-page-storage";
import { setupMobileAppTest } from "~/features/core/tests/setup";
import { SavedPageBackgroundLogic } from "../../../logic/saved-page-background-logic";
import type { SavedPageContext } from "../../../logic/types";
import { webViewMessage } from "../../test-welcome-screen-setup";
import { SavedPageHostLogic } from "./saved-page-host-logic";
import {
  SavedPageRendererLogic,
  type SavedPageRendererInputs,
} from "./saved-page-renderer-logic";

const apiUrl = "http://127.0.0.1:54321";
const pageUrl = new URL(MOBILE_SAVED_PAGE_PATH, "http://127.0.0.1:3000").href;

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

interface HeldRequest {
  request: Request;
  release: () => Promise<void>;
}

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
  const context: SavedPageContext = {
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
  const insert = async (query: string, params: unknown[] = [userId]) =>
    (await sql.query<{ id: string }>(query, params)).rows[0].id;

  const seedSavedPage = async (
    status: "pending" | "completed" | "failed",
    fetchError: string | null = null,
  ) => {
    const contentId = await insert(
      "insert into public.content_entities (user_id,type,external_id) values ($1,'web',gen_random_uuid()::text) returning id",
    );
    await sql.query(
      "insert into public.user_content_entities (user_id,content_id) values ($1,$2)",
      [userId, contentId],
    );
    const tagId = await insert(
      "insert into public.user_tags (id,user_id,type,name) values (gen_random_uuid(),$1,'tag',gen_random_uuid()::text) returning id",
    );
    await sql.query(
      "insert into public.user_content_entity_tags (user_id,content_entity_id,tag_id) values ($1,$2,$3)",
      [userId, contentId, tagId],
    );
    const processingRequestId = await insert(
      "insert into public.content_processing_requests (source,user_id,original_payload,fetch_status,fetch_error,content_entity_id) values ('media-transcription',$1,'{}',$2,$3,$4) returning id",
      [userId, status, fetchError, status === "completed" ? contentId : null],
    );
    return { contentId, tagId, processingRequestId };
  };

  const requests: string[] = [];
  const holds: {
    match: (url: URL) => boolean;
    reached: PromiseWithResolvers<HeldRequest>;
  }[] = [];

  const holdNext = (match: (url: URL) => boolean) => {
    const reached = Promise.withResolvers<HeldRequest>();
    holds.push({ match, reached });
    return reached.promise;
  };

  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      url.pathname = url.pathname.replace(/^\/api\/v1\/rest\//, "/rest/v1/");
      const headers = new Headers(request.headers);
      headers.set("apikey", headers.get("x-memex-key")!);
      headers.delete("x-memex-key");
      requests.push(`${request.method} ${url.pathname}`);
      const holdIndex = holds.findIndex((entry) => entry.match(url));
      let settled: PromiseWithResolvers<void> | undefined;
      if (holdIndex >= 0) {
        const [hold] = holds.splice(holdIndex, 1);
        const gate = Promise.withResolvers<void>();
        settled = Promise.withResolvers<void>();
        hold.reached.resolve({
          request,
          release: () => {
            gate.resolve();
            return settled!.promise;
          },
        });
        await gate.promise;
      }
      try {
        return await app.fetch(
          new Request(url, {
            method: request.method,
            headers,
            body: request.body ? await request.arrayBuffer() : undefined,
          }),
        );
      } finally {
        settled?.resolve();
      }
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return { context, seedSavedPage, requests, holdNext };
}

async function setupRenderer() {
  const { background, services } = await setupMobileAppTest({});
  const database = await setupSavedPageDatabase();
  const host = new SavedPageHostLogic({});
  await host.initialize();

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
    processingRequestId: null,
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
    getContext: async () => database.context,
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

  const event = webViewMessage(pageUrl, "");
  renderer.handleLoadStart({
    ...event,
    nativeEvent: { ...event.nativeEvent, navigationType: "other" },
  });
  renderer.handleMessage(
    webViewMessage(pageUrl, { type: MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE }),
  );

  onTestFinished(async () => {
    await renderer.cleanup();
    await host.cleanup();
    vi.restoreAllMocks();
  });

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

  const replies = () =>
    scripts.filter((script) =>
      script.includes(MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE),
    );

  return { ...database, background, services, renderer, inputs, send, replies };
}

it("returns ordinary saved-page reads and surfaces failed processing errors", async () => {
  const t = await setupRenderer();
  const completed = await t.seedSavedPage("completed");
  const failed = await t.seedSavedPage("failed", "Page returned 404");

  await expect(
    t.background.savedPage.loadSavedPage(
      t.context,
      completed.processingRequestId,
    ),
  ).resolves.toEqual({
    contentId: completed.contentId,
    tagIds: [completed.tagId],
  });

  const tags = await t.background.savedPage.loadSavedPageTags(t.context);
  expect(tags.map((tag) => tag.id)).toContain(completed.tagId);

  await expect(
    t.background.savedPage.loadSavedPage(t.context, failed.processingRequestId),
  ).rejects.toThrow("Page returned 404");
});

it.each(["page", "tags"] as const)(
  "releases both abort listeners after successful and failed %s reads",
  async (read) => {
    const { services } = await setupMobileAppTest({});
    const t = await setupSavedPageDatabase();
    const page = await t.seedSavedPage("completed");
    class ObservableSavedPageLogic extends SavedPageBackgroundLogic {
      get ownerSignal() {
        return this.signal;
      }
    }
    const logic = new ObservableSavedPageLogic({
      welcomeCloud: services.welcomeCloud,
    });
    await logic.initialize();
    onTestFinished(() => logic.cleanup());
    const caller = new AbortController();
    const listeners = () =>
      [logic.ownerSignal, caller.signal].map((signal) =>
        getEventListeners(signal, "abort"),
      );
    const before = listeners();

    if (read === "page") {
      const result = await logic.loadSavedPage(
        t.context,
        page.processingRequestId,
        caller.signal,
      );
      expect(result.contentId).toBe(page.contentId);
    } else {
      const tags = await logic.loadSavedPageTags(t.context, caller.signal);
      expect(tags.map((tag) => tag.id)).toContain(page.tagId);
    }
    expect.soft(listeners()).toEqual(before);

    const invalid = { ...t.context, userId: "invalid-uuid" };
    const failed =
      read === "page"
        ? logic.loadSavedPage(invalid, page.processingRequestId, caller.signal)
        : logic.loadSavedPageTags(invalid, caller.signal);
    await expect(failed).rejects.toBeDefined();
    expect(listeners()).toEqual(before);
  },
);

it("does not issue storage requests when caller signals are already aborted", async () => {
  const t = await setupRenderer();
  const completed = await t.seedSavedPage("completed");
  const preAborted = AbortSignal.abort(new Error("already cancelled"));

  await expect(
    t.background.savedPage.loadSavedPage(
      t.context,
      completed.processingRequestId,
      preAborted,
    ),
  ).rejects.toBeDefined();
  await expect(
    t.background.savedPage.loadSavedPageTags(t.context, preAborted),
  ).rejects.toBeDefined();

  expect(t.requests).toEqual([]);
});

it("aborts the replaced in-flight storage read and keeps replacement ownership", async () => {
  const t = await setupRenderer();
  const first = await t.seedSavedPage("completed");
  const replacement = await t.seedSavedPage("completed");

  const firstRead = t.holdNext(
    (url) =>
      url.pathname === "/rest/v1/content_processing_requests" &&
      url.search.includes(first.processingRequestId),
  );
  t.renderer.receiveInputs({
    ...t.inputs,
    screenId: crypto.randomUUID(),
    processingRequestId: first.processingRequestId,
  });
  const firstRpcId = t.send("loadSavedPage", first.processingRequestId);
  const held = await firstRead;

  t.renderer.receiveInputs({
    ...t.inputs,
    screenId: crypto.randomUUID(),
    processingRequestId: replacement.processingRequestId,
  });
  const replacementRpcId = t.send(
    "loadSavedPage",
    replacement.processingRequestId,
  );

  try {
    expect(held.request.signal.aborted).toBe(true);
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    expect(t.replies()[0]).toContain(replacementRpcId);
    expect(t.replies()[0]).toContain(replacement.contentId);
    expect(t.replies()[0]).toContain(replacement.tagId);
  } finally {
    await held.release();
  }

  expect(t.replies()).toHaveLength(1);
  expect(t.replies().join("")).not.toContain(firstRpcId);
  expect(t.replies().join("")).not.toContain(first.contentId);
});

it("aborts an in-flight processing storage read when the native renderer tears down", async () => {
  const t = await setupRenderer();
  const page = await t.seedSavedPage("completed");

  const firstRead = t.holdNext(
    (url) =>
      url.pathname === "/rest/v1/content_processing_requests" &&
      url.search.includes(page.processingRequestId),
  );
  t.renderer.receiveInputs({
    ...t.inputs,
    screenId: crypto.randomUUID(),
    processingRequestId: page.processingRequestId,
  });
  t.send("loadSavedPage", page.processingRequestId);
  const held = await firstRead;

  await t.renderer.cleanup();

  try {
    expect(held.request.signal.aborted).toBe(true);
  } finally {
    await held.release();
  }
  expect(t.replies()).toEqual([]);
});

it("aborts an in-flight content entity storage read during loadSavedPage on teardown", async () => {
  const t = await setupRenderer();
  const page = await t.seedSavedPage("completed");

  const entityRead = t.holdNext(
    (url) => url.pathname === "/rest/v1/rpc/get_content_entities",
  );
  t.renderer.receiveInputs({
    ...t.inputs,
    screenId: crypto.randomUUID(),
    processingRequestId: page.processingRequestId,
  });
  t.send("loadSavedPage", page.processingRequestId);
  const held = await entityRead;

  await t.renderer.cleanup();

  try {
    expect(held.request.signal.aborted).toBe(true);
  } finally {
    await held.release();
  }
  expect(t.replies()).toEqual([]);
});

it("aborts an in-flight tag storage read when the native renderer tears down", async () => {
  const t = await setupRenderer();
  await t.seedSavedPage("completed");

  const tagRead = t.holdNext((url) => url.pathname === "/rest/v1/user_tags");
  t.send("loadSavedPageTags");
  const held = await tagRead;

  await t.renderer.cleanup();

  try {
    expect(held.request.signal.aborted).toBe(true);
  } finally {
    await held.release();
  }
  expect(t.replies()).toEqual([]);
});

it("aborts an in-flight storage read when SavedPageBackgroundLogic tears down", async () => {
  const t = await setupRenderer();
  const page = await t.seedSavedPage("completed");
  const savedPageLogic = new SavedPageBackgroundLogic({
    welcomeCloud: t.services.welcomeCloud,
  });
  await savedPageLogic.initialize();
  onTestFinished(() => savedPageLogic.cleanup());

  const firstRead = t.holdNext(
    (url) =>
      url.pathname === "/rest/v1/content_processing_requests" &&
      url.search.includes(page.processingRequestId),
  );
  const caller = new AbortController();
  const pending = savedPageLogic.remoteInterface.loadSavedPage(
    t.context,
    page.processingRequestId,
    caller.signal,
  );
  const held = await firstRead;

  await savedPageLogic.cleanup();

  try {
    expect(held.request.signal.aborted).toBe(true);
    await expect(pending).rejects.toBeDefined();
  } finally {
    await held.release();
  }
});

it("keeps shared storage consumers without a signal alive while a saved-page read cancels", async () => {
  const t = await setupRenderer();
  const page = await t.seedSavedPage("completed");
  const storage = createSavedPageStorage(t.context);

  const cancelledRead = t.holdNext(
    (url) => url.pathname === "/rest/v1/user_tags",
  );
  const caller = new AbortController();
  const cancelledTags = t.background.savedPage.loadSavedPageTags(
    t.context,
    caller.signal,
  );
  const held = await cancelledRead;

  const sharedEntities = storage.pageInteractions.getContentEntitiesByIds(
    [page.contentId],
    { user_id: t.context.userId },
  );
  const sharedTags = storage.pageInteractions.getAllTagsSortedByLastUsed(
    { recentlyUsedTagIds: [] },
    { user_id: t.context.userId },
  );

  caller.abort();

  try {
    expect(held.request.signal.aborted).toBe(true);
    await expect(cancelledTags).rejects.toBeDefined();
    const [entities, tags] = await Promise.all([sharedEntities, sharedTags]);
    expect(entities.map((entity) => entity.id)).toEqual([page.contentId]);
    expect(tags.map((tag) => tag.id)).toContain(page.tagId);
  } finally {
    await held.release();
  }
});
