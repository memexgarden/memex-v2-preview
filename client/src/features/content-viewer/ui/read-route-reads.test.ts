import { describe, expect, it } from "vitest";
import { LANDING_DEMO_DEFAULT_SLUG } from "@app/common/features/demo-mode/types";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { OWN_ENTRY, settle, setupReaderRoute } from "./test-read-route";

runOnTestServer();

async function setupReader() {
  const app = await setupReaderRoute((logic, inputs) =>
    logic.receiveInputs(inputs),
  );
  app.answerOnServer("get-shared-resource");
  return app;
}

/** The reads of the item and its tags without HTML. */
const PLAIN_ITEM_READS = [
  "get_content_entities",
  "get_accessible_content_entity_tags",
];
type Reader = Awaited<ReturnType<typeof setupReader>>;
type OpenReader = Awaited<ReturnType<Reader["open"]>>;

const whenResolved = ({ logic }: OpenReader) =>
  expect.poll(() => logic.state.resolution, { timeout: 10_000 }).not.toBeNull();
const whenOpened = (app: Reader) =>
  expect.poll(() => app.opened, { timeout: 10_000 }).toHaveLength(1);
/** The router gives the route the address that the Logic opened. */
function followNavigation(app: Reader, reader: OpenReader, extra = {}) {
  const url = new URL(app.opened.at(-1)!, "https://memex.garden");
  const query = (key: string) => url.searchParams.get(key) ?? undefined;
  reader.change({
    targetContentId: url.pathname.split("/").at(-1),
    targetMode: (query("mode") ?? "notes") as "notes" | "ask",
    targetInviteToken: query("invite"),
    targetSharedResourceId: query("sharedResourceId"),
    locationSearch: url.search,
    navigate: (to: unknown) => void app.opened.push(String(to)),
    ...extra,
  });
}

describe("the reads of one opening", () => {
  it.each([
    { type: "web", shared: false },
    { type: "substack", shared: false },
    { type: "youtube", shared: true },
    { type: "pdf", shared: true },
  ])(
    "reads a saved $type item once and gives it to the viewer",
    async ({ type, shared }) => {
      const app = await setupReader();
      const id = await app.addItem({ type, shared });
      const { rows: tags } = await app.sql.query<{ id: string }>(
        "insert into public.user_tags(user_id,name,normalized_name) values ($1,'Reading','reading') returning id",
        [app.firstUser.id],
      );
      // Changes just before the opening must show.
      await app.sql.query(
        "update public.content_entities set metadata = jsonb_set(metadata,'{title}','\"As we may think\"') where id = $1",
        [id],
      );
      await app.sql.query(
        "insert into public.user_content_entity_tags(user_library_id,tag_id,user_id,content_entity_id) values ($1,$2,$3,$4)",
        [
          await app.findEntry(app.firstUser.id, id),
          tags[0].id,
          app.firstUser.id,
          id,
        ],
      );
      const before = app.paths.length;
      const reader = await app.open({ targetContentId: id });
      await whenResolved(reader);
      const { resolution } = reader.logic.state;
      await whenOpened(app);
      expect(app.opened[0]).toBe(
        `/read/${await app.findEntry(app.firstUser.id, id)}`,
      );
      followNavigation(app, reader);
      await settle();

      expect(reader.logic.state.resolution).toBe(resolution);
      expect(resolution).toMatchObject({ kind: "reader", contentId: id });
      expect(app.itemReads).toHaveLength(1);
      expect(app.itemReads[0]).toMatchObject({ includeHtml: true });
      const reads = app.paths.slice(before);
      for (const read of PLAIN_ITEM_READS) expect(reads).not.toContain(read);
      expect(app.opened).toHaveLength(1);
      expect(reader.logic.takeOpenedEntity(id)).toMatchObject({
        id,
        title: "As we may think",
        tag_ids: [tags[0].id],
      });
      // A later load needs the current item.
      expect(reader.logic.takeOpenedEntity(id)).toBeNull();
    },
    30_000,
  );

  it("looks up the library entry of a copied link once", async () => {
    const app = await setupReader();
    const before = app.paths.length;
    const reader = await app.open();
    await whenResolved(reader);
    // A panel can change the query of the open reader.
    reader.change({ locationSearch: "?openSidebar=true" });
    await settle();

    const reads = app.paths.slice(before);
    expect(reads.filter((read) => read === OWN_ENTRY)).toHaveLength(1);
    for (const read of PLAIN_ITEM_READS) expect(reads).not.toContain(read);
    expect(
      app.itemReads.filter(({ contentIds }) => contentIds.includes(app.page)),
    ).toHaveLength(1);
    expect(reader.logic.takeOpenedEntity(app.page)).toMatchObject({
      id: app.page,
    });
    expect(app.opened).toEqual([]);
  }, 30_000);

  it("reads no HTML for the landing demo", async () => {
    const app = await setupReader();
    const before = app.paths.length;
    const reader = await app.open({
      targetContentId: app.page,
      locationSearch: `?demo=${LANDING_DEMO_DEFAULT_SLUG}`,
    });
    await whenResolved(reader);

    expect(app.itemReads).toEqual([]);
    expect(
      app.paths.slice(before).filter((read) => read === PLAIN_ITEM_READS[0]),
    ).toHaveLength(1);
    expect(reader.logic.takeOpenedEntity(app.page)).not.toBeNull();
  }, 30_000);

  it("shows the item while the library entry lookup still runs, and reports its failure", async () => {
    const app = await setupReader();
    app.failRequests(OWN_ENTRY);
    const reader = await app.open({ targetContentId: app.page });
    await whenResolved(reader);

    expect(reader.logic.state.resolution).toMatchObject({
      kind: "reader",
      contentId: app.page,
    });
    await expect.poll(() => app.capturedErrors).toHaveLength(1);
    expect(app.opened).toEqual([]);
  }, 30_000);

  it("gives the viewer the item of a retry after the connection dropped", async () => {
    const app = await setupReader();
    const reconnectEntries = app.failRequests(OWN_ENTRY);
    const reconnectItems = app.failItemReads();
    const reader = await app.open({ targetContentId: app.page });
    await expect
      .poll(() => reader.logic.state.hasFailed, { timeout: 10_000 })
      .toBe(true);
    expect(reader.logic.takeOpenedEntity(app.page)).toBeNull();

    reconnectEntries();
    reconnectItems();
    const before = app.itemReads.length;
    reader.logic.retry();
    await whenResolved(reader);
    await whenOpened(app);
    followNavigation(app, reader);
    await settle();
    expect(app.itemReads.slice(before)).toHaveLength(1);
    expect(reader.logic.takeOpenedEntity(app.page)).toMatchObject({
      id: app.page,
    });
  }, 30_000);

  it("reports why a read failed when the other one finds nothing", async () => {
    const app = await setupReader();
    app.failItemReads();
    const reader = await app.open({ targetContentId: app.page });
    await expect
      .poll(() => reader.logic.state.hasFailed, { timeout: 10_000 })
      .toBe(true);
    expect(app.capturedErrors).toMatchObject([
      { error: { message: "Failed to fetch" } },
    ]);
  }, 30_000);

  it("stops the read when the reader closes", async () => {
    const app = await setupReader();
    app.holdItemRead();
    const { logic } = await app.open({ targetContentId: app.page });
    await expect.poll(() => app.itemReads).toHaveLength(1);
    await logic.cleanup();

    await expect.poll(() => app.itemReads[0].signal?.aborted).toBe(true);
    expect(logic.state.resolution).toBeNull();
    expect(app.capturedErrors).toEqual([]);
  }, 30_000);
});

describe("another account or another item", () => {
  it.each([{ next: "second" }, { next: "nobody" }])(
    "resolves again when the account changes with the address, next: $next",
    async ({ next }) => {
      const app = await setupReader();
      const reader = await app.open({ targetContentId: app.page });
      await whenOpened(app);
      await app.switchTo(app.second);
      followNavigation(app, reader, {
        currentUserId: next === "second" ? app.secondUser.id : undefined,
      });

      expect(reader.logic.state.resolution).toBeNull();
      expect(reader.logic.takeOpenedEntity(app.page)).toBeNull();
      await whenResolved(reader);
      expect(reader.logic.state.resolution).not.toMatchObject({
        contentId: app.page,
      });
    },
    30_000,
  );

  it("shows only the newer item after a fast navigation", async () => {
    const app = await setupReader();
    const newer = await app.addItem({ type: "web" });
    const older = app.holdItemRead();
    const reader = await app.open({ targetContentId: app.page });
    await expect.poll(() => app.itemReads).toHaveLength(1);
    reader.change({ targetContentId: newer });
    await whenResolved(reader);
    older.release();
    await settle();

    expect(reader.logic.state.resolution).toMatchObject({ contentId: newer });
    expect(reader.logic.takeOpenedEntity(newer)).toMatchObject({ id: newer });
    await whenOpened(app);
    expect(app.opened[0]).toContain(
      await app.findEntry(app.firstUser.id, newer),
    );
  }, 30_000);

  it("resolves an address that names another item after its own entry", async () => {
    const app = await setupReader();
    const other = await app.addItem({ type: "web" });
    const reader = await app.open({ targetContentId: app.page });
    await whenOpened(app);
    followNavigation(app, reader);
    reader.change({ targetContentId: other });

    expect(reader.logic.state.resolution).toBeNull();
    await whenResolved(reader);
    expect(reader.logic.state.resolution).toMatchObject({ contentId: other });
  }, 30_000);
});
