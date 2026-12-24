import { expect, it } from "vitest";
import {
  buildSavedPage,
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";
import { buildAnnotationEntity } from "./test-fixtures/global-ui-harness";

const DELETE = "delete-content-entity";
const DELETED = {
  deletedAnnotationContentIds: [],
  deletedSelectorContentIds: [],
};

/** A saved page with an own note. The server answers each write in the test. */
async function setup() {
  const app = await setupSharedReadApp();
  const { cloud, globalLogic } = app;
  const { note, page, externalId } = await seedOwnNote(app);
  const savedPage = buildSavedPage(page, externalId);
  const showPage = () => {
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [savedPage, buildAnnotationEntity(note, "A note")],
      referencesByContentEntityId: {
        [page]: { contentEntityIds: [{ id: note }], tagIds: [] },
      },
    });
    globalLogic.setCurrentContentEntity(page);
    globalLogic.setViewerStorageReady(true);
  };
  showPage();
  const messages: string[] = [];
  // A cleanup removes the listeners, so a test listens again after it.
  const collectMessages = () =>
    globalLogic.events.listen((event) => {
      if (event.type === "showError") messages.push(event.message);
    });
  collectMessages();
  return {
    ...app,
    note,
    page,
    savedPage,
    showPage,
    messages,
    hold: (name: string) => holdCloudCalls(cloud, name),
    notesOfPage: () =>
      globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds.map(
        (reference) => reference.id,
      ),
    reports: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
    close: async () => {
      await globalLogic.cleanup();
      collectMessages();
    },
    open: async () => {
      await globalLogic.initialize();
      await globalLogic.refreshGlobalState();
    },
    signInSecondUser: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

type LateWriteApp = Awaited<ReturnType<typeof setup>>;

const deletes = [
  {
    label: "page delete",
    report: "delete-page",
    message: "Error deleting page: Server unavailable",
    start: ({ globalLogic }: LateWriteApp) => {
      globalLogic.showDeletePageConfirmation();
      return globalLogic.confirmPageDelete();
    },
  },
  {
    label: "note delete",
    report: "delete-annotation",
    message: "Error deleting note: Server unavailable",
    start: ({ globalLogic, note }: LateWriteApp) =>
      globalLogic.deleteAnnotation(note),
  },
];

it.each(deletes)(
  "reports a failed $label one time and tells the user after a close",
  async ({ report, message, start }) => {
    const app = await setup();
    const requests = app.hold(DELETE);
    const finished = start(app);
    const { reply } = await requests.next();

    await app.close();
    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.messages).toEqual([message]);
    expect(requests.calls).toHaveLength(1);
  },
);

it.each(deletes)(
  "shows no result of a failed $label to the next account",
  async ({ report, start }) => {
    const app = await setup();
    const requests = app.hold(DELETE);
    const finished = start(app);
    const { reply } = await requests.next();

    await app.signInSecondUser();
    const before = app.globalLogic.state.contentEntities;
    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.messages).toEqual([]);
    expect(app.globalLogic.state.contentEntities).toEqual(before);
    expect(app.globalLogic.state).toMatchObject({
      deletePageState: "pristine",
      showDeletePageConfirmation: false,
    });
  },
);

it("ends the delete dialog when the page delete finishes during a close", async () => {
  const app = await setup();
  const requests = app.hold(DELETE);
  app.globalLogic.showDeletePageConfirmation();
  const finished = app.globalLogic.confirmPageDelete();
  const { reply } = await requests.next();

  await app.close();
  reply.resolve(DELETED);
  await expect(finished).resolves.toBe(true);
  await app.open();

  const { state } = app.globalLogic;
  expect(state.deletePageState).toBe("pristine");
  expect(state.showDeletePageConfirmation).toBe(false);
  expect(state.contentEntities).not.toHaveProperty(app.page);
  expect(state.contentEntities).not.toHaveProperty(app.note);
});

it("keeps the page of the next account when an earlier delete finishes", async () => {
  const app = await setup();
  const requests = app.hold(DELETE);
  app.globalLogic.showDeletePageConfirmation();
  const finished = app.globalLogic.confirmPageDelete();
  const { reply } = await requests.next();

  await app.signInSecondUser();
  app.showPage();
  reply.resolve(DELETED);
  await expect(finished).resolves.toBe(true);

  const { state } = app.globalLogic;
  expect(state.contentEntities).toHaveProperty(app.page);
  expect(state.currentContentEntity).toBe(app.page);
  expect(state.deletePageState).toBe("pristine");
});

it("keeps the dialog of another page when an earlier delete finishes", async () => {
  const app = await setup();
  const requests = app.hold(DELETE);
  app.globalLogic.showDeletePageConfirmation();
  const finished = app.globalLogic.confirmPageDelete();
  const { reply } = await requests.next();
  const other = buildSavedPage(crypto.randomUUID());
  app.globalLogic.addContentEntitiesToCache([other]);
  app.globalLogic.setCurrentContentEntity(other.id);
  app.globalLogic.stageCurrentPageDelete();
  app.globalLogic.showDeletePageConfirmation();

  reply.resolve(DELETED);
  await expect(finished).resolves.toBe(true);

  expect(app.globalLogic.state).toMatchObject({
    pendingDeleteContentEntityId: other.id,
    showDeletePageConfirmation: true,
  });
});

it("shows a note again when its delete fails during a close", async () => {
  const app = await setup();
  const requests = app.hold(DELETE);
  const finished = app.globalLogic.deleteAnnotation(app.note);
  expect(app.notesOfPage()).toEqual([]);
  const { reply } = await requests.next();

  await app.close();
  reply.reject(new Error("Server unavailable"));
  await finished;
  await app.open();

  expect(app.globalLogic.state.contentEntities).toHaveProperty(app.note);
  expect(app.notesOfPage()).toEqual([app.note]);
});

it("shows the earlier access of a note when its change fails during a close", async () => {
  const app = await setup();
  const requests = app.hold("set-annotation-private");
  const change = app.globalLogic.setNotePrivate(app.note, true);
  const { reply } = await requests.next();
  expect(app.globalLogic.state.contentEntities[app.note]).toMatchObject({
    private: true,
  });

  await app.close();
  reply.reject(new Error("Server unavailable"));
  await expect(change).rejects.toThrow("Server unavailable");
  await app.open();

  expect(app.globalLogic.state.contentEntities[app.note]).not.toHaveProperty(
    "private",
  );
});

it("removes the mark of a page save that fails during a close", async () => {
  const app = await setup();
  const { globalLogic, page, savedPage } = app;
  globalLogic.addContentEntitiesToCache([
    { ...savedPage, unsaved: true } as typeof savedPage,
  ]);
  const save = Promise.withResolvers<void>();
  globalLogic.setExternalCurrentPage({
    url: "https://example.com",
    title: "Example",
    getLatestPageContent: () => null,
    saveCurrentPage: () => save.promise,
  });
  const saving = globalLogic.savePage();
  expect(globalLogic.state.optimisticSavedContentEntityIds).toContain(page);

  await app.close();
  save.reject(new Error("Server unavailable"));
  await expect(saving).rejects.toThrow("Server unavailable");
  await app.open();

  expect(globalLogic.state.optimisticSavedContentEntityIds).not.toContain(page);
});

it("does not report the page of the next account as saved", async () => {
  const app = await setup();
  const { globalLogic, savedPage } = app;
  globalLogic.addContentEntitiesToCache([
    { ...savedPage, unsaved: true } as typeof savedPage,
  ]);
  const save = Promise.withResolvers<void>();
  globalLogic.setExternalCurrentPage({
    url: "https://example.com",
    title: "Example",
    getLatestPageContent: () => null,
    saveCurrentPage: () => save.promise,
  });
  const saving = globalLogic.savePage();

  await app.signInSecondUser();
  app.showPage();
  save.resolve();

  await expect(saving).resolves.toBe(false);
});
