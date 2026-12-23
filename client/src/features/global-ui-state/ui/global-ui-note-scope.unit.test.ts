// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import {
  setupGlobalUILogicTest,
  buildTestUser,
} from "./test-fixtures/global-ui-harness";

function setupTest() {
  const read = Promise.withResolvers<ContentReferences>();
  const page = crypto.randomUUID();
  const token = crypto.randomUUID();
  const empty = { contentEntities: [], tagEntities: [] };
  return setupGlobalUILogicTest({
    remote: {
      pageInteractions: {
        getReferencesForContentId: ({
          publicToken,
        }: {
          publicToken?: string;
        }) => (publicToken === token ? read.promise : Promise.resolve(empty)),
      },
    },
  }).then(({ globalLogic }) => ({ globalLogic, page, token, read, empty }));
}

it("lets both viewers await one public cache fill", async () => {
  const { globalLogic, page, token, read, empty } = await setupTest();
  const first = globalLogic.loadNotesForContentId(page, true, token);
  const second = globalLogic.loadNotesForContentId(page, true, token);
  read.resolve(empty);
  expect(await second).toBe(await first);
});

it("replaces a public token without publishing late references", async () => {
  const { globalLogic, page, token, read, empty } = await setupTest();
  const first = globalLogic.loadNotesForContentId(page, true, token);
  await globalLogic.loadNotesForContentId(page, false, crypto.randomUUID());
  expect(globalLogic.state.notesLoadStateByContentEntityId[page]).toBe(
    "success",
  );
  read.resolve({ ...empty, rootReferenceIds: [crypto.randomUUID()] });
  await first;
  expect(
    globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds,
  ).toEqual([]);
});

it("does not publish a signed-out read into a signed-in account", async () => {
  const { globalLogic, page, token, read, empty } = await setupTest();
  const first = globalLogic.loadNotesForContentId(page, true, token);
  globalLogic.acceptAuthenticatedUser(buildTestUser());
  read.resolve({ ...empty, rootReferenceIds: [crypto.randomUUID()] });
  await first;
  expect(globalLogic.state.referencesByContentEntityId[page]).toBeUndefined();
});

it("removes completed references before another token reads the page", async () => {
  const { globalLogic, page, token, read, empty } = await setupTest();
  const first = globalLogic.loadNotesForContentId(page, true, token);
  read.resolve({ ...empty, rootReferenceIds: [crypto.randomUUID()] });
  await first;
  expect(
    globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds,
  ).toHaveLength(1);
  await globalLogic.loadNotesForContentId(page, false, crypto.randomUUID());
  expect(
    globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds,
  ).toEqual([]);
});

it("keeps independent results when two resources share a public page", async () => {
  const { globalLogic, page, token, read, empty } = await setupTest();
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const a = globalLogic.loadNotesForContentId(page, true, token, first);
  const b = globalLogic.loadNotesForContentId(page, true, token, second);
  read.resolve(empty);
  await Promise.all([a, b]);
  for (const resource of [first, second]) {
    expect(
      globalLogic.state.notesLoadStateByContentEntityId[
        `shared:${resource}:${page}`
      ],
    ).toBe("success");
  }
});
