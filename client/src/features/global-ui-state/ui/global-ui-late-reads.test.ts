import { expect, it, vi } from "vitest";
import { AuthCurrentUserCacheStorage } from "@/features/auth/storage/auth-current-user-cache-storage";
import {
  buildSavedPage,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

const ENTITIES = "get_content_entities";
const BOOT_BUNDLE = "memex_get_current_user_boot_bundle";

/** A loaded global UI with a page of the first user in the database. */
async function setup() {
  const app = await setupSharedReadApp();
  const { globalLogic, modules } = app;
  await globalLogic.refreshGlobalState();
  const { page, externalId } = await seedOwnNote(app);
  const updatedIds: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "entityUpdated") updatedIds.push(event.entity.id);
  });
  return {
    ...app,
    page,
    updatedIds,
    showPage: (title: string) =>
      globalLogic.addContentEntitiesToCache([
        { ...buildSavedPage(page, externalId), title } as never,
      ]),
    title: () => {
      const entity = globalLogic.state.contentEntities[page];
      return entity && "title" in entity ? entity.title : undefined;
    },
    changeByAgent: (contentId = page) =>
      modules.aiExecutions.events.emitDetached({
        type: "executionEvent",
        event: {
          id: `event-${contentId}`,
          executionId: "execution-1",
          type: "source_effect",
          effect: { contentEntityIds: [contentId] },
        },
      } as never),
    signInSecondUser: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

it("does not show an agent change of an earlier account", async () => {
  const app = await setup();
  const read = app.holdNext(ENTITIES);
  app.changeByAgent();
  await read.reached;

  await app.signInSecondUser();
  read.release();
  // The change of the next account arrives after the held answer.
  const next = await seedOwnNote({ sql: app.sql, firstUser: app.secondUser });
  app.changeByAgent(next.page);

  await expect.poll(() => app.updatedIds).toEqual([next.page]);
  expect(app.globalLogic.state.contentEntities).not.toHaveProperty(app.page);
});

it("reads an agent change again after a failed read", async () => {
  const app = await setup();
  const read = app.holdNext(ENTITIES);
  app.changeByAgent();
  await read.reached;
  read.fail(new Error("Connection closed"));
  await expect.poll(() => app.capturedErrors.length).toBe(1);

  app.changeByAgent();

  await expect.poll(() => app.updatedIds).toEqual([app.page]);
});

it("keeps the page of the next account when a refresh of the earlier account ends", async () => {
  const app = await setup();
  app.showPage("First account");
  const read = app.holdNext(ENTITIES);
  const refresh = app.globalLogic.refreshContentEntities([app.page]);
  await read.reached;

  await app.signInSecondUser();
  app.showPage("Second account");
  read.release();
  await refresh;

  expect(app.title()).toBe("Second account");
  expect(app.updatedIds).toEqual([]);
});

it("ends a refresh of content without an error when the Logic closes", async () => {
  const app = await setup();
  app.showPage("First account");
  const read = app.holdNext(ENTITIES);
  const refresh = app.globalLogic.refreshContentEntities([app.page]);
  await read.reached;

  await app.globalLogic.cleanup();

  await expect(refresh).resolves.toBeUndefined();
});

it("reports a failed load after a changed session one time", async () => {
  const app = await setup();
  // The server does not answer, and this device has a profile of the second
  // user without settings.
  const profile = app.holdNext(BOOT_BUNDLE);
  void profile.reached.then(() => profile.fail(new Error("Unavailable")));
  app.cloud.setMockResponse("get-current-user-settings", async () => {
    throw new Error("Unavailable");
  });
  const user = { ...app.secondUser, settings: undefined };
  await new AuthCurrentUserCacheStorage({
    storage: app.webExtAPIs.storage.local,
  } as never).set({ user });
  await app.switchTo(app.second);
  app.modules.auth.events.emitDetached({
    type: "authStateChanged",
    user,
    hasAuthSession: true,
  });

  const reports = () =>
    app.capturedErrors.flatMap((event) =>
      event.type === "captureError" ? [event.options?.context] : [],
    );
  // Separate requests fail here, so their reports have no fixed order.
  await expect
    .poll(() => reports().sort())
    .toEqual([
      "global-ui-state:auth-change",
      "global-ui-state:boot-bundle",
      "refresh-user-settings-ai-provider-connections",
    ]);
  expect(app.globalLogic.state.loadState).toBe("error");
});

it("keeps a theme that the person chooses during a read of the stored one", async () => {
  const app = await setup();
  const { globalLogic } = app;
  await globalLogic.setColorThemePreference("dark");
  globalLogic.receiveInputs({ skipStoredThemePreferenceRead: false } as never);
  // The browser storage answers with the earlier theme, but late.
  const { local } = app.webExtAPIs.storage;
  const read = local.get.bind(local);
  const reached = Promise.withResolvers<unknown>();
  const answer = Promise.withResolvers<void>();
  const readLate = async (key: string) => {
    const stored = await read(key);
    if (key === "ui-theme") {
      reached.resolve(stored);
      await answer.promise;
    }
    return stored;
  };
  vi.spyOn(local, "get").mockImplementation(readLate as never);
  const load = globalLogic.refreshGlobalState({ force: true });
  await expect(reached.promise).resolves.toEqual({ "ui-theme": "dark" });

  await globalLogic.setColorThemePreference("light");
  answer.resolve();
  await load;

  expect(globalLogic.state.colorTheme).toBe("light");
  expect(globalLogic.state.colorThemePreference).toBe("light");
});

it("loads one time after a close that dropped a queued refresh", async () => {
  const app = await setupSharedReadApp();
  const { globalLogic } = app;
  const bundle = app.holdNext(BOOT_BUNDLE);
  const load = globalLogic.refreshGlobalState();
  await bundle.reached;
  await globalLogic.refreshGlobalState({ force: true });

  await globalLogic.cleanup();
  bundle.release();
  await load;
  await globalLogic.initialize();
  const loadStates: string[] = [];
  globalLogic.subscribe(() => {
    const { loadState } = globalLogic.state;
    if (loadStates.at(-1) !== loadState) loadStates.push(loadState);
  });
  await globalLogic.refreshGlobalState();

  expect(loadStates).toEqual(["running", "success"]);
});
