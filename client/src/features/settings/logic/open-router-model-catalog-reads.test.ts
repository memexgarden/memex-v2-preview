import { Effect } from "effect";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { OpenRouterModelCatalogPlugin } from "./open-router-model-catalog-plugin";

const MODEL_ID = "openai/gpt-4o";

async function setupCatalog() {
  const app = await setupSharedReadApp();
  // The answer of OpenRouter, which the server stores in the shared catalog.
  const refreshed = {
    modelIds: [] as string[],
    inputs: [] as unknown[],
    answer: Promise.resolve(),
  };
  const cloudFunctions = {
    callFunction: async (name: string, input: unknown) => {
      expect(name).toBe("refresh-openrouter-models");
      refreshed.inputs.push(input);
      await refreshed.answer;
      for (const id of refreshed.modelIds) {
        await app.sql.query(
          "insert into public.openrouter_models(id,provider,name,supports_tools) values ($1,'test',$1,true)",
          [id],
        );
      }
      return { refreshed: refreshed.modelIds.length > 0 };
    },
  };
  await app.sql.query(
    "insert into public.openrouter_models(id,provider,name,supports_tools) values ($1,'openai','GPT-4o',true) on conflict (id) do nothing",
    [MODEL_ID],
  );
  const plugin = new OpenRouterModelCatalogPlugin({
    storage: app.storage,
    services: { cloudFunctions: cloudFunctions as never },
  });
  await plugin.initialize();
  onTestFinished(() => plugin.cleanup());
  return { ...app, plugin, refreshed };
}

it("sends no catalog request for a viewer that already left", async () => {
  const { storage, paths } = await setupCatalog();
  const before = paths.length;
  await expect(
    Effect.runPromise(storage.aiModelCatalog.listAvailableOpenRouterModels(), {
      signal: AbortSignal.abort(),
    }),
  ).rejects.toThrow();
  expect(paths.slice(before)).toEqual([]);
});

it("aborts the uncached tool request when its viewer leaves", async () => {
  const { plugin, holdNext } = await setupCatalog();
  const gate = holdNext("list_available_openrouter_models");
  const viewer = new AbortController();
  const read = Promise.allSettled([
    plugin.listModels(undefined, { requireTools: true }, viewer.signal),
  ]);
  const request = await gate.reached;
  viewer.abort();
  expect((await read)[0]).toEqual({
    status: "rejected",
    reason: viewer.signal.reason,
  });
  expect(request.signal.aborted).toBe(true);
  gate.release();
  expect(
    (await plugin.listModels(undefined, { requireTools: true })).map(
      ({ id }) => id,
    ),
  ).toContain(MODEL_ID);
});

it("keeps a shared ID request for the viewers that stay", async () => {
  const { plugin, holdNext } = await setupCatalog();
  const gate = holdNext("get_openrouter_models_by_ids");
  const viewer = new AbortController();
  const leaves = Promise.allSettled([
    plugin.listModels([MODEL_ID], undefined, viewer.signal),
  ]);
  const stays = plugin.listModels([MODEL_ID]);
  const request = await gate.reached;
  viewer.abort();
  expect((await leaves)[0].status).toBe("rejected");
  expect(request.signal.aborted).toBe(false);
  gate.release();
  expect((await stays).map(({ id }) => id)).toEqual([MODEL_ID]);
});

it("aborts a shared ID request when its owner stops", async () => {
  const { plugin, holdNext } = await setupCatalog();
  const gate = holdNext("get_openrouter_models_by_ids");
  const read = Promise.allSettled([plugin.listModels([MODEL_ID])]);
  const request = await gate.reached;
  await plugin.cleanup();
  expect((await read)[0].status).toBe("rejected");
  expect(request.signal.aborted).toBe(true);
});

it("keeps the database error as the cause", async () => {
  const { plugin, sql } = await setupCatalog();
  const rename = (from: string, to: string) =>
    sql.query(
      `do $$ begin execute (select format('alter function %s rename to ${to}', oid::regprocedure) from pg_proc where proname = '${from}' and pronamespace = 'public'::regnamespace); end $$`,
    );
  await rename("get_openrouter_models_by_ids", "held_models_by_ids");
  onTestFinished(async () => {
    await rename("held_models_by_ids", "get_openrouter_models_by_ids");
  });
  await withExpectedConsoleCalls({
    expectations: [{ method: "error", messageIncludes: "does not exist" }],
    run: () =>
      expect(plugin.listModels([MODEL_ID])).rejects.toMatchObject({
        cause: { code: expect.any(String), message: expect.any(String) },
      }),
  });
});

const deleteModels = `delete from public.openrouter_models`;

it("reads the models again after a refresh", async () => {
  const { plugin, refreshed, sql } = await setupCatalog();
  onTestFinished(async () => void (await sql.query(deleteModels)));
  const ids = async () => (await plugin.listModels()).map(({ id }) => id);
  expect(await ids()).not.toContain("test/new");

  refreshed.modelIds = ["test/new"];
  await plugin.refresh();

  expect(await ids()).toContain("test/new");
  expect(refreshed.inputs).toEqual([{ onlyIfMissing: false }]);
});

it("has a missing list filled when the picker first needs it", async () => {
  const { plugin, refreshed, sql } = await setupCatalog();
  await sql.query(deleteModels);
  onTestFinished(async () => void (await sql.query(deleteModels)));
  refreshed.modelIds = ["test/first"];
  const read = async () =>
    (await plugin.listModels(undefined, { requireTools: true })).map(
      ({ id }) => id,
    );

  expect(await read()).toEqual(["test/first"]);
  expect(await read()).toEqual(["test/first"]);
  expect(refreshed.inputs).toEqual([{ onlyIfMissing: true }]);
});

it("reads a filled list although the viewer that asked for it left", async () => {
  const { plugin, refreshed, sql } = await setupCatalog();
  await sql.query(deleteModels);
  onTestFinished(async () => void (await sql.query(deleteModels)));
  expect(await plugin.listModels()).toEqual([]);
  const answer = Promise.withResolvers<void>();
  refreshed.answer = answer.promise;
  refreshed.modelIds = ["test/first"];
  const viewer = new AbortController();
  const leaves = Promise.allSettled([
    plugin.listModels(undefined, { requireTools: true }, viewer.signal),
  ]);
  await vi.waitFor(() => expect(refreshed.inputs).toHaveLength(1));
  viewer.abort();
  expect((await leaves)[0].status).toBe("rejected");

  answer.resolve();

  await vi.waitFor(async () =>
    expect((await plugin.listModels()).map(({ id }) => id)).toEqual([
      "test/first",
    ]),
  );
});
