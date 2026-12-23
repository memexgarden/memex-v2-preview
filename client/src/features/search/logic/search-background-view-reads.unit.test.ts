import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { ViewsStorage } from "@app/common/features/views/storage/views-storage";
import type { Database } from "@app/common/features/core/database/database.types";
import {
  USER,
  createSearchBackgroundHarness,
} from "./test-search-background-module";

describe("view read ownership", () => {
  it("cancels only the selected database or cloud request", async () => {
    const database = Promise.withResolvers<AbortSignal | null | undefined>();
    const cloud = Promise.withResolvers<AbortSignal | undefined>();
    const views = new ViewsStorage({
      storage: createClient<Database>("https://example.invalid", "test", {
        auth: { persistSession: false },
        global: {
          fetch: (_url, options) => {
            database.resolve(options?.signal);
            return new Promise<Response>(() => {});
          },
        },
      }),
    });
    const { client } = await createSearchBackgroundHarness({
      storage: { "views.listViews": views.listViews.bind(views) },
      functions: {
        "get-view": (_input: unknown, options: { signal?: AbortSignal }) => {
          cloud.resolve(options.signal);
          return new Promise(() => {});
        },
      },
    });
    const list = new AbortController();
    const get = new AbortController();
    const listing = client.search({ signal: list.signal }).listViews({});
    const reading = client
      .search({ signal: get.signal })
      .getView({ token: "shared" });
    const [query, request] = await Promise.all([
      database.promise,
      cloud.promise,
    ]);
    list.abort();
    await expect(listing).rejects.toBe(list.signal.reason);
    expect(query?.aborted).toBe(true);
    expect(request?.aborted).toBe(false);
    get.abort();
    await expect(reading).rejects.toBe(get.signal.reason);
    expect(request?.aborted).toBe(true);
  });

  it("stops a pending shared view on sign-out and removes its listener", async () => {
    const listeners = new Set<(user: typeof USER | null) => void>();
    const started = Promise.withResolvers<AbortSignal>();
    const { client } = await createSearchBackgroundHarness({
      onAuthStateChanged: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      functions: {
        "get-view": (_input: unknown, options: { signal: AbortSignal }) => {
          started.resolve(options.signal);
          return new Promise(() => {});
        },
      },
    });
    const reading = client.search.getView({ token: "shared" });
    const signal = await started.promise;
    expect(listeners.size).toBe(1);
    for (const notify of listeners) notify(null);
    await expect(reading).rejects.toMatchObject({
      errorCode: "ACCOUNT_CHANGED",
    });
    expect(signal.aborted).toBe(true);
    expect(listeners.size).toBe(0);
  });

  it("releases a pending account lookup without starting storage", async () => {
    const lookup = Promise.withResolvers<typeof USER>();
    const started = Promise.withResolvers<void>();
    let initialized = false;
    const { client, storageCalls } = await createSearchBackgroundHarness({
      getCurrentUser: async () => {
        if (!initialized) return USER;
        started.resolve();
        return lookup.promise;
      },
    });
    initialized = true;
    const caller = new AbortController();
    const reading = client.search({ signal: caller.signal }).listViews({});
    await started.promise;
    caller.abort();
    await expect(reading).rejects.toBe(caller.signal.reason);
    lookup.resolve(USER);
    await new Promise((resolve) => setTimeout(resolve));
    expect(storageCalls).toEqual([]);
  });

  it("preserves the database error at the receiver", async () => {
    const failure = new Error("list_library_resources");
    const { logic } = await createSearchBackgroundHarness({
      storage: { "views.listViews": () => Promise.reject(failure) },
    });
    await expect(logic.listViews({})).rejects.toBe(failure);
  });

  it("discards a response if the account changed during the read", async () => {
    let user: typeof USER | null = USER;
    const { client } = await createSearchBackgroundHarness({
      getCurrentUser: async () => user,
      storage: {
        "views.listViews": () => {
          user = null;
          return { views: [], tagEntities: [] };
        },
      },
    });
    await expect(client.search.listViews({})).rejects.toMatchObject({
      errorCode: "ACCOUNT_CHANGED",
    });
  });
});
