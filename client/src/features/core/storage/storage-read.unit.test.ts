import { createClient } from "@supabase/supabase-js";
import { Cause, Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import {
  readDatabase,
  readStorage,
  storageReadEffect,
} from "@app/common/features/core/storage/storage-read";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID as userId } from "@app/common/features/demo-mode/types";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";

// The page in server/database/seed/landing-demo-web-summary.sql.
const pageId = "2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49";

function database(fetch: typeof globalThis.fetch) {
  return createClient<CommonDatabase>(
    "http://127.0.0.1:54321",
    "local-anon-key",
    {
      accessToken: async () => null,
      global: { fetch },
    },
  );
}

describe("Storage read ownership", () => {
  it("does not start a cancelled lookup or accept an empty early return", async () => {
    const controller = new AbortController();
    controller.abort();
    let started = false;
    const storage = database(async () => {
      started = true;
      return Response.error();
    });
    const chat = new AIChatStorage({ storage });
    await expect(
      chat.getContentEntitiesByAnyIds(userId, [], {
        signal: controller.signal,
      }),
    ).rejects.toBe(controller.signal.reason);
    await expect(
      chat.getThreadReferences(userId, pageId, { signal: controller.signal }),
    ).rejects.toBe(controller.signal.reason);
    expect(started).toBe(false);
  });

  it("interrupts the RPC at fetch and ignores a late body", async () => {
    const started = Promise.withResolvers<AbortSignal | null | undefined>();
    const body = Promise.withResolvers<Response>();
    const storage = database((_input, init) => {
      started.resolve(init?.signal);
      return body.promise;
    });
    const chat = new AIChatStorage({ storage });
    const controller = new AbortController();
    const work = storageReadEffect((read) =>
      chat.getThreadReferences(userId, pageId, read),
    );
    const result = Effect.runPromiseExit(work, { signal: controller.signal });
    const driverSignal = await started.promise;
    controller.abort();
    const exit = await result;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(driverSignal?.aborted).toBe(true);
    body.resolve(Response.json([]));
  });

  it("stops a two-key lookup before the second query even if fetch ignores abort", async () => {
    const started = Promise.withResolvers<AbortSignal | null | undefined>();
    const body = Promise.withResolvers<Response>();
    let queries = 0;
    const storage = database((_input, init) => {
      queries++;
      started.resolve(init?.signal);
      return body.promise;
    });
    const pages = new PageInteractionsStorage({ storage });
    const controller = new AbortController();
    const lookup = pages.findLibraryEntryId(pageId, userId, {
      signal: controller.signal,
    });
    const driverSignal = await started.promise;
    controller.abort();
    await expect(lookup).rejects.toBe(controller.signal.reason);
    expect(driverSignal?.aborted).toBe(true);
    body.resolve(Response.json([]));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(queries).toBe(1);
  });

  it("checks the owner after the driver resolves", async () => {
    const controller = new AbortController();
    const pending = Promise.withResolvers<void>();
    const read = readStorage(
      { signal: controller.signal },
      () => pending.promise,
    );
    pending.resolve();
    queueMicrotask(() => controller.abort());
    await Promise.resolve();
    await expect(read).rejects.toBe(controller.signal.reason);
  });

  it("preserves the structured error the database driver returned", async () => {
    const storage = database(async () => Response.error());
    const response = await storage.from("user_profiles").select("id");
    expect(response.error).toBeTruthy();
    await expect(
      readDatabase(undefined, () => Promise.resolve(response)),
    ).rejects.toBe(response.error);
  });

  it("releases a cancelled cache waiter without cancelling the owner", async () => {
    const started = Promise.withResolvers<AbortSignal | null | undefined>();
    const body = Promise.withResolvers<Response>();
    let queries = 0;
    const storage = database((_input, init) => {
      queries++;
      started.resolve(init?.signal);
      return body.promise;
    });
    const users = new UsersStorage({ storage });
    const controller = new AbortController();
    const owner = users.getUser(userId);
    const driverSignal = await started.promise;
    const waiter = users.getUser(userId, { signal: controller.signal });
    controller.abort();
    await expect(waiter).rejects.toBe(controller.signal.reason);
    expect(driverSignal?.aborted).not.toBe(true);
    expect(queries).toBe(1);
    body.resolve(Response.json([]));
    await expect(owner).resolves.toBeNull();
  });

  it("keeps a submitted RPC independent of read cancellation", async () => {
    const readStarted = Promise.withResolvers<void>();
    const writeStarted = Promise.withResolvers<
      AbortSignal | null | undefined
    >();
    const readBody = Promise.withResolvers<Response>();
    const writeBody = Promise.withResolvers<Response>();
    const storage = database((input, init) => {
      if (String(input).endsWith("/persist_chat_thread_messages")) {
        writeStarted.resolve(init?.signal);
        return writeBody.promise;
      }
      readStarted.resolve();
      return readBody.promise;
    });
    const chat = new AIChatStorage({ storage });
    const controller = new AbortController();
    const pending = chat.getThreads("", {}, { signal: controller.signal });
    const write = chat.persistThreadMessages({
      userId,
      threadId: pageId,
      messages: [],
    });
    await readStarted.promise;
    const signal = await writeStarted.promise;
    controller.abort();
    await expect(pending).rejects.toBe(controller.signal.reason);
    expect(signal?.aborted).not.toBe(true);
    writeBody.resolve(new Response(null, { status: 204 }));
    await expect(write).resolves.toBeUndefined();
    readBody.reject(controller.signal.reason);
  });
});
