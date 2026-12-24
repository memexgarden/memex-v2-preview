import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { importUrlToLibrary } from "../utils/import-url-to-library";
import { ReadRouteLogic } from "./read-route-logic";

type Inputs = ConstructorParameters<typeof ReadRouteLogic>[0]["initialInputs"];
const OWN_ENTRY = "user_content_entities";
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The reader route of a signed-in user with the real background and database. Only the cloud service gives test answers. */
async function setupReader() {
  const app = await setupSharedReadApp();
  const { page } = await seedOwnNote(app);
  const { rows } = await app.sql.query<{ id: string }>(
    "select id from public.user_content_entities where content_id = $1",
    [page],
  );
  const entryId = rows[0].id;
  const shared = holdCloudCalls(app.cloud, "get-shared-resource");
  const opened: string[] = [];
  const saves = holdCloudCalls<{ data: { url: string } }>(
    app.cloud,
    "save-content-entity",
  );
  /** The server stores the page of a save request and answers with it. */
  const finishSave = async (index: number, user = app.firstUser) => {
    const { input, reply } = await saves.next(index);
    const saved = await app.sql.query<{ id: string }>(
      "insert into public.content_entities (type, external_id, metadata) values ('web', $1, $2::jsonb) returning id, type",
      [crypto.randomUUID(), JSON.stringify(input.data)],
    );
    const entries = await app.sql.query<{ id: string }>(
      "insert into public.user_content_entities (user_id, content_id) values ($1, $2) returning id",
      [user.id, saved.rows[0].id],
    );
    const entity = {
      ...input.data,
      ...saved.rows[0],
      created_at: 1,
      updated_at: 1,
    };
    reply.resolve({ entity, entities: [entity], isNew: true });
    return entries.rows[0].id;
  };
  const inputs: Inputs = {
    targetKind: "content",
    targetContentId: entryId,
    targetUrl: undefined,
    targetMode: "notes",
    targetInviteToken: undefined,
    targetSharedResourceId: undefined,
    pageInteractions: app.bgModules.pageInteractions,
    search: app.bgModules.search,
    currentUserId: app.firstUser.id,
    locationSearch: "",
    navigate: (to: unknown) => void opened.push(String(to)),
  };
  const open = async (target: Partial<Inputs> = {}) => {
    const { logic } = await setupLogicTest(
      {},
      () =>
        new ReadRouteLogic({
          errorHandling: app.bgModules.errorHandling,
          hostQueryParams: [],
          loadImportUrlToLibrary: async () => ({ importUrlToLibrary }),
          initialInputs: { ...inputs, ...target },
        }),
    );
    return {
      logic,
      change: (next: Partial<Inputs>) =>
        logic.receiveInputs({ ...inputs, ...next }),
    };
  };
  return { ...app, page, entryId, shared, opened, saves, finishSave, open };
}

it("shows the page of the own library entry without a navigation", async () => {
  const { page, open, opened, shared } = await setupReader();
  const { logic } = await open();
  await expect.poll(() => logic.state.resolution).not.toBeNull();
  await settle();
  expect(logic.state.resolution).toMatchObject({
    kind: "reader",
    contentId: page,
  });
  expect(opened).toEqual([]);
  expect(shared.calls).toEqual([]);
});

it("replaces the content id with the own library entry", async () => {
  const { page, entryId, open, opened } = await setupReader();
  await open({ targetContentId: page });
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain(entryId);
});

it("starts no later read after the route closes", async () => {
  const { open, paths, holdNext, shared } = await setupReader();
  const read = holdNext(OWN_ENTRY);
  const { logic } = await open();
  await read.reached;
  const before = paths.length;
  await logic.cleanup();
  read.release();
  await settle();
  expect(paths.slice(before)).toEqual([]);
  expect(shared.calls).toEqual([]);
  expect(logic.state.resolution).toBeNull();
});

it("finishes a started shared read, because it records a visit, and starts no later read", async () => {
  const { page, cloud, open, shared } = await setupReader();
  const contents = holdCloudCalls(cloud, "get-content-entities");
  const { logic, change } = await open({
    targetContentId: "entry-1",
    targetInviteToken: "token-1",
  });
  const visit = await shared.next();
  change({});
  await expect.poll(() => logic.state.resolution).not.toBeNull();
  visit.reply.resolve({
    resourceType: "library_entry",
    contentType: "web",
    libraryEntryId: "entry-1",
    contentId: "content-1",
    sharedResourceId: "shared-1",
  });
  await settle();
  expect(visit.input).toEqual({ token: "token-1" });
  expect(contents.calls).toEqual([]);
  expect(logic.state.resolution).toMatchObject({ contentId: page });
});

it("does not show the page of one account to the next account", async () => {
  const { page, second, secondUser, open, switchTo, holdNext, shared } =
    await setupReader();
  const read = holdNext(OWN_ENTRY);
  const { logic, change } = await open();
  await read.reached;
  await switchTo(second);
  change({ currentUserId: secondUser.id });
  const visit = await shared.next();
  read.release();
  await settle();
  expect(logic.state.resolution).toBeNull();
  visit.reply.reject(new Error("Shared resource not found"));
  await expect.poll(() => logic.state.resolution).not.toBeNull();
  expect(logic.state.resolution).not.toMatchObject({ contentId: page });
});

it.each([{ closed: false }, { closed: true }])(
  "reports a failed entry lookup only while the route is open, route closed: $closed",
  async ({ closed }) => {
    const { page, open, opened, holdNext, capturedErrors } =
      await setupReader();
    const { logic } = await open({ targetKind: "externalUrl" });
    const read = holdNext(OWN_ENTRY);
    logic.handleSavedContentEntityId(page);
    await read.reached;
    if (closed) await logic.cleanup();
    read.fail(new Error("offline"));
    if (!closed) await expect.poll(() => capturedErrors).toHaveLength(1);
    await settle();
    expect(capturedErrors).toHaveLength(closed ? 0 : 1);
    expect(opened).toEqual([]);
  },
);

it("finishes an import after the route changes and opens only the newer page", async () => {
  const { open, opened, saves, finishSave, paths, capturedErrors } =
    await setupReader();
  const target = {
    targetKind: "externalUrl" as const,
    targetUrl: "https://example.com/a",
  };
  const { change } = await open(target);
  await saves.next();
  change({ ...target, targetUrl: "https://example.com/b" });
  await saves.next(1);
  const before = paths.length;
  await finishSave(0);
  // The older import still looks up its library entry.
  await expect.poll(() => paths.slice(before)).toContain(OWN_ENTRY);
  await settle();
  expect(opened).toEqual([]);

  const newerEntryId = await finishSave(1);
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain(newerEntryId);
  expect(saves.calls.map(({ input }) => input.data.url)).toEqual([
    "https://example.com/a",
    "https://example.com/b",
  ]);
  expect(capturedErrors).toEqual([]);
});

it("opens the entry of the next account after an import of the first account", async () => {
  const app = await setupReader();
  const { open, opened, saves, finishSave, paths } = app;
  const target = {
    targetKind: "externalUrl" as const,
    targetUrl: "https://example.com/a",
  };
  const { change } = await open(target);
  await saves.next();
  await app.switchTo(app.second);
  change({ ...target, currentUserId: app.secondUser.id });
  await saves.next(1);
  const before = paths.length;
  await finishSave(0);
  await expect.poll(() => paths.slice(before)).toContain(OWN_ENTRY);
  await settle();
  expect(opened).toEqual([]);

  const nextEntryId = await finishSave(1, app.secondUser);
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain(nextEntryId);
});

it("starts no import and opens no entry after a sign-out", async () => {
  const { open, opened, saves, finishSave } = await setupReader();
  const target = {
    targetKind: "externalUrl" as const,
    targetUrl: "https://example.com/a",
  };
  const { change } = await open(target);
  await saves.next();
  change({ ...target, currentUserId: undefined });
  await finishSave(0);
  await settle();
  expect(saves.calls).toHaveLength(1);
  expect(opened).toEqual([]);
});

it("does not record a second visit when the session of a shared link loads", async () => {
  const { firstUser, open, shared } = await setupReader();
  const target = {
    targetContentId: "entry-1",
    targetInviteToken: "token-1",
  };
  const { change } = await open({ ...target, currentUserId: undefined });
  await shared.next();
  change({ ...target, currentUserId: firstUser.id });
  await settle();
  expect(shared.calls).toHaveLength(1);
});

it("reports a failed import once after the route closes", async () => {
  const { open, opened, saves, capturedErrors } = await setupReader();
  const { logic } = await open({
    targetKind: "externalUrl",
    targetUrl: "https://example.com/a",
  });
  const save = await saves.next();
  await logic.cleanup();
  save.reply.reject(new Error("offline"));
  await expect.poll(() => capturedErrors).toHaveLength(1);
  await settle();
  expect(capturedErrors).toHaveLength(1);
  expect(opened).toEqual([]);
});
