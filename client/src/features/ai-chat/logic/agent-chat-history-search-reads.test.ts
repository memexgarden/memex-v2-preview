import { expect, it, onTestFinished, vi } from "vitest";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";

runOnTestServer();

const FIRST_REFS_READ = "list_chat_thread_first_references";
const REFERENCING_THREADS_READ = "content_entities";

interface SearchContentInput {
  query?: string;
  contentTypes?: string[];
  contentEntityIds?: string[];
  viewIds?: string[];
}

interface HeldSearchCall {
  input: SearchContentInput;
  signal?: AbortSignal;
  answered: Promise<void>;
  release: () => void;
}

async function seedAccountData(params: {
  sql: Awaited<ReturnType<typeof setupSharedReadApp>>["sql"];
  userId: string;
  pageTitle: string;
  threadTitle: string;
  referencedOutsideViewTitle: string;
  otherThreadTitle: string;
}) {
  const { rows } = await params.sql.query<{ id: string }>(
    "insert into public.content_entities (user_id, type, external_id, metadata) values ($1, 'web', $2, $3), ($1, 'chatThread', null, $4), ($1, 'chatThread', null, $5), ($1, 'chatThread', null, $6) returning id",
    [
      params.userId,
      `https://example.com/${crypto.randomUUID()}`,
      JSON.stringify({ title: params.pageTitle }),
      JSON.stringify({ title: params.threadTitle, messages: [] }),
      JSON.stringify({
        title: params.referencedOutsideViewTitle,
        messages: [],
      }),
      JSON.stringify({ title: params.otherThreadTitle, messages: [] }),
    ],
  );
  const [pageId, threadId, referencedOnlyThreadId, otherThreadId] = rows.map(
    ({ id }) => id,
  );
  const { rows: libraryRows } = await params.sql.query<{
    id: string;
    content_id: string;
  }>(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2), ($1, $3), ($1, $4), ($1, $5) returning id, content_id",
    [params.userId, pageId, threadId, referencedOnlyThreadId, otherThreadId],
  );
  const threadLibraryId = libraryRows.find(
    (row) => row.content_id === threadId,
  )?.id;
  if (!threadLibraryId) throw new Error("Missing library row for chat thread");
  await params.sql.query(
    "insert into public.content_entities_relationships (source_id, target_id, relationship_type) values ($1, $2, 'reference'), ($3, $2, 'reference')",
    [threadId, pageId, referencedOnlyThreadId],
  );
  const tagName = `release-${crypto.randomUUID().slice(0, 8)}`;
  const { rows: tagRows } = await params.sql.query<{ id: string }>(
    "insert into public.user_tags (user_id, name, normalized_name) values ($1, $2, $2) returning id",
    [params.userId, tagName],
  );
  const tagId = tagRows[0].id;
  await params.sql.query(
    "insert into public.user_content_entity_tags (user_library_id, tag_id, user_id, content_entity_id) values ($1, $2, $3, $4)",
    [threadLibraryId, tagId, params.userId, threadId],
  );
  const viewScope = JSON.stringify({
    version: 1,
    expression: { type: "tag", tagId },
  });
  const { rows: viewRows } = await params.sql.query<{ id: string }>(
    "select public.create_view_with_ai($1, $2, $3::jsonb) as id",
    [params.userId, `${params.threadTitle} View`, viewScope],
  );
  return {
    pageId,
    threadId,
    referencedOnlyThreadId,
    otherThreadId,
    viewId: viewRows[0].id,
    pageTitle: params.pageTitle,
    threadTitle: params.threadTitle,
    referencedOutsideViewTitle: params.referencedOutsideViewTitle,
  };
}

function interceptRealSearch(
  app: Awaited<ReturnType<typeof setupSharedReadApp>>,
) {
  app.answerOnServer("search-content");
  const realCall = app.cloud.callFunction.bind(app.cloud);
  const calls: HeldSearchCall[] = [];
  let holdResponses = false;
  app.cloud.callFunction = (async (
    name: never,
    input: never,
    options?: never,
  ) => {
    if (String(name) !== "search-content") {
      return realCall(name, input, options);
    }
    const signal = (options as { signal?: AbortSignal } | undefined)?.signal;
    const answered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    calls.push({
      input: input as SearchContentInput,
      signal,
      answered: answered.promise,
      release: release.resolve,
    });
    const response = await realCall(name, input, options);
    answered.resolve();
    if (holdResponses) {
      await release.promise;
    }
    return response;
  }) as typeof app.cloud.callFunction;

  return {
    calls,
    holdResponses: () => {
      holdResponses = true;
    },
    async next(index = 0) {
      await vi.waitFor(
        () => {
          if (!calls[index]) throw new Error("search-content was not called");
        },
        { timeout: 10_000 },
      );
      return calls[index];
    },
  };
}

async function setup() {
  const app = await setupSharedReadApp();
  const capturedErrors: unknown[] = [];
  app.services.errorHandling.captureError = (error, options) => {
    capturedErrors.push({ error, options });
  };
  const firstAccount = await seedAccountData({
    sql: app.sql,
    userId: app.first.user.id,
    pageTitle: "First Account Reference Page",
    threadTitle: "First Account Release Notes",
    referencedOutsideViewTitle: "First Account Outside View Thread",
    otherThreadTitle: "First Account Unrelated Thread",
  });
  const secondAccount = await seedAccountData({
    sql: app.sql,
    userId: app.second.user.id,
    pageTitle: "Second Account Reference Page",
    threadTitle: "Second Account Release Notes",
    referencedOutsideViewTitle: "Second Account Outside View Thread",
    otherThreadTitle: "Second Account Unrelated Thread",
  });
  const searchCalls = interceptRealSearch(app);
  const createCaller = () => {
    const controller = new AbortController();
    const { aiChat } = (
      app.bgModules as RemoteClient<(typeof app)["bgModules"]>
    )({ signal: controller.signal });
    return { aiChat, controller };
  };
  return {
    ...app,
    capturedErrors,
    firstAccount,
    secondAccount,
    searchCalls,
    createCaller,
    firstRefReads: () =>
      app.paths.filter((path) => path === FIRST_REFS_READ).length,
  };
}

it("returns matching threads with their first reference title from the database", async () => {
  const app = await setup();
  const { aiChat } = app.createCaller();

  const viewThreads = await aiChat.getThreads("", {
    viewIds: [app.firstAccount.viewId],
  });

  expect(app.searchCalls.calls).toHaveLength(1);
  expect(app.searchCalls.calls[0].input).toMatchObject({
    contentTypes: ["chatThread"],
    viewIds: [app.firstAccount.viewId],
  });
  expect(app.searchCalls.calls[0].input.contentEntityIds).toBeUndefined();
  expect(viewThreads).toEqual([
    expect.objectContaining({
      id: app.firstAccount.threadId,
      user_id: app.first.user.id,
      title: app.firstAccount.threadTitle,
      firstReferenceTitle: app.firstAccount.pageTitle,
    }),
  ]);

  const scopedThreads = await aiChat.getThreads("", {
    viewIds: [app.firstAccount.viewId],
    referenceContentEntityId: app.firstAccount.pageId,
  });

  expect(app.searchCalls.calls).toHaveLength(2);
  expect(app.searchCalls.calls[1].input).toMatchObject({
    contentTypes: ["chatThread"],
    viewIds: [app.firstAccount.viewId],
  });
  expect(app.searchCalls.calls[1].input.contentEntityIds).toHaveLength(2);
  expect(app.searchCalls.calls[1].input.contentEntityIds).toEqual(
    expect.arrayContaining([
      app.firstAccount.threadId,
      app.firstAccount.referencedOnlyThreadId,
    ]),
  );
  expect(scopedThreads).toHaveLength(2);
  expect(scopedThreads).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: app.firstAccount.threadId,
        user_id: app.first.user.id,
        title: app.firstAccount.threadTitle,
        firstReferenceTitle: app.firstAccount.pageTitle,
      }),
      expect.objectContaining({
        id: app.firstAccount.referencedOnlyThreadId,
        user_id: app.first.user.id,
        title: app.firstAccount.referencedOutsideViewTitle,
        firstReferenceTitle: app.firstAccount.pageTitle,
      }),
    ]),
  );
  expect(app.firstRefReads()).toBe(2);
  expect(app.capturedErrors).toEqual([]);
});

it("starts no search or reference-title lookup when the caller leaves during the referencing-thread query", async () => {
  const app = await setup();
  const { aiChat, controller } = app.createCaller();
  const gate = app.holdNext(REFERENCING_THREADS_READ);

  const pending = aiChat.getThreads("", {
    viewIds: [app.firstAccount.viewId],
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const request = await gate.reached;
  controller.abort();
  gate.release();

  await expect(pending).rejects.toBe(controller.signal.reason);
  expect(request.signal.aborted).toBe(true);
  expect(app.searchCalls.calls).toHaveLength(0);
  expect(app.firstRefReads()).toBe(0);
  expect(app.capturedErrors).toEqual([]);
});

it("starts no reference-title lookup when the caller leaves during chat search", async () => {
  const app = await setup();
  app.searchCalls.holdResponses();
  const { aiChat, controller } = app.createCaller();

  const pending = aiChat.getThreads("", {
    viewIds: [app.firstAccount.viewId],
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const searchCall = await app.searchCalls.next(0);
  await searchCall.answered;
  controller.abort();
  searchCall.release();

  await expect(pending).rejects.toBe(controller.signal.reason);
  expect(searchCall.signal?.aborted).toBe(true);
  expect(app.firstRefReads()).toBe(0);
  expect(app.capturedErrors).toEqual([]);
});

it("stops the reference-title read with its caller", async () => {
  const app = await setup();
  const { aiChat, controller } = app.createCaller();
  const gate = app.holdNext(FIRST_REFS_READ);

  const pending = aiChat.getThreads("", {
    viewIds: [app.firstAccount.viewId],
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const request = await gate.reached;
  controller.abort();
  gate.release();

  await expect(pending).rejects.toBe(controller.signal.reason);
  expect(request.signal.aborted).toBe(true);
  expect(app.capturedErrors).toEqual([]);
});

it("stops the reference-title read when the module closes", async () => {
  const app = await setup();
  const gate = app.holdNext(FIRST_REFS_READ);

  const pending = expect(
    app.bgModules.aiChat.getThreads("", {
      viewIds: [app.firstAccount.viewId],
      referenceContentEntityId: app.firstAccount.pageId,
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  const request = await gate.reached;
  await app.modules.aiChat.cleanup();
  gate.release();

  await pending;
  expect(request.signal.aborted).toBe(true);
  expect(app.capturedErrors).toEqual([]);
});

it("lets the second active account search and read reference titles when the first account read is cancelled before the chained lookup", async () => {
  const app = await setup();
  app.searchCalls.holdResponses();
  const firstCaller = app.createCaller();
  const secondCaller = app.createCaller();

  const firstPending = firstCaller.aiChat.getThreads("", {
    viewIds: [app.firstAccount.viewId],
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const firstSearch = await app.searchCalls.next(0);
  await firstSearch.answered;
  expect(firstSearch.input.contentEntityIds).toHaveLength(2);
  expect(firstSearch.input.contentEntityIds).toEqual(
    expect.arrayContaining([
      app.firstAccount.threadId,
      app.firstAccount.referencedOnlyThreadId,
    ]),
  );

  await app.switchTo(app.second);
  const secondPending = secondCaller.aiChat.getThreads("", {
    viewIds: [app.secondAccount.viewId],
    referenceContentEntityId: app.secondAccount.pageId,
  });
  const secondSearch = await app.searchCalls.next(1);
  await secondSearch.answered;
  expect(secondSearch.input.contentEntityIds).toHaveLength(2);
  expect(secondSearch.input.contentEntityIds).toEqual(
    expect.arrayContaining([
      app.secondAccount.threadId,
      app.secondAccount.referencedOnlyThreadId,
    ]),
  );

  firstCaller.controller.abort();
  firstSearch.release();
  secondSearch.release();

  await expect(firstPending).rejects.toBe(firstCaller.controller.signal.reason);
  expect(firstSearch.signal?.aborted).toBe(true);
  const secondThreads = await secondPending;
  expect(secondThreads).toHaveLength(2);
  expect(secondThreads).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: app.secondAccount.threadId,
        user_id: app.second.user.id,
        title: app.secondAccount.threadTitle,
        firstReferenceTitle: app.secondAccount.pageTitle,
      }),
      expect.objectContaining({
        id: app.secondAccount.referencedOnlyThreadId,
        user_id: app.second.user.id,
        title: app.secondAccount.referencedOutsideViewTitle,
        firstReferenceTitle: app.secondAccount.pageTitle,
      }),
    ]),
  );
  expect(app.firstRefReads()).toBe(1);
  expect(app.capturedErrors).toEqual([]);
});

it("lets the second active account reference-title read survive when the first account reference-title read is cancelled", async () => {
  const app = await setup();
  const firstCaller = app.createCaller();
  const secondCaller = app.createCaller();
  const firstRefGate = app.holdNext(FIRST_REFS_READ);

  const firstPending = firstCaller.aiChat.getThreads("", {
    viewIds: [app.firstAccount.viewId],
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const firstRefRequest = await firstRefGate.reached;

  await app.switchTo(app.second);
  const secondPending = secondCaller.aiChat.getThreads("", {
    viewIds: [app.secondAccount.viewId],
  });

  firstCaller.controller.abort();
  firstRefGate.release();

  await expect(firstPending).rejects.toBe(firstCaller.controller.signal.reason);
  expect(firstRefRequest.signal.aborted).toBe(true);
  expect(await secondPending).toEqual([
    expect.objectContaining({
      id: app.secondAccount.threadId,
      user_id: app.second.user.id,
      title: app.secondAccount.threadTitle,
      firstReferenceTitle: app.secondAccount.pageTitle,
    }),
  ]);
  expect(app.capturedErrors).toEqual([]);
});
