import { createClient } from "@supabase/supabase-js";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { expect, it, vi } from "vitest";
import { OpenRouterModelCatalogPlugin } from "@/features/settings/logic/open-router-model-catalog-plugin";
import { AIModelCatalogStorage } from "./ai-model-catalog-storage";

function holdCatalogRequest() {
  const started = Promise.withResolvers<Request>();
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    started.resolve(new Request(input, init));
    return response.promise;
  });
  const storage = createClient<CommonDatabase>(
    "http://127.0.0.1:54321",
    "sb_publishable_memex_pglite_e2e",
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch },
    },
  );
  const aiModelCatalog = new AIModelCatalogStorage({ storage });
  const plugin = new OpenRouterModelCatalogPlugin({
    storage: { aiModelCatalog },
  });
  return { plugin, aiModelCatalog, fetch, started: started.promise, response };
}

it("rejects before dispatch and discards a response that ignores abort", async () => {
  const { aiModelCatalog, started, response, fetch } = holdCatalogRequest();
  const owner = new AbortController();
  const options = { signal: owner.signal };
  const read = aiModelCatalog.listAvailableOpenRouterModels(options);
  const request = await started;
  owner.abort();
  expect(request.signal.aborted).toBe(true);
  response.resolve(new Response(null, { status: 204 }));
  await expect(read).rejects.toBe(owner.signal.reason);
  await expect(
    aiModelCatalog.listAvailableOpenRouterModels(options),
  ).rejects.toBe(owner.signal.reason);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("aborts the uncached tool request when its viewer leaves", async () => {
  const { plugin, started, response } = holdCatalogRequest();
  const viewer = new AbortController();
  const read = plugin.listModels(
    undefined,
    { requireTools: true },
    viewer.signal,
  );
  const request = await started;
  viewer.abort();
  await expect(read).rejects.toBe(viewer.signal.reason);
  expect(request.signal.aborted).toBe(true);
  response.resolve(new Response(null, { status: 204 }));
});

it("keeps a shared ID request alive until its owner stops", async () => {
  const { plugin, started, response, fetch } = holdCatalogRequest();
  await plugin.initialize();
  const ids = ["openai/gpt-4o"];
  const viewer = new AbortController();
  const first = plugin.listModels(ids, undefined, viewer.signal);
  const second = Promise.allSettled([plugin.listModels(ids)]);
  const request = await started;
  viewer.abort();
  await expect(first).rejects.toBe(viewer.signal.reason);
  expect(request.signal.aborted).toBe(false);
  await plugin.cleanup();
  expect(request.signal.aborted).toBe(true);
  expect((await second)[0].status).toBe("rejected");
  expect(fetch).toHaveBeenCalledTimes(1);
  response.resolve(new Response(null, { status: 204 }));
});
