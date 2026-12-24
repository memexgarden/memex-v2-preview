import { PromptTemplatesStorage } from "@app/common/features/prompt-templates/storage/prompt-templates-storage";
import { createPromptTemplateContentFromText } from "@app/common/features/core/utils/settings/prompt-template-content";
import { createClient } from "@supabase/supabase-js";
import { Cause, Effect, Exit } from "effect";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { expect, it, onTestFinished } from "vitest";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../tests/api";

it("keeps the legacy lookup results when PostgREST rejects a non-UUID account or thread ID", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const deps = { storage: user.client };
  const pages = new PageInteractionsStorage(deps);
  const users = new UsersStorage(deps);
  const chat = new AIChatStorage(deps);
  const invalidId = user.email;
  const response = await user.client
    .from("user_profiles")
    .select("id")
    .eq("id", invalidId);
  expect(response.error).toBeTruthy();
  await expect.soft(users.userExists(invalidId)).resolves.toBe(false);
  await expect
    .soft(pages.findLibraryEntryId(user.id, invalidId))
    .resolves.toBeUndefined();
  await expect
    .soft(pages.getContentEntities(invalidId, {}))
    .resolves.toEqual([]);
  await expect
    .soft(pages.getTagEntities([user.id], { user_id: invalidId }))
    .resolves.toEqual([]);
  await expect
    .soft(Effect.runPromise(chat.getThreadReferences(user.id, invalidId)))
    .resolves.toBeNull();
});

function gatedStorage(backend: TestBackend, user: TestUser) {
  const responseReady = Promise.withResolvers<AbortSignal | null | undefined>();
  const writeStarted = Promise.withResolvers<void>();
  const releaseResponse = Promise.withResolvers<void>();
  const releaseWrite = Promise.withResolvers<void>();
  const reads: string[] = [];
  const request = withMemexApiRequests(fetch, [backend.stack.baseUrl]);
  const client = createClient<CommonDatabase>(
    backend.stack.baseUrl,
    backend.stack.publishableKey,
    {
      accessToken: async () => user.accessToken,
      global: {
        fetch: async (input, init) => {
          if (String(input).endsWith("/persist_chat_thread_messages")) {
            writeStarted.resolve();
            await releaseWrite.promise;
            return request(input, init);
          }
          reads.push(String(input));
          // Hold a real response after the driver has lost the ability to cancel it.
          const response = await request(input, { ...init, signal: null });
          responseReady.resolve(init?.signal);
          await releaseResponse.promise;
          return response;
        },
      },
    },
  );
  onTestFinished(() => {
    releaseResponse.resolve();
    releaseWrite.resolve();
  });
  return {
    storage: client,
    reads,
    responseReady,
    writeStarted,
    releaseResponse,
    releaseWrite,
  };
}

it("interrupts a page status RPC without cancelling a submitted message write", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const { data: thread, error } = await user.client
    .from("content_entities")
    .insert({ type: "chatThread", user_id: user.id })
    .select("id")
    .single();
  if (error) throw error;
  const gate = gatedStorage(backend, user);
  const pages = new PageInteractionsStorage(gate);
  const chat = new AIChatStorage(gate);
  const controller = new AbortController();
  const url = "https://en.wikipedia.org/wiki/Sourdough";
  const read = pages.getPersonalPageStatus({
    userId: user.id,
    externalId: getContentIdForUrl(url),
    normalizedUrl: normalizeUrl(url),
  });
  expect(gate.reads).toHaveLength(0);
  const result = Effect.runPromiseExit(read, { signal: controller.signal });
  const driver = await gate.responseReady.promise;
  const messageId = crypto.randomUUID();
  const write = chat.persistThreadMessages({
    userId: user.id,
    threadId: thread.id,
    messages: [
      {
        id: messageId,
        role: "user",
        content: { format: 2, parts: [{ type: "text", text: url }] },
      },
    ],
  });
  await gate.writeStarted.promise;
  controller.abort();
  const exit = await result;
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expect(driver?.aborted).toBe(true);
  const stored = () =>
    backend.db.query(
      "select content from public.chat_thread_messages where thread_id = $1 and id = $2 and user_id = $3",
      [thread.id, messageId, user.id],
    );
  expect((await stored()).rows).toHaveLength(0);
  gate.releaseWrite.resolve();
  await write;
  gate.releaseResponse.resolve();
  expect((await stored()).rows[0]?.content.parts[0].text).toBe(url);
});

it("stops before fetching selectors when a late relationship lookup finishes", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const gate = gatedStorage(backend, user);
  const pages = new PageInteractionsStorage(gate);
  // Seeded selector links in server/database/seed/landing-demo-web-summary.sql.
  const contentEntityId = "2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49";
  const { error } = await backend.serviceClient
    .from("user_content_entities")
    .insert({ user_id: user.id, content_id: contentEntityId });
  if (error) throw error;
  const owner = new AbortController();
  const read = pages.getPreferredSummaryChunkContext({ contentEntityId });
  const pending = Effect.runPromiseExit(read, { signal: owner.signal });
  const driver = await gate.responseReady.promise;
  owner.abort();
  const exit = await pending;
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expect(driver?.aborted).toBe(true);
  gate.releaseResponse.resolve();
  const live = await Effect.runPromise(read);
  expect(gate.reads).toHaveLength(3);
  const { rows } = await backend.db.query(
    "select metadata from public.content_entities where id = $1",
    [live?.matchedSourceContentId],
  );
  expect(rows).toHaveLength(1);
  expect(live?.chunks[0]?.text).toBe(
    rows[0].metadata.text ?? rows[0].metadata.quote,
  );
});

it("keeps the original PostgREST failure details on a failed selector lookup", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const pages = new PageInteractionsStorage({ storage: user.client });
  const response = await user.client
    .from("content_entities_relationships")
    .select("source_id")
    .eq("target_id", user.email);
  expect(response.error).toBeTruthy();
  const result = await Effect.runPromiseExit(
    pages.getPreferredSummaryChunkContext({ contentEntityId: user.email }),
  );
  if (Exit.isSuccess(result)) throw new Error("Expected invalid UUID to fail");
  expect(Cause.squash(result.cause)).toEqual(response.error);
});

it("releases a viewer without stopping the shared user cache owner", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const gate = gatedStorage(backend, user);
  const users = new UsersStorage(gate);
  const owner = users.getUser(user.id);
  const driver = await gate.responseReady.promise;
  const controller = new AbortController();
  const waiting = Effect.runPromiseExit(
    Effect.promise(() => users.getUser(user.id)),
    { signal: controller.signal },
  );
  controller.abort();
  const exit = await waiting;
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expect(driver?.aborted).not.toBe(true);
  gate.releaseResponse.resolve();
  expect((await owner)?.id).toBe(user.id);
  expect((await users.getUser(user.id))?.id).toBe(user.id);
  expect(gate.reads).toHaveLength(1);
});

it("reads a saved prompt and its deletion from the signed-in account", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const storage = new PromptTemplatesStorage({ storage: user.client });
  // The first built-in prompt in client/src/features/prompt-templates/utils/default-prompts.ts.
  const promptText =
    "Summarize the key ideas of this page in a clear and concise bullet list.";
  const id = crypto.randomUUID();
  await storage.savePromptTemplate(user.id, [
    {
      id,
      title: "Summarize page",
      promptText,
      promptContent: createPromptTemplateContentFromText(promptText),
      orderPos: 0,
      icon: "📝",
      model: null,
    },
  ]);
  const stored = () =>
    backend.db.query(
      "select id, data, deleted_at from public.user_prompt_templates where id = $1 and user_id = $2",
      [id, user.id],
    );
  const { rows } = await stored();
  expect(rows[0]?.data.promptText).toBe(promptText);
  expect(rows[0]?.deleted_at).toBeNull();
  const visible = storage.getPromptTemplates(user.id);
  expect(await Effect.runPromise(visible)).toMatchObject([
    { id: rows[0].id, promptText },
  ]);
  await Effect.runPromise(storage.deletePromptTemplate(user.id, id));
  expect((await stored()).rows[0]?.deleted_at).toBeInstanceOf(Date);
  expect(await Effect.runPromise(visible)).toEqual([]);
  const changed = await Effect.runPromise(
    storage.getPromptTemplateRowsUpdatedAfter(user.id, 0),
  );
  expect(changed.find((row) => row.id === id)?.deleted_at).toBeTruthy();
});
