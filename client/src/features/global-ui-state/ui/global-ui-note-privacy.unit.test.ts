// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

async function setup() {
  let refuse = (_error: Error): void => undefined;
  const { globalLogic } = await setupGlobalUILogicTest({
    initialUser: buildTestUser(),
    remote: {
      pageInteractions: {
        setAnnotationPrivate: () =>
          new Promise((_resolve, reject) => (refuse = reject)),
        deleteAnnotation: async () => undefined,
      },
    },
  });
  globalLogic.addContentEntitiesToCache([
    buildAnnotationEntity("note-1", "First text"),
  ]);
  return {
    globalLogic,
    change: globalLogic.setNotePrivate("note-1", true),
    refuse: () => refuse(new Error("Not allowed")),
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
  await globalLogic.deleteAnnotation("note-1");
  refuse();
  await expect(change).rejects.toThrow("Not allowed");
  expect(note()).toBeUndefined();
});
