// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import { makePageInteractionsRpc } from "@/features/page-interactions/logic/test-page-interactions-rpc";
import {
  buildAnnotationEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

/** The real UI and background Logic. Only the server answer is a double. */
async function setup() {
  const answer = Promise.withResolvers<unknown>();
  const background = makePageInteractionsRpc(undefined, locks);
  background.callFunction.mockImplementation(async (name) =>
    name === "set-annotation-private"
      ? answer.promise
      : { deletedAnnotationContentIds: [], deletedSelectorContentIds: [] },
  );
  const { globalLogic } = await setupGlobalUILogicTest({
    initialUser: buildTestUser({ id: "u" }),
    modules: {
      pageInteractions: background.logic,
      errorHandling: { events: new EventEmitter(), remoteInterface: {} },
      onboarding: { events: new EventEmitter(), remoteInterface: {} },
    } as unknown as CoreBackgroundModules,
  });
  globalLogic.addContentEntitiesToCache([
    buildAnnotationEntity("note-1", "First text"),
  ]);
  const change = globalLogic.setNotePrivate("note-1", true);
  await vi.waitFor(() =>
    expect(background.callFunction).toHaveBeenCalledOnce(),
  );
  return {
    globalLogic,
    change,
    refuse: () => answer.reject(new Error("Not allowed")),
    note: () => globalLogic.state.contentEntities["note-1"],
  };
}

it("keeps an edit that arrives while a privacy change fails", async () => {
  const { globalLogic, change, refuse, note } = await setup();
  globalLogic.addContentEntitiesToCache([
    { ...note(), text: "Second text" } as AnnotationEntity,
  ]);
  refuse();
  await expect(change).rejects.toThrow("Not allowed");
  expect(note()).toMatchObject({ text: "Second text" });
  expect(note()).not.toHaveProperty("private");
});

it("does not show a deleted note again when its privacy change fails", async () => {
  const { globalLogic, change, refuse, note } = await setup();
  // The delete leaves the view at once and waits for the privacy change.
  const deleting = globalLogic.deleteAnnotation("note-1");
  expect(note()).toBeUndefined();
  refuse();
  await expect(change).rejects.toThrow("Not allowed");
  await deleting;
  expect(note()).toBeUndefined();
});
