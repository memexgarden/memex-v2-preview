import { expect, it } from "vitest";
import {
  buildSavedPage,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

const ENTITIES = "get_content_entities";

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
