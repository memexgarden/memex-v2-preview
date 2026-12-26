import { expect, it, vi } from "vitest";
import type { TagEntity } from "@app/common/features/page-interactions/types";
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
async function setup(options?: Parameters<typeof setupSharedReadApp>[0]) {
  const app = await setupSharedReadApp(options);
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

const TAG_LINKS = "user_content_entity_tags";
/** A tag write reads the tag first and then writes its link. */
const TAG_WRITE = ["user_tags", TAG_LINKS];

/** A saved post whose save notification has an open tag picker. */
async function setupFeedSave(options?: { signedOut: boolean }) {
  const app = await setup(options);
  const { globalLogic, page, savedPage } = app;
  const tags: TagEntity[] = [];
  for (const name of ["Reading", "Later"]) {
    const { rows } = await app.sql.query<{ id: string }>(
      "insert into public.user_tags(user_id,name) values ($1,$2) returning id",
      [app.firstUser.id, name],
    );
    tags.push({ id: rows[0].id, name, created_at: 1, updated_at: 1 });
  }
  const saveRequest = { id: page, url: "https://example.com/post" };
  const post = { type: "tweet", saveRequest } as const;
  globalLogic.showSaveNotification({ ...post, status: "saving" });
  globalLogic.openSaveNotificationTagPicker();
  globalLogic.showSaveNotification({
    ...post,
    status: "success",
    saveRequest: { ...saveRequest, entity: savedPage },
  });
  return {
    ...app,
    tags,
    tagWrites: () => app.paths.filter((path) => TAG_WRITE.includes(path)),
    /** Every answer that was on its way to the page arrived before this one. */
    waitForAnswers: () =>
      app.bgModules.pageInteractions.getContentEntities({ contentIds: [page] }),
    shownTags: () => {
      const entity = globalLogic.state.contentEntities[page];
      return entity && "tag_ids" in entity ? (entity.tag_ids ?? []) : [];
    },
  };
}

it("reports a failed tag of a saved post one time after a close", async () => {
  const app = await setupFeedSave();
  const write = app.holdNext(TAG_LINKS);
  app.globalLogic.selectSaveNotificationTag(app.tags[0]);
  await write.reached;

  await app.close();
  write.fail(new Error("Server unavailable"));

  await expect.poll(app.reports).toEqual(["feed-save-tag"]);
  expect(app.messages).toEqual([
    expect.stringContaining("Error updating tag on saved post: "),
  ]);
});

it("shows a tag that was stored during a close", async () => {
  const app = await setupFeedSave();
  const write = app.holdNext(TAG_LINKS);
  app.globalLogic.selectSaveNotificationTag(app.tags[0]);
  await write.reached;

  await app.close();
  const stored = new Promise<void>((resolve) => {
    app.modules.pageInteractions.events.listen((event) => {
      if (event.type === "entityUpdated" && event.entity.id === app.page) {
        resolve();
      }
    });
  });
  write.release();
  await stored;
  await app.waitForAnswers();
  await app.open();

  await expect.poll(app.shownTags).toEqual([app.tags[0].id]);
});

it("does not store a waiting tag for the next account", async () => {
  const app = await setupFeedSave();
  const write = app.holdNext(TAG_LINKS);
  app.globalLogic.selectSaveNotificationTag(app.tags[0]);
  app.globalLogic.selectSaveNotificationTag(app.tags[1]);
  await write.reached;

  await app.signInSecondUser();
  app.paths.length = 0;
  write.fail(new Error("Server unavailable"));

  await expect.poll(app.reports).toEqual(["feed-save-tag"]);
  await app.waitForAnswers();
  expect(app.tagWrites()).toEqual([]);
  expect(app.messages).toEqual([]);
  app.globalLogic.selectSaveNotificationTag(app.tags[1]);
  await app.waitForAnswers();
  expect(app.tagWrites()).toEqual([]);
});

const image = { imageId: "image-1", base64String: "aW1hZ2U=" };

it("removes an image whose upload fails during a close", async () => {
  const app = await setup();
  const requests = app.hold("upload-image");
  const upload = app.globalLogic.uploadImage(image);
  const { reply } = await requests.next();
  expect(app.globalLogic.state.contentEntities).toHaveProperty(image.imageId);

  await app.close();
  reply.reject(new Error("Server unavailable"));
  await expect(upload).rejects.toThrow("Server unavailable");
  await app.open();

  expect(app.globalLogic.state.contentEntities).not.toHaveProperty(
    image.imageId,
  );
  await expect.poll(app.reports).toContain("upload-image");
});

it("shows no failed image upload to the next account", async () => {
  const app = await setup();
  const requests = app.hold("upload-image");
  const upload = app.globalLogic.uploadImage(image);
  const { reply } = await requests.next();

  await app.signInSecondUser();
  reply.reject(new Error("Server unavailable"));
  await expect(upload).rejects.toThrow("Server unavailable");

  await expect.poll(app.reports).toContain("upload-image");
  expect(app.messages).toEqual([]);
});

it("stores no image in an account that the page does not show yet", async () => {
  const app = await setup();
  const requests = app.hold("upload-image");
  await app.switchTo(app.second);

  const upload = app.globalLogic.uploadImage(image).catch(() => "refused");

  await expect.poll(app.reports).toEqual(["upload-image"]);
  await expect(upload).resolves.toBe("refused");
  expect(requests.calls).toEqual([]);
});

it("stores a tag that was chosen before the user finished loading", async () => {
  const app = await setupFeedSave({ signedOut: true });
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);

  app.globalLogic.selectSaveNotificationTag(app.tags[0]);

  await expect.poll(app.shownTags).toEqual([app.tags[0].id]);
  expect(app.reports()).toEqual([]);
});

/** Collects the messages that the page shows: it shows only red errors. */
async function setupThemeSave(options?: Parameters<typeof setup>[0]) {
  const app = await setup(options);
  const { local } = app.webExtAPIs.storage;
  const shown: string[] = [];
  app.globalLogic.events.listen((event) => {
    if (event.type === "showError" && event.errorCategory === "red")
      shown.push(event.message);
  });
  return {
    ...app,
    shown,
    write: vi.spyOn(local, "set"),
    storedTheme: async () => (await local.get("ui-theme"))["ui-theme"],
  };
}

const THEME_NOT_SAVED =
  "Could not save your theme. Your earlier theme may return at your next visit. Choose the theme again to retry.";

it("tells the user one time that the chosen theme was not stored", async () => {
  const { globalLogic, reports, shown, storedTheme, write } =
    await setupThemeSave();
  write.mockRejectedValueOnce(new Error("Storage is full") as never);

  await globalLogic.setColorThemePreference("light");

  expect(globalLogic.state.colorTheme).toBe("light");
  await expect.poll(reports).toEqual(["save-theme-preference"]);
  expect(shown).toEqual([THEME_NOT_SAVED]);

  await globalLogic.setColorThemePreference("light");

  await expect(storedTheme()).resolves.toBe("light");
  expect(reports()).toHaveLength(1);
  expect(shown).toHaveLength(1);
});

it("shows no message for a theme that a newer choice replaced", async () => {
  const { globalLogic, reports, shown, storedTheme, write } =
    await setupThemeSave();
  const older = Promise.withResolvers<void>();
  write.mockReturnValueOnce(older.promise as never);

  const olderChoice = globalLogic.setColorThemePreference("light");
  await globalLogic.setColorThemePreference("dark");
  older.reject(new Error("Storage is full"));
  await olderChoice;

  await expect.poll(reports).toEqual(["save-theme-preference"]);
  expect(shown).toEqual([]);
  await expect(storedTheme()).resolves.toBe("dark");
});

it("shows a failed save of the system theme after a toggle that stores nothing", async () => {
  const { globalLogic, shown, storedTheme, write } = await setupThemeSave({
    initialInputs: { disableSystemThemeDetection: false },
  });
  await globalLogic.setColorThemePreference("light");
  const save = Promise.withResolvers<void>();
  write.mockReturnValueOnce(save.promise as never);

  const choice = globalLogic.setColorThemePreference("system");
  await globalLogic.toggleColorTheme();
  save.reject(new Error("Storage is full"));
  await choice;

  expect(globalLogic.state.colorThemePreference).toBe("system");
  await expect(storedTheme()).resolves.toBe("light");
  expect(shown).toEqual([THEME_NOT_SAVED]);
});
