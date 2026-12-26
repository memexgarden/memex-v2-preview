import { expect, it } from "vitest";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";

const FIRST_REFS_READ = "list_chat_thread_first_references";
const REFERENCING_THREADS_READ = "content_entities";

interface SearchContentInput {
  query?: string;
  contentTypes?: string[];
  contentEntityIds?: string[];
  viewIds?: string[];
}

async function seedAccountThread(params: {
  sql: Awaited<ReturnType<typeof setupSharedReadApp>>["sql"];
  userId: string;
  pageTitle: string;
  threadTitle: string;
}) {
  const { rows } = await params.sql.query<{ id: string }>(
    "insert into public.content_entities (user_id, type, external_id, metadata) values ($1, 'web', $2, $3), ($1, 'chatThread', null, $4) returning id",
    [
      params.userId,
      `https://example.com/${crypto.randomUUID()}`,
      JSON.stringify({ title: params.pageTitle }),
      JSON.stringify({ title: params.threadTitle, messages: [] }),
    ],
  );
  const [pageId, threadId] = rows.map(({ id }) => id);
  await params.sql.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2), ($1, $3)",
    [params.userId, pageId, threadId],
  );
  await params.sql.query(
    "insert into public.content_entities_relationships (source_id, target_id, relationship_type) values ($1, $2, 'reference')",
    [threadId, pageId],
  );
  const { rows: payloadRows } = await params.sql.query<{ payload: unknown }>(
    "select payload from public.get_content_entities($1, array[$2]::uuid[], array['chatThread']::text[], false)",
    [params.userId, threadId],
  );
  return {
    pageId,
    threadId,
    pageTitle: params.pageTitle,
    threadTitle: params.threadTitle,
    searchPayload: payloadRows[0]?.payload,
  };
}

/** Two signed-in accounts, each with one chat thread referencing one titled page. */
async function setup() {
  const app = await setupSharedReadApp();
  const capturedErrors: unknown[] = [];
  app.services.errorHandling.captureError = (error, options) => {
    capturedErrors.push({ error, options });
  };
  const firstAccount = await seedAccountThread({
    sql: app.sql,
    userId: app.first.user.id,
    pageTitle: "First Account Reference Page",
    threadTitle: "First Account Release Notes",
  });
  const secondAccount = await seedAccountThread({
    sql: app.sql,
    userId: app.second.user.id,
    pageTitle: "Second Account Reference Page",
    threadTitle: "Second Account Release Notes",
  });
  const searchCalls = holdCloudCalls<SearchContentInput>(
    app.cloud,
    "search-content",
  );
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

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 20));

it("returns matching threads with their first reference title from the database", async () => {
  const app = await setup();
  const { aiChat } = app.createCaller();

  const pending = aiChat.getThreads("release", {
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const searchCall = await app.searchCalls.next(0);
  expect(searchCall.input).toMatchObject({
    query: "release",
    contentTypes: ["chatThread"],
    contentEntityIds: [app.firstAccount.threadId],
  });
  searchCall.reply.resolve({ results: [app.firstAccount.searchPayload] });

  const threads = await pending;
  expect(threads).toEqual([
    expect.objectContaining({
      id: app.firstAccount.threadId,
      user_id: app.first.user.id,
      title: app.firstAccount.threadTitle,
      firstReferenceTitle: app.firstAccount.pageTitle,
    }),
  ]);
  expect(app.firstRefReads()).toBe(1);
  expect(app.capturedErrors).toEqual([]);
});

it("starts no search or reference-title lookup when the caller leaves during the referencing-thread query", async () => {
  const app = await setup();
  const { aiChat, controller } = app.createCaller();
  const gate = app.holdNext(REFERENCING_THREADS_READ);

  const pending = aiChat.getThreads("release", {
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const request = await gate.reached;
  controller.abort();
  gate.release();

  await expect(pending).rejects.toBe(controller.signal.reason);
  await nextTask();
  expect(request.signal.aborted).toBe(true);
  expect(app.searchCalls.calls).toHaveLength(0);
  expect(app.firstRefReads()).toBe(0);
  expect(app.capturedErrors).toEqual([]);
});

it("starts no reference-title lookup when the caller leaves during chat search", async () => {
  const app = await setup();
  const { aiChat, controller } = app.createCaller();

  const pending = aiChat.getThreads("release", {
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const searchCall = await app.searchCalls.next(0);
  controller.abort();
  searchCall.reply.resolve({ results: [app.firstAccount.searchPayload] });

  await expect(pending).rejects.toBe(controller.signal.reason);
  await nextTask();
  expect(searchCall.signal?.aborted).toBe(true);
  expect(app.firstRefReads()).toBe(0);
  expect(app.capturedErrors).toEqual([]);
});

it("stops the reference-title read with its caller", async () => {
  const app = await setup();
  const { aiChat, controller } = app.createCaller();
  const gate = app.holdNext(FIRST_REFS_READ);

  const pending = aiChat.getThreads("release", {});
  const searchCall = await app.searchCalls.next(0);
  searchCall.reply.resolve({ results: [app.firstAccount.searchPayload] });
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
    app.bgModules.aiChat.getThreads("release", {}),
  ).rejects.toMatchObject({ name: "AbortError" });
  const searchCall = await app.searchCalls.next(0);
  searchCall.reply.resolve({ results: [app.firstAccount.searchPayload] });
  const request = await gate.reached;
  await app.modules.aiChat.cleanup();
  gate.release();

  await pending;
  expect(request.signal.aborted).toBe(true);
  expect(app.capturedErrors).toEqual([]);
});

it("lets the second active account search and read reference titles when the first account read is cancelled before the chained lookup", async () => {
  const app = await setup();
  const firstCaller = app.createCaller();
  const secondCaller = app.createCaller();

  const firstPending = firstCaller.aiChat.getThreads("release", {
    referenceContentEntityId: app.firstAccount.pageId,
  });
  const firstSearch = await app.searchCalls.next(0);
  expect(firstSearch.input.contentEntityIds).toEqual([
    app.firstAccount.threadId,
  ]);

  await app.switchTo(app.second);
  const secondPending = secondCaller.aiChat.getThreads("release", {
    referenceContentEntityId: app.secondAccount.pageId,
  });
  const secondSearch = await app.searchCalls.next(1);
  expect(secondSearch.input.contentEntityIds).toEqual([
    app.secondAccount.threadId,
  ]);

  firstCaller.controller.abort();
  firstSearch.reply.resolve({ results: [app.firstAccount.searchPayload] });
  secondSearch.reply.resolve({ results: [app.secondAccount.searchPayload] });

  await expect(firstPending).rejects.toBe(firstCaller.controller.signal.reason);
  expect(firstSearch.signal?.aborted).toBe(true);
  expect(await secondPending).toEqual([
    expect.objectContaining({
      id: app.secondAccount.threadId,
      user_id: app.second.user.id,
      title: app.secondAccount.threadTitle,
      firstReferenceTitle: app.secondAccount.pageTitle,
    }),
  ]);
  await nextTask();
  expect(app.firstRefReads()).toBe(1);
  expect(app.capturedErrors).toEqual([]);
});

it("lets the second active account reference-title read survive when the first account reference-title read is cancelled", async () => {
  const app = await setup();
  const firstCaller = app.createCaller();
  const secondCaller = app.createCaller();
  const firstRefGate = app.holdNext(FIRST_REFS_READ);

  const firstPending = firstCaller.aiChat.getThreads("release", {});
  const firstSearch = await app.searchCalls.next(0);
  firstSearch.reply.resolve({ results: [app.firstAccount.searchPayload] });
  const firstRefRequest = await firstRefGate.reached;

  await app.switchTo(app.second);
  const secondPending = secondCaller.aiChat.getThreads("release", {});
  const secondSearch = await app.searchCalls.next(1);
  secondSearch.reply.resolve({ results: [app.secondAccount.searchPayload] });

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
