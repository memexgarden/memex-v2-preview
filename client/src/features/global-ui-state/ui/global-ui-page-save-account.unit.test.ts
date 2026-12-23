// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

/** Starts a page save, changes the account and gives the page to that account. */
async function saveAcrossAccountChange() {
  const reply = Promise.withResolvers<unknown>();
  const saveContentEntity = vi.fn(() => reply.promise);
  const { globalLogic, capturedErrors } = await setupGlobalUILogicTest({
    initialUser: buildTestUser(),
    remote: {
      pageInteractions: { saveContentEntity },
    },
  });
  const saving = globalLogic.saveUnsavedContentEntity({
    ...buildPageEntity("page-1"),
    unsaved: true,
  } as ContentEntity);
  await vi.waitFor(() => expect(saveContentEntity).toHaveBeenCalledOnce());
  globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
  globalLogic.addContentEntitiesToCache([
    { ...buildPageEntity("page-1"), title: "Second account" } as ContentEntity,
  ]);
  const updates: unknown[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "entityUpdated") updates.push(event.entity);
  });
  return { globalLogic, saving, reply, capturedErrors, updates };
}

it.each([
  ["a saved page", { ...buildPageEntity("page-1"), title: "First account" }],
  ["a receipt", { processingRequestId: "request-1" }],
])("does not show %s of an earlier account", async (_name, result) => {
  const f = await saveAcrossAccountChange();
  f.reply.resolve(result);
  await expect(f.saving).resolves.toMatchObject({ id: "page-1" });
  expect(f.globalLogic.state.contentEntities["page-1"]).toMatchObject({
    title: "Second account",
  });
  expect(f.updates).toEqual([]);
});

it("reports a failed save of an earlier account and leaves the page alone", async () => {
  const f = await saveAcrossAccountChange();
  const error = new Error("Save refused");
  f.reply.reject(error);
  await expect(f.saving).rejects.toThrow("Save refused");
  expect(f.capturedErrors).toMatchObject([
    { options: { context: "global-ui-state:content-save" } },
  ]);
  expect(f.globalLogic.state.contentEntities["page-1"]).toMatchObject({
    title: "Second account",
  });
  expect(f.globalLogic.state.contentEntities["page-1"]?.unsaved).not.toBe(true);
  expect(f.updates).toEqual([]);
});
