/** The saves of a view, run against the real database. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { holdRequests } from "../../core/tests/held-request";
import { createTestBackendServices } from "../../core/tests/test-services";
import { createView, deleteView, updateView } from "./index";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

const scope = {
  version: 1 as const,
  expression: { type: "contentType" as const, contentType: "web" as const },
};

async function setup() {
  const owner = await backend.createUser();
  return {
    depsFor: (
      options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
    ) => ({
      ...setupDatabaseDeps({
        services: createTestBackendServices(),
        fetch: options.fetch,
      }),
      userId: owner.id,
      isServiceRequest: false,
      request: new Request(backend.stack.apiUrl, { signal: options.signal }),
      getApiUrl: () => backend.stack.apiUrl,
    }),
    readTitles: async () => {
      const { rows } = await backend.db.query<{ title: string }>(
        "select title from public.views where user_id = $1",
        [owner.id],
      );
      return rows.map(({ title }) => title);
    },
  };
}

it("creates, changes and deletes a view, and refuses an old revision", async () => {
  const { depsFor, readTitles } = await setup();
  const deps = depsFor();
  await expect(createView({ title: " ", scope }, deps)).rejects.toThrow(
    "View title is required",
  );
  const { view } = await createView({ title: " Web pages ", scope }, deps);
  expect(await readTitles()).toEqual(["Web pages"]);

  const change = { viewId: view.id, expectedRevision: view.revision };
  const changed = await updateView({ ...change, title: "Articles" }, deps);
  expect(changed.view.title).toBe("Articles");
  await expect(
    updateView({ ...change, title: "Too late" }, deps),
  ).rejects.toBeTruthy();
  expect(await readTitles()).toEqual(["Articles"]);

  expect(await deleteView({ viewId: view.id }, deps)).toEqual({
    success: true,
  });
  expect(await readTitles()).toEqual([]);
});

it("a stop during the save still stores the view", async () => {
  const { depsFor, readTitles } = await setup();
  const save = holdRequests(({ url }) => url.includes("create_view_with_ai"));
  const controller = new AbortController();
  const created = createView(
    { title: "Web pages", scope },
    depsFor({ fetch: save.fetch, signal: controller.signal }),
  );
  const ended = expect(created).rejects.toThrow("Request cancelled");
  await save.reached;
  controller.abort();
  save.release();
  await ended;
  expect(await readTitles()).toEqual(["Web pages"]);
});
