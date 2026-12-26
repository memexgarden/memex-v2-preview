import { expect, it } from "vitest";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { settle, setupReaderRoute } from "./test-read-route";

runOnTestServer();

const setupReader = () =>
  setupReaderRoute((logic, inputs) => logic.receiveInputs(inputs));

const MISSING_ID = "00000000-0000-4000-8000-000000000000";
type Reader = Awaited<ReturnType<typeof setupReader>>;

async function openRoute(app: Reader, target: Parameters<Reader["open"]>[0]) {
  const reader = await app.open(target);
  const whenResolved = () =>
    expect
      .poll(() => reader.logic.state.resolution, { timeout: 10_000 })
      .not.toBeNull();
  return { ...reader, whenResolved };
}

it("keeps the highlight of a note when the address changes to the page's entry", async () => {
  const app = await setupReader();
  const selector = await app.addItem({
    type: "selector",
    metadata: { quote: "As we may think", target_id: app.page },
    references: [app.page],
    inLibrary: false,
  });
  const note = await app.addItem({
    type: "annotation",
    metadata: { content: { type: "doc", content: [] } },
    references: [selector],
  });
  const { logic, change, whenResolved } = await openRoute(app, {
    targetContentId: note,
  });
  await whenResolved();
  const jump = {
    kind: "reader",
    contentId: app.page,
    selectorId: selector,
    mode: "notes",
  };
  expect(logic.state.resolution).toMatchObject(jump);
  // The viewer still needs the page itself.
  expect(logic.takeOpenedEntity(app.page)).toBeNull();
  await expect.poll(() => app.opened).toEqual([`/read/${app.entryId}`]);
  change({ targetContentId: app.entryId });
  await settle();
  expect(logic.state.resolution).toMatchObject(jump);
}, 30_000);

it("opens the page that a note points to", async () => {
  const app = await setupReader();
  const { logic, whenResolved } = await openRoute(app, {
    targetContentId: app.note,
  });
  await whenResolved();
  expect(logic.state.resolution).toMatchObject({
    kind: "reader",
    contentId: app.page,
  });
  expect(logic.state.resolution).not.toHaveProperty("selectorId");
  await expect.poll(() => app.opened).toEqual([`/read/${app.entryId}`]);
}, 30_000);

it("opens a chat about one item beside that item", async () => {
  const app = await setupReader();
  const thread = await app.addItem({
    type: "chatThread",
    references: [app.page],
  });
  const { logic, change, whenResolved } = await openRoute(app, {
    targetContentId: thread,
  });
  await whenResolved();
  const beside = { kind: "reader", contentId: app.page, mode: "ask" };
  expect(logic.state.resolution).toMatchObject(beside);
  await expect
    .poll(() => app.opened)
    .toEqual([`/read/${app.entryId}?mode=ask`]);
  const { resolution } = logic.state;
  change({
    targetContentId: app.entryId,
    targetMode: "ask",
    locationSearch: "?mode=ask",
  });
  expect(logic.state.resolution).toBe(resolution);
}, 30_000);

it("opens a chat about several items on its own", async () => {
  const app = await setupReader();
  const other = await app.addItem({ type: "web" });
  const thread = await app.addItem({
    type: "chatThread",
    references: [app.page, other],
  });
  const { logic, whenResolved } = await openRoute(app, {
    targetContentId: thread,
  });
  await whenResolved();
  expect(logic.state.resolution).toEqual({
    kind: "ask",
    threadContentEntityId: thread,
  });
  await settle();
  expect(app.opened).toEqual([]);
}, 30_000);

it("resolves again when only the mode changes", async () => {
  const app = await setupReader();
  const { logic, change, whenResolved } = await openRoute(app, {});
  await whenResolved();
  change({ targetMode: "summary", locationSearch: "?mode=summary" });
  expect(logic.state.resolution).toBeNull();
  await whenResolved();
  expect(logic.state.resolution).toMatchObject({
    contentId: app.page,
    mode: "summary",
  });
}, 30_000);

it.each([{ link: "a grant" }, { link: "an invite token" }])(
  "opens the item of another person through $link with one visit",
  async ({ link }) => {
    const app = await setupReader();
    const owner = app.secondUser.id;
    const page = await app.addItem({ type: "web", owner });
    const entry = await app.findEntry(owner, page);
    const token = link === "a grant" ? undefined : crypto.randomUUID();
    const sharedResourceId = await app.shareItem(page, token);
    const { logic, whenResolved } = await openRoute(app, {
      targetContentId: entry,
      targetInviteToken: token,
    });
    const visit = await app.shared.next();
    expect(visit.input).toEqual(token ? { token } : { libraryEntryId: entry });
    visit.reply.resolve({
      resourceType: "library_entry",
      contentType: "web",
      libraryEntryId: entry,
      contentId: page,
      sharedResourceId,
    });
    await whenResolved();
    expect(logic.state.resolution).toMatchObject({
      kind: "reader",
      contentId: page,
      inviteToken: token,
      sharedResourceId,
    });
    // One read before the visit finds nothing, and one after it the item.
    expect(
      app.itemReads.filter(({ contentIds }) => contentIds.includes(page)),
    ).toHaveLength(1);
    expect(logic.takeOpenedEntity(page)).toMatchObject({ id: page });
    await settle();
    expect(app.opened).toEqual([]);
    expect(app.shared.calls).toHaveLength(1);
  },
  30_000,
);

it("shows the own notes after a public note led to a saved page", async () => {
  const app = await setupReader();
  const owner = app.secondUser.id;
  const note = await app.addItem({
    type: "annotation",
    metadata: { content: { type: "doc", content: [] } },
    references: [app.page],
    owner,
  });
  await app.sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
    [owner, app.page],
  );
  const { logic, change, whenResolved } = await openRoute(app, {
    targetContentId: note,
  });
  (await app.shared.next()).reply.resolve({
    resourceType: "library_entry",
    contentType: "annotation",
    libraryEntryId: note,
    contentId: note,
  });
  await whenResolved();
  expect(logic.state.resolution).toMatchObject({
    contentId: app.page,
    publicNoteId: note,
  });
  await expect.poll(() => app.opened).toEqual([`/read/${app.entryId}`]);
  change({ targetContentId: app.entryId });
  expect(logic.state.resolution).toBeNull();
  await whenResolved();
  expect(logic.state.resolution).toMatchObject({ contentId: app.page });
  expect(logic.state.resolution).toMatchObject({ publicNoteId: undefined });
}, 30_000);

it("records one visit of a shared link that the person has saved", async () => {
  const app = await setupReader();
  await app.sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
    [app.secondUser.id, app.page],
  );
  const sharedResourceId = await app.shareItem(app.page);
  const { logic, change, whenResolved } = await openRoute(app, {
    targetContentId: app.page,
    targetSharedResourceId: sharedResourceId,
  });
  (await app.shared.next()).reply.resolve({
    resourceType: "library_entry",
    contentType: "web",
    libraryEntryId: "shared-entry",
    contentId: app.page,
    sharedResourceId,
  });
  await whenResolved();
  const { resolution } = logic.state;
  await expect
    .poll(() => app.opened)
    .toEqual([`/read/${app.entryId}?sharedResourceId=${sharedResourceId}`]);
  change({
    targetContentId: app.entryId,
    targetSharedResourceId: sharedResourceId,
    locationSearch: `?sharedResourceId=${sharedResourceId}`,
  });
  await settle();
  expect(logic.state.resolution).toBe(resolution);
  expect(app.shared.calls).toHaveLength(1);
}, 30_000);

it.each([{ item: "deleted" }, { item: "not saved" }])(
  "lets the viewer say why it cannot open an item that is $item",
  async ({ item }) => {
    const app = await setupReader();
    const id =
      item === "deleted"
        ? MISSING_ID
        : await app.addItem({ type: "web", inLibrary: false });
    const { logic, whenResolved } = await openRoute(app, {
      targetContentId: id,
    });
    (await app.shared.next()).reply.reject(new Error("Not found"));
    await whenResolved();
    expect(logic.state.resolution).toMatchObject({
      kind: "reader",
      contentId: id,
    });
    expect(logic.takeOpenedEntity(id)).toBeNull();
    await settle();
    expect(app.opened).toEqual([]);
  },
  30_000,
);
