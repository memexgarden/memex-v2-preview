import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import video from "@/features/testing/fixtures/content-types/youtube-video.json";
import {
  createSearchBackgroundHarness,
  USER,
} from "./test-search-background-module";

function domainStorage(fetch: typeof globalThis.fetch) {
  return new PageInteractionsStorage({
    storage: createClient<CommonDatabase>("http://127.0.0.1:54321", "key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch },
    }),
  });
}

it("returns domains and keeps the default query for callers without a signal", async () => {
  const domain = new URL(video.url).hostname;
  const request = vi.fn<typeof fetch>(async () => Response.json([{ domain }]));
  const storage = domainStorage(request);
  await expect(
    storage.getWebDomainFilterOptions({ user_id: USER.uid }),
  ).resolves.toEqual([domain]);
  const [url, init] = request.mock.calls[0];
  expect(String(url)).toContain("/rpc/search_user_web_domains");
  expect(JSON.parse(String(init?.body))).toEqual({
    p_user_id: USER.uid,
    p_query: "",
    p_limit: 50,
    p_offset: 0,
  });
});

it("preserves the structured PostgREST failure", async () => {
  const error = { code: "42501", message: "permission denied", details: null };
  const storage = domainStorage(async () =>
    Response.json(error, { status: 403 }),
  );
  await expect(
    storage.getWebDomainFilterOptions({ user_id: USER.uid }),
  ).rejects.toMatchObject(error);
});

it("skips PostgREST for an already cancelled domain read", async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json([]));
  const signal = AbortSignal.abort();
  await expect(
    domainStorage(request).getWebDomainFilterOptions({
      user_id: USER.uid,
      signal,
    }),
  ).rejects.toBe(signal.reason);
  expect(request).not.toHaveBeenCalled();
});

it("aborts the in-flight PostgREST request when the search caller cancels", async () => {
  const started = Promise.withResolvers<RequestInit | undefined>();
  const storage = domainStorage((_url, init) => {
    started.resolve(init);
    return new Promise(() => {});
  });
  const { client } = await createSearchBackgroundHarness({
    storage: {
      "pageInteractions.getWebDomainFilterOptions":
        storage.getWebDomainFilterOptions,
    },
  });
  const caller = new AbortController();
  const read = client.search.getWebDomainFilterOptions(
    { query: "mozilla", limit: 5, offset: 10 },
    { signal: caller.signal },
  );
  const init = await started.promise;
  expect(JSON.parse(String(init?.body))).toEqual({
    p_user_id: USER.uid,
    p_query: "mozilla",
    p_limit: 5,
    p_offset: 10,
  });
  expect(init?.signal?.aborted).toBe(false);
  caller.abort();
  await expect(read).rejects.toMatchObject({ name: "AbortError" });
  expect(init?.signal?.aborted).toBe(true);
});

it("rejects with the caller's reason while the driver is pending", async () => {
  const started = Promise.withResolvers<void>();
  const storage = domainStorage(() => {
    started.resolve();
    return new Promise(() => {});
  });
  const caller = new AbortController();
  const read = storage.getWebDomainFilterOptions({
    user_id: USER.uid,
    signal: caller.signal,
  });
  await started.promise;
  caller.abort();
  await expect(read).rejects.toBe(caller.signal.reason);
});
