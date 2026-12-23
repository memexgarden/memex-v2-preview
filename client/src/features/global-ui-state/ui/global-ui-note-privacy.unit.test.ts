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
  const answers: PromiseWithResolvers<unknown>[] = [];
  const background = makePageInteractionsRpc(undefined, locks);
  background.callFunction.mockImplementation(async (name) => {
    if (name !== "set-annotation-private")
      return { deletedAnnotationContentIds: [], deletedSelectorContentIds: [] };
    const answer = Promise.withResolvers<unknown>();
    answers.push(answer);
    return answer.promise;
  });
  const uiErrors = new EventEmitter<{ type: "captureError"; error: unknown }>();
  const reported: unknown[] = [];
  uiErrors.listen(({ error }) => {
    reported.push(error);
  });
  const { globalLogic } = await setupGlobalUILogicTest({
    initialUser: buildTestUser({ id: "u" }),
    modules: {
      pageInteractions: background.logic,
      errorHandling: { events: uiErrors, remoteInterface: {} },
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
    refuse: () => answers[0]?.reject(new Error("Not allowed")),
    answers,
    reported,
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

it("shows a note as shared when a private and a shared change are both refused", async () => {
  const { globalLogic, change, answers, reported, note } = await setup();
  const second = globalLogic.setNotePrivate("note-1", false);
  answers[0].reject(new Error("First refused"));
  await expect(change).rejects.toThrow("First refused");
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1].reject(new Error("Second refused"));
  await expect(second).rejects.toThrow("Second refused");
  expect(note()).not.toHaveProperty("private");
  expect(reported).toEqual([
    expect.objectContaining({ message: "First refused" }),
    expect.objectContaining({ message: "Second refused" }),
  ]);
});

it("keeps the newest privacy choice when an older change is refused", async () => {
  const { globalLogic, change, answers, note } = await setup();
  const second = globalLogic.setNotePrivate("note-1", false);
  const third = globalLogic.setNotePrivate("note-1", true);
  answers[0].reject(new Error("First refused"));
  await expect(change).rejects.toThrow("First refused");
  expect(note()).toHaveProperty("private", true);
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1].resolve({});
  await second;
  await vi.waitFor(() => expect(answers).toHaveLength(3));
  answers[2].resolve({});
  await third;
  expect(note()).toHaveProperty("private", true);
});

it("shows the last privacy that the server accepted after a refusal", async () => {
  const { globalLogic, change, answers, note } = await setup();
  const second = globalLogic.setNotePrivate("note-1", false);
  answers[0].resolve({});
  await change;
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1].reject(new Error("Second refused"));
  await expect(second).rejects.toThrow("Second refused");
  expect(note()).toHaveProperty("private", true);
});
