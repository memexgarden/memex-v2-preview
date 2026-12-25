import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  holdCloudCalls,
  runOnTestServer,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { importUrlToLibrary } from "../utils/import-url-to-library";
import { ReadRouteLogic } from "./read-route-logic";

runOnTestServer();

type Inputs = ConstructorParameters<typeof ReadRouteLogic>[0]["initialInputs"];
const OWN_ENTRY = "user_content_entities";
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The reader route of a signed-in user with the real background, server and database. */
async function setupReader(
  waitForImporter: () => Promise<void> = async () => undefined,
) {
  const app = await setupSharedReadApp();
  const { note, page } = await seedOwnNote(app);
  const findEntry = async (userId: string, contentId = page) => {
    const { rows } = await app.sql.query<{ id: string }>(
      "select id from public.user_content_entities where user_id = $1 and content_id = $2",
      [userId, contentId],
    );
    return rows[0].id;
  };
  const entryId = await findEntry(app.firstUser.id);
  const findNoteEntry = () => findEntry(app.firstUser.id, note);
  /** Saves a chat about the page and returns its library entry. */
  const seedChat = async () => {
    const { rows } = await app.sql.query<{ id: string }>(
      "insert into public.content_entities(user_id,type,metadata) values ($1,'chatThread','{}') returning id",
      [app.firstUser.id],
    );
    await app.sql.query(
      "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
      [app.firstUser.id, rows[0].id],
    );
    await app.sql.query(
      "insert into public.content_entities_relationships(source_id,target_id) values ($1,$2)",
      [rows[0].id, page],
    );
    return findEntry(app.firstUser.id, rows[0].id);
  };
  const shared = holdCloudCalls(app.cloud, "get-shared-resource");
  const opened: string[] = [];
  const watch = watchCloudCalls(app);
  const saves = watch.holdEach("save-content-entity");
  const finishSave = async (index: number) =>
    (await saves.next(index)).release();
  /** Puts a page at a new address that the server can read. */
  const publishPage = async () => {
    const targetUrl = `https://example.com/${crypto.randomUUID()}`;
    await answerOutside({
      address: targetUrl,
      body: "<html><head><title>Memex</title></head><body><main><p>As we may think</p></main></body></html>",
    });
    return { targetKind: "externalUrl" as const, targetUrl };
  };
  /** The library entry that the account has for an address. */
  const findSavedEntry = async (userId: string, url: string) => {
    const { rows } = await app.sql.query<{ id: string }>(
      "select u.id from public.user_content_entities u join public.content_entities c on c.id = u.content_id where u.user_id = $1 and c.metadata->>'url' = $2",
      [userId, url],
    );
    return rows[0]?.id;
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
          loadImportUrlToLibrary: async () => {
            await waitForImporter();
            return { importUrlToLibrary };
          },
          initialInputs: { ...inputs, ...target },
        }),
    );
    return {
      logic,
      change: (next: Partial<Inputs>) =>
        logic.receiveInputs({ ...inputs, ...next }),
    };
  };
  return {
    ...app,
    page,
    entryId,
    findNoteEntry,
    seedChat,
    findSavedEntry,
    publishPage,
    shared,
    opened,
    watch,
    saves,
    finishSave,
    open,
  };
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
}, 30_000);

it("replaces the content id with the own library entry", async () => {
  const { page, entryId, open, opened } = await setupReader();
  await open({ targetContentId: page });
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain(entryId);
}, 30_000);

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
}, 30_000);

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
}, 30_000);

it.each([
  { link: "chat", failing: "get_content_entities", mode: "ask" },
  { link: "note", failing: "content_entities_relationships", mode: "notes" },
])(
  "reports a failed read of a $link link and opens its page after a retry",
  async ({ link, failing, mode }) => {
    const app = await setupReader();
    const { page, open, failRequests, capturedErrors } = app;
    const targetContentId = await (link === "chat"
      ? app.seedChat()
      : app.findNoteEntry());
    const reconnect = failRequests(failing);
    const { logic } = await open({ targetContentId });
    await expect.poll(() => capturedErrors).toHaveLength(1);
    await settle();
    expect(capturedErrors).toHaveLength(1);
    expect(logic.state).toEqual({
      resolution: null,
      hasFailed: true,
      isRetrying: false,
    });

    reconnect();
    logic.retry();
    await expect.poll(() => logic.state.resolution).not.toBeNull();
    expect(logic.state).toMatchObject({
      hasFailed: false,
      resolution: { kind: "reader", contentId: page, mode },
    });
    expect(capturedErrors).toHaveLength(1);
  },
  30_000,
);

it.each([OWN_ENTRY, "get_content_entities"])(
  "opens a page after one short failure (%s)",
  async (failing) => {
    const { page, open, holdNext, capturedErrors } = await setupReader();
    const read = holdNext(failing);
    const { logic } = await open();
    await read.reached;
    read.fail(new Error("offline"));
    await expect.poll(() => logic.state.resolution).not.toBeNull();
    expect(logic.state).toMatchObject({
      hasFailed: false,
      resolution: { kind: "reader", contentId: page },
    });
    expect(capturedErrors).toEqual([]);
  },
  30_000,
);

it("keeps the failure on the page while a retry runs and after it fails", async () => {
  const { page, open, holdNext, failRequests, paths, capturedErrors } =
    await setupReader();
  const reconnect = failRequests(OWN_ENTRY);
  const { logic } = await open();
  await expect.poll(() => logic.state.hasFailed).toBe(true);

  reconnect();
  const second = holdNext(OWN_ENTRY);
  logic.retry();
  await second.reached;
  expect(logic.state).toMatchObject({ hasFailed: true, isRetrying: true });
  const started = paths.length;
  logic.retry();
  await settle();
  expect(paths.slice(started)).toEqual([]);
  const reconnectAgain = failRequests(OWN_ENTRY);
  second.fail(new Error("offline"));
  await expect.poll(() => capturedErrors).toHaveLength(2);
  expect(logic.state).toMatchObject({ hasFailed: true, isRetrying: false });

  reconnectAgain();
  logic.retry();
  await expect.poll(() => logic.state.resolution).not.toBeNull();
  expect(logic.state).toMatchObject({
    hasFailed: false,
    isRetrying: false,
    resolution: { contentId: page },
  });
}, 30_000);

/**
 * Opens a saved public note of another account whose library entry goes away
 * during the first read. The reader then asks the server for the public note.
 */
async function openPublicNote(app: Awaited<ReturnType<typeof setupReader>>) {
  app.answerOnServer("get-content-entities");
  app.answerOnServer("get-referenced-content-for-content-id");
  const { note } = await seedOwnNote({
    sql: app.sql,
    firstUser: app.secondUser,
  });
  const { rows } = await app.sql.query<{ id: string }>(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2) returning id",
    [app.firstUser.id, note],
  );
  const entry = app.holdNext(OWN_ENTRY);
  const { logic } = await app.open({ targetContentId: rows[0].id });
  await entry.reached;
  await app.sql.query(
    "delete from public.user_content_entities where id = $1",
    [rows[0].id],
  );
  entry.release();
  return { logic, note };
}

it("reports a failed read of a public note", async () => {
  const app = await setupReader();
  const contents = app.watch.holdEach("get-content-entities");
  const { logic, note } = await openPublicNote(app);
  const publicNote = await contents.next();
  expect(publicNote.input).toMatchObject({ publicNoteId: note });
  publicNote.fail(new Error("offline"));
  await expect.poll(() => app.capturedErrors).toHaveLength(1);
  expect(app.capturedErrors[0]).toMatchObject({
    error: { message: "offline" },
  });
  expect(logic.state).toEqual({
    resolution: null,
    hasFailed: true,
    isRetrying: false,
  });
}, 30_000);

it("stops the read of the content behind a note when the route closes", async () => {
  const app = await setupReader();
  const references = app.watch.holdEach(
    "get-referenced-content-for-content-id",
  );
  const { logic } = await openPublicNote(app);
  const read = await references.next();
  expect(read.signal?.aborted).toBe(false);
  await logic.cleanup();
  await expect.poll(() => read.signal?.aborted).toBe(true);
  await settle();
  expect(app.capturedErrors).toEqual([]);
}, 30_000);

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
}, 30_000);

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
  const app = await setupReader();
  const { open, opened, saves, finishSave, paths, capturedErrors } = app;
  const target = await app.publishPage();
  const { change } = await open(target);
  await saves.next();
  const newer = await app.publishPage();
  change(newer);
  await saves.next(1);
  const before = paths.length;
  await finishSave(0);
  // The older import still looks up its library entry.
  await expect.poll(() => paths.slice(before)).toContain(OWN_ENTRY);
  await settle();
  expect(opened).toEqual([]);

  await finishSave(1);
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain(
    await app.findSavedEntry(app.firstUser.id, newer.targetUrl),
  );
  expect(
    await app.findSavedEntry(app.firstUser.id, target.targetUrl),
  ).toBeDefined();
  expect(saves.requests).toHaveLength(2);
  expect(capturedErrors).toEqual([]);
}, 30_000);

it("does not save the page for the next account twice when the first import starts late", async () => {
  const importer = Promise.withResolvers<void>();
  const app = await setupReader(() => importer.promise);
  const target = await app.publishPage();
  const { change } = await app.open(target);
  await app.switchTo(app.second);
  change({ ...target, currentUserId: app.secondUser.id });
  importer.resolve();
  await app.finishSave(0);
  await expect.poll(() => app.opened).toHaveLength(1);
  await settle();
  expect(app.saves.requests).toHaveLength(1);
  expect(app.capturedErrors).toEqual([]);
}, 30_000);

it("opens the entry of the next account after an import of the first account", async () => {
  const app = await setupReader();
  const { open, opened, saves, finishSave, paths } = app;
  const target = await app.publishPage();
  const { change } = await open(target);
  await saves.next();
  await app.switchTo(app.second);
  change({ ...target, currentUserId: app.secondUser.id });
  await saves.next(1);
  await finishSave(0);
  await settle();
  expect(opened).toEqual([]);
  expect(app.capturedErrors).toEqual([]);

  await finishSave(1);
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain(
    await app.findSavedEntry(app.secondUser.id, target.targetUrl),
  );
}, 30_000);

it("starts no import after a sign-out, and imports for the next account", async () => {
  const app = await setupReader();
  const { open, opened, saves, finishSave } = app;
  const target = await app.publishPage();
  const { change } = await open(target);
  await saves.next();
  change({ ...target, currentUserId: undefined });
  await finishSave(0);
  await settle();
  expect(saves.requests).toHaveLength(1);
  expect(opened).toEqual([]);

  await app.switchTo(app.second);
  change({ ...target, currentUserId: app.secondUser.id });
  await finishSave(1);
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain(
    await app.findSavedEntry(app.secondUser.id, target.targetUrl),
  );
}, 30_000);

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
}, 30_000);

it.each([{ closed: false }, { closed: true }])(
  "reports a link that cannot be resolved only while the route is open, route closed: $closed",
  async ({ closed }) => {
    const { open, shared, capturedErrors } = await setupReader();
    const { logic } = await open({
      targetContentId: crypto.randomUUID(),
      targetInviteToken: "token-1",
    });
    const visit = await shared.next();
    if (closed) await logic.cleanup();
    visit.reply.reject(new Error("offline"));
    if (!closed) await expect.poll(() => logic.state.resolution).not.toBeNull();
    await settle();
    expect(capturedErrors).toMatchObject(
      closed ? [] : [{ options: { context: "Resolve reader link" } }],
    );
  },
  30_000,
);

it("reports a failed import once after the route closes", async () => {
  const { open, opened, saves, capturedErrors, publishPage } =
    await setupReader();
  const { logic } = await open(await publishPage());
  const save = await saves.next();
  await logic.cleanup();
  save.fail(new Error("offline"));
  await expect.poll(() => capturedErrors).toHaveLength(1);
  await settle();
  expect(capturedErrors).toHaveLength(1);
  expect(opened).toEqual([]);
}, 30_000);
