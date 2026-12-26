import { expect, it, onTestFinished } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";

const READ = "get_accessible_chat_thread_with_references";

/** A signed-in account with one chat that refers to one saved page. */
async function setup() {
  const app = await setupSharedReadApp();
  const userId = app.first.user.id;
  const { rows } = await app.sql.query<{ id: string }>(
    "insert into public.content_entities (user_id, type, external_id, metadata) values ($1, 'web', $2, '{}'), ($1, 'chatThread', null, $3) returning id",
    [
      userId,
      `https://example.com/${crypto.randomUUID()}`,
      JSON.stringify({ messages: [] }),
    ],
  );
  const [pageId, threadId] = rows.map(({ id }) => id);
  await app.sql.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2), ($1, $3)",
    [userId, pageId, threadId],
  );
  await app.sql.query(
    "insert into public.content_entities_relationships (source_id, target_id, relationship_type) values ($1, $2, 'reference')",
    [threadId, pageId],
  );
  const caller = new AbortController();
  const { aiChat } = (app.bgModules as RemoteClient<(typeof app)["bgModules"]>)(
    { signal: caller.signal },
  );
  return {
    ...app,
    aiChat,
    caller,
    pageId,
    threadId,
    reads: () => app.paths.filter((path) => path === READ).length,
  };
}

function holdAccountLookup({ services }: Awaited<ReturnType<typeof setup>>) {
  const started = Promise.withResolvers<void>();
  const lookup = Promise.withResolvers<void>();
  const { getCurrentUser } = services.auth;
  services.auth.getCurrentUser = async () => {
    started.resolve();
    await lookup.promise;
    return getCurrentUser();
  };
  return {
    started: started.promise,
    release: lookup.resolve,
    fail: lookup.reject,
  };
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 20));

it("returns the references without the chat", async () => {
  const { aiChat, pageId, threadId } = await setup();

  const references = await aiChat.getThreadReferences(threadId);

  expect(references?.map(({ id }) => id)).toEqual([pageId]);
});

it("starts no read for a caller that has already left", async () => {
  const { aiChat, caller, reads, threadId } = await setup();
  caller.abort();

  await expect(aiChat.getThreadReferences(threadId)).rejects.toBe(
    caller.signal.reason,
  );
  expect(reads()).toBe(0);
});

it("starts no chat read when the caller leaves during the account lookup", async () => {
  const app = await setup();
  const lookup = holdAccountLookup(app);
  const result = app.aiChat.getThreadReferences(app.threadId);
  await lookup.started;
  app.caller.abort();

  await expect(result).rejects.toBe(app.caller.signal.reason);
  lookup.release();
  await nextTask();
  expect(app.reads()).toBe(0);
});

it("stops the chat read with its caller", async () => {
  const { aiChat, caller, holdNext, threadId } = await setup();
  const gate = holdNext(READ);
  const result = aiChat.getThreadReferences(threadId);
  const request = await gate.reached;
  caller.abort();

  await expect(result).rejects.toBe(caller.signal.reason);
  expect(request.signal.aborted).toBe(true);
});

it("stops the read of a cited page with the caller of the chat", async () => {
  const { aiChat, caller, holdNext, pageId, sql, threadId } = await setup();
  await sql.query(
    "delete from public.content_entities_relationships where source_id = $1",
    [threadId],
  );
  await sql.query(
    "insert into public.chat_thread_messages (thread_id, id, user_id, resource_id, role, type, content, created_at) select id, 'cited', user_id, user_id::text, 'assistant', 'v2', $2, now() from public.content_entities where id = $1",
    [
      threadId,
      JSON.stringify({
        format: 2,
        parts: [{ type: "text", text: `{{content:${pageId}}}` }],
      }),
    ],
  );
  expect((await aiChat.getThread(threadId))?.map(({ id }) => id)).toEqual([
    threadId,
    pageId,
  ]);

  const gate = holdNext("get_content_entities");
  const result = aiChat.getThread(threadId);
  const request = await gate.reached;
  caller.abort();

  await expect(result).rejects.toBe(caller.signal.reason);
  expect(request.signal.aborted).toBe(true);
});

it("does not answer 'no references' when the module closes during the read", async () => {
  const { bgModules, holdNext, modules, threadId } = await setup();
  const gate = holdNext(READ);
  const result = expect(
    bgModules.aiChat.getThreadReferences(threadId),
  ).rejects.toMatchObject({ name: "AbortError" });
  const request = await gate.reached;
  await modules.aiChat.cleanup();

  await result;
  expect(request.signal.aborted).toBe(true);
});

it("still answers null when the database refuses the read", async () => {
  const { aiChat, reads } = await setup();

  const consoleCalls = installExpectedConsoleCallTracker([
    { messageIncludes: "invalid input syntax for type uuid" },
  ]);
  onTestFinished(consoleCalls.restore);

  expect(await aiChat.getThreadReferences("not-a-thread")).toBeNull();
  expect(reads()).toBe(1);
});

it("still answers null when the account lookup fails", async () => {
  const app = await setup();
  const lookup = holdAccountLookup(app);
  lookup.fail(new Error("User is not authenticated"));

  expect(await app.aiChat.getThreadReferences(app.threadId)).toBeNull();
  expect(app.reads()).toBe(0);
});
