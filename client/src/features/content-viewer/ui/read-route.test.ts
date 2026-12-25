import { expect, it } from "vitest";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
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
