import { expect, it } from "vitest";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { settle, setupReaderRoute } from "./test-read-route";

runOnTestServer();

async function setupReader() {
  const app = await setupReaderRoute((logic, inputs) =>
    logic.receiveInputs(inputs),
  );
  app.answerOnServer("get-shared-resource");
  return app;
}

const MISSING_ID = "00000000-0000-4000-8000-000000000000";
type Reader = Awaited<ReturnType<typeof setupReader>>;

/** The visits that the server stored for the reader of the route. */
const readVisits = async (app: Reader) => {
  const { rows } = await app.sql.query(
    "select shared_resource_id, view_count from public.shared_resource_visits where user_id = $1",
    [app.firstUser.id],
  );
  return rows;
};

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

it.each([
  { link: "a grant", access: "granted" },
  { link: "an invite token", access: "public_link", hasToken: true },
  { link: "the entry of a link share", access: "public_link" },
] as const)(
  "opens the item of another person through $link with one visit",
  async (link) => {
    const app = await setupReader();
    const owner = app.secondUser.id;
    const page = await app.addItem({ type: "web", owner });
    const share = await app.shareItem(page, link.access);
    const { sharedResourceId } = share;
    const token = "hasToken" in link ? share.token : undefined;
    const { logic, whenResolved } = await openRoute(app, {
      targetContentId: await app.findEntry(owner, page),
      targetInviteToken: token,
      targetSharedResourceId:
        link.access === "granted" ? sharedResourceId : undefined,
    });
    await whenResolved();
    expect(logic.state.resolution).toMatchObject({
      kind: "reader",
      contentId: page,
      inviteToken: token,
      sharedResourceId,
    });
    expect(
      app.itemReads.filter(({ contentIds }) => contentIds.includes(page)),
    ).toHaveLength(1);
    expect(logic.takeOpenedEntity(page)).toMatchObject({ id: page });
    await settle();
    expect(app.opened).toEqual([]);
    expect(await readVisits(app)).toEqual([
      { shared_resource_id: sharedResourceId, view_count: 1 },
    ]);
  },
  30_000,
);

it("records one visit of a shared link that the person has saved", async () => {
  const app = await setupReader();
  const page = await app.addItem({ type: "web", owner: app.secondUser.id });
  await app.saveItem(page);
  const entry = await app.findEntry(app.firstUser.id, page);
  const { sharedResourceId: targetSharedResourceId } =
    await app.shareItem(page);
  const { logic, change, whenResolved } = await openRoute(app, {
    targetContentId: page,
    targetSharedResourceId,
  });
  await whenResolved();
  const { resolution } = logic.state;
  expect(resolution).toMatchObject({ kind: "reader", contentId: page });
  const locationSearch = `?sharedResourceId=${targetSharedResourceId}`;
  await expect
    .poll(() => app.opened, { timeout: 10_000 })
    .toEqual([`/read/${entry}${locationSearch}`]);
  change({ targetContentId: entry, targetSharedResourceId, locationSearch });
  await settle();
  expect(logic.state.resolution).toBe(resolution);
  expect(
    app.watch.calls.filter((name) => name === "get-shared-resource"),
  ).toHaveLength(1);
  expect(await readVisits(app)).toEqual([
    { shared_resource_id: targetSharedResourceId, view_count: 1 },
  ]);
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
    await whenResolved();
    expect(logic.state.resolution).toMatchObject({
      kind: "reader",
      contentId: id,
    });
    expect(logic.takeOpenedEntity(id)).toBeNull();
    await settle();
    expect(app.opened).toEqual([]);
    expect(app.capturedErrors).toMatchObject([
      { options: { context: "Resolve reader link" } },
    ]);
    expect(await readVisits(app)).toEqual([]);
  },
  30_000,
);
