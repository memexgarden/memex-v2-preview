// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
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

async function setupSignedInTest() {
  const page = crypto.randomUUID();
  const note = buildAnnotationEntity(crypto.randomUUID(), "Own note");
  const empty: ContentReferences = { contentEntities: [], tagEntities: [] };
  const ownRead = Promise.withResolvers<ContentReferences>();
  const write = Promise.withResolvers<{ entities: [] }>();
  const { globalLogic } = await setupGlobalUILogicTest({
    initialUser: buildTestUser(),
    remote: {
      pageInteractions: {
        getReferencesForContentId: ({
          noteAuthorScope,
        }: {
          noteAuthorScope?: string;
        }) =>
          noteAuthorScope === "own" ? ownRead.promise : Promise.resolve(empty),
        saveAnnotationWithRelationships: () => write.promise,
      },
    },
  });
  globalLogic.addContentEntitiesToCache([buildPageEntity(page)]);
  const finishOwnRead = () =>
    ownRead.resolve({
      contentEntities: [note],
      tagEntities: [],
      rootReferenceIds: [note.id],
    });
  const noteIds = () =>
    globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds.map(
      (reference) => reference.id,
    );
  return { globalLogic, page, note, finishOwnRead, write, noteIds };
}

it("keeps a signed-in reader's notes when a background refresh uses the public link", async () => {
  const { globalLogic, page, note, finishOwnRead, noteIds } =
    await setupSignedInTest();
  finishOwnRead();
  await globalLogic.loadNotesForContentId(page, true, null);
  await globalLogic.loadNotesForContentId(page, true, crypto.randomUUID());
  expect(noteIds()).toEqual([note.id]);
});

it("finishes a signed-in read while a background refresh uses the public link", async () => {
  const { globalLogic, page, note, finishOwnRead, noteIds } =
    await setupSignedInTest();
  const reader = globalLogic.loadNotesForContentId(page, true, null);
  await globalLogic.loadNotesForContentId(page, true, crypto.randomUUID());
  finishOwnRead();
  expect((await reader)?.contentEntities).toMatchObject([{ id: note.id }]);
  expect(noteIds()).toEqual([note.id]);
});

it("keeps a linked public note when a refresh reads the whole page", async () => {
  const { globalLogic, page, token, read, empty } = await setupTest();
  const linked = crypto.randomUUID();
  const first = globalLogic.loadNotesForContentId(
    page,
    true,
    token,
    undefined,
    linked,
  );
  read.resolve({ ...empty, rootReferenceIds: [linked] });
  await first;
  const refresh = globalLogic.loadNotesForContentId(page, true, token);
  expect(
    globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds,
  ).toMatchObject([{ id: linked }]);
  await refresh;
});

it("keeps a submitted note when the reader opens another public link", async () => {
  const { globalLogic, page, write, noteIds } = await setupSignedInTest();
  await globalLogic.loadNotesForContentId(page, true, crypto.randomUUID());
  const id = crypto.randomUUID();
  const saved = globalLogic.saveNoteToPage(
    { type: "doc", content: [{ type: "paragraph" }] },
    page,
    id,
  );
  await expect.poll(noteIds).toEqual([id]);
  await globalLogic.loadNotesForContentId(page, true, crypto.randomUUID());
  expect(noteIds()).toEqual([id]);
  write.resolve({ entities: [] });
  await saved;
  expect(noteIds()).toEqual([id]);
});
