import { expect, it } from "vitest";
import {
  runOnTestServer,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { OWN_ENTRY, settle, setupReaderRoute } from "./test-read-route";

runOnTestServer();

const setupReader = (waitForImporter?: () => Promise<void>) =>
  setupReaderRoute(
    (logic, inputs) => logic.receiveInputs(inputs),
    waitForImporter,
  );

it("shows the page of the own library entry without a navigation", async () => {
  const { page, open, opened, shared } = await setupReader();
  const { logic } = await open();
  await expect
    .poll(() => logic.state.resolution, { timeout: 10_000 })
    .not.toBeNull();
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
  const { page, itemReads, open, shared } = await setupReader();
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
  expect(itemReads.flatMap(({ contentIds }) => contentIds)).not.toContain(
    "content-1",
  );
  expect(logic.state.resolution).toMatchObject({ contentId: page });
}, 30_000);

it.each([
  { link: "chat", mode: "ask" },
  { link: "note", mode: "notes" },
])(
  "reports a failed read of a $link link and opens its page after a retry",
  async ({ link, mode }) => {
    const app = await setupReader();
    const { page, open, failRequests, capturedErrors } = app;
    const item =
      link === "chat"
        ? await app.addItem({ type: "chatThread", references: [page] })
        : app.note;
    const targetContentId = await app.findEntry(app.firstUser.id, item);
    const reconnect =
      link === "chat"
        ? app.failItemReads()
        : failRequests("content_entities_relationships");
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

it.each(["library entry", "item"])(
  "opens a page after one short failure of the read of its %s",
  async (failing) => {
    const { page, open, holdNext, holdItemRead, itemReads, capturedErrors } =
      await setupReader();
    if (failing === "item") {
      holdItemRead().fail(new Error("offline"));
    }
    const entry = holdNext(OWN_ENTRY);
    const { logic } = await open(
      failing === "item" ? { targetContentId: page } : {},
    );
    await entry.reached;
    if (failing === "item") {
      await expect.poll(() => itemReads).toHaveLength(2);
    } else {
      entry.fail(new Error("offline"));
    }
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
  const app = await setupReader();
  const { page, open, holdNext, failRequests, itemReads, capturedErrors } = app;
  const reconnect = failRequests(OWN_ENTRY);
  const { logic } = await open();
  await expect.poll(() => logic.state.hasFailed).toBe(true);

  reconnect();
  const second = holdNext(OWN_ENTRY);
  logic.retry();
  await second.reached;
  expect(logic.state).toMatchObject({ hasFailed: true, isRetrying: true });
  const started = itemReads.length;
  logic.retry();
  await settle();
  expect(itemReads).toHaveLength(started);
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
  const { note, page } = await seedOwnNote({
    sql: app.sql,
    firstUser: app.secondUser,
  });
  const { rows } = await app.sql.query<{ id: string }>(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2) returning id",
    [app.firstUser.id, note],
  );
  const entry = app.holdNext(OWN_ENTRY);
  const { logic, change } = await app.open({ targetContentId: rows[0].id });
  await entry.reached;
  await app.sql.query(
    "delete from public.user_content_entities where id = $1",
    [rows[0].id],
  );
  entry.release();
  return { logic, change, note, page };
}

it("reports a failed read of a public note", async () => {
  const app = await setupReader();
  const contents = app.watch.holdEach("get-content-entities");
  const { logic, note } = await openPublicNote(app);
  // The read of the route id stopped, and the account's own read finds nothing.
  (await contents.next(1)).release();
  const publicNote = await contents.next(2);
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

it("shows the own notes after a public note led to a saved page", async () => {
  const app = await setupReader();
  const references = app.watch.holdEach(
    "get-referenced-content-for-content-id",
  );
  const { logic, change, note, page } = await openPublicNote(app);
  const read = await references.next();
  await app.saveItem(page);
  const entry = await app.findEntry(app.firstUser.id, page);
  read.release();
  await expect
    .poll(() => app.opened, { timeout: 10_000 })
    .toEqual([`/read/${entry}`]);
  expect(logic.state.resolution).toMatchObject({
    contentId: page,
    publicNoteId: note,
  });

  change({ targetContentId: entry });
  expect(logic.state.resolution).toBeNull();
  await expect
    .poll(() => logic.state.resolution, { timeout: 10_000 })
    .toMatchObject({ contentId: page, publicNoteId: undefined });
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
  await expect
    .poll(() => paths.slice(before), { timeout: 10_000 })
    .toContain(OWN_ENTRY);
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
