import { expect, it, onTestFinished, vi } from "vitest";
import {
  buildSavedPage,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { TagPickerLogic } from "./tag-picker-logic";

const TAG_LINKS = "user_content_entity_tags";

/** A tag picker for one saved page, with the real background modules, storage and database. */
async function setup() {
  const app = await setupSharedReadApp();
  const { sql, firstUser, globalLogic } = app;
  const pages = await sql.query<{ id: string }>(
    "insert into public.content_entities (user_id, type, metadata, external_id) values ($1, 'web', '{}', $2) returning id",
    [firstUser.id, crypto.randomUUID()],
  );
  const page = pages.rows[0]!.id;
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [firstUser.id, page],
  );
  const tags = await sql.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, 'Birds'), ($1, 'Nests'), ($1, 'Eggs') returning id",
    [firstUser.id],
  );
  await globalLogic.plugins.tags.loadAllTagsIntoCache();
  globalLogic.addContentEntitiesToCache([buildSavedPage(page)]);

  const messages: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  const picker = new TagPickerLogic({
    services: app.uiServices,
    storage: app.storage,
    bgModules: app.bgModules,
    globalLogic,
    initialInputs: {
      events: globalLogic.events,
      contentIds: [page],
      showListModeToggle: true,
    },
  } as unknown as ConstructorParameters<typeof TagPickerLogic>[0]);
  onTestFinished(() => picker.cleanup());
  await picker.initialize();
  return {
    ...app,
    page,
    tagIds: tags.rows.map(({ id }) => id),
    picker,
    messages,
    reports: () =>
      app.capturedErrors.map((event) =>
        event.type === "captureError" ? event.options?.context : event.type,
      ),
    shownTags: () => globalLogic.state.contentEntities[page]?.tag_ids ?? [],
    storedTags: async () =>
      (
        await sql.query<{ tag_id: string }>(
          `select tag_id from public.${TAG_LINKS}`,
        )
      ).rows
        .map((row) => row.tag_id)
        .filter((id) => tags.rows.some((tag) => tag.id === id)),
    async useSecondAccount() {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

it("stores the waiting tags of a picker that closes", async () => {
  const { picker, holdNext, tagIds, storedTags } = await setup();
  const [birds, nests, eggs] = tagIds;
  const write = holdNext(TAG_LINKS);
  const saves = [
    picker.selectTagIds([birds, nests]),
    picker.selectTagIds([eggs]),
  ];
  await write.reached;
  await picker.cleanup();
  write.release();
  await Promise.all(saves);
  expect((await storedTags()).sort()).toEqual([...tagIds].sort());
});

it("stops the waiting tags when another account signs in", async () => {
  const app = await setup();
  const [birds, nests, eggs] = app.tagIds;
  const write = app.holdNext(TAG_LINKS);
  const saves = [
    app.picker.selectTagIds([birds, nests]),
    app.picker.selectTagIds([eggs]),
  ];
  await write.reached;
  await app.useSecondAccount();
  write.release();
  await Promise.all(saves);
  expect(await app.storedTags()).toEqual([birds]);
  expect(app.messages).toEqual([]);
  expect(app.reports()).toEqual([]);
});

it("does not show a failed tag write to the next account", async () => {
  const app = await setup();
  const write = app.holdNext(TAG_LINKS);
  const saving = app.picker.selectTagIds([app.tagIds[0]]);
  await write.reached;
  await app.useSecondAccount();
  app.paths.length = 0;
  write.fail(new Error("offline"));
  await saving;
  expect(app.messages).toEqual([]);
  expect(app.paths).toEqual([]);
});

it("shows and reports a failed tag write one time, and reads the tags again", async () => {
  const { picker, holdNext, tagIds, messages, reports, shownTags } =
    await setup();
  const write = holdNext(TAG_LINKS);
  const saving = picker.selectTagIds(tagIds.slice(0, 2));
  await write.reached;
  expect(shownTags()).toHaveLength(2);
  await picker.cleanup();
  write.fail(new Error("offline"));
  await saving;
  expect(messages).toEqual([expect.stringContaining("Error adding tag: ")]);
  expect(reports()).toEqual(["tags-plugin:persist-assignment"]);
  // The database has the first tag, although its answer was lost.
  expect(shownTags()).toEqual([tagIds[0]]);
});

it("takes a tag away again when its save fails", async () => {
  const { globalLogic, holdNext, page, tagIds, ...app } = await setup();
  const lookup = holdNext("user_content_entities");
  const adding = globalLogic.plugins.tags.addTagForContentEntity({
    contentId: page,
    tagId: tagIds[0],
  });
  expect(app.shownTags()).toEqual([tagIds[0]]);
  await lookup.reached;
  lookup.fail(new Error("offline"));
  await adding;
  expect(app.shownTags()).toEqual([]);
  expect(await app.storedTags()).toEqual([]);
  expect(app.messages).toEqual([expect.stringContaining("Error adding tag: ")]);
  expect(app.reports()).toEqual(["tags-plugin:persist-assignment"]);
});

it("reports a list mode that was not saved", async () => {
  const { picker, webExtAPIs, reports } = await setup();
  vi.spyOn(webExtAPIs.storage.local, "set").mockRejectedValue(
    new Error("Storage unavailable"),
  );
  picker.selectListMode("lastUsed");
  await expect.poll(reports).toEqual(["Failed to persist tag picker mode"]);
});

it("keeps the tag of a newer picker when an older failed save reads the tags late", async () => {
  const app = await setup();
  const [birds, nests, eggs] = app.tagIds;
  await app.picker.selectTagIds([eggs]);
  const write = app.holdNext(TAG_LINKS);
  const saving = app.picker.selectTagIds([birds]);
  await write.reached;
  await app.picker.cleanup();
  const read = app.holdNext("get_accessible_content_entity_tags");
  await app.sql.query(`delete from public.${TAG_LINKS} where tag_id = $1`, [
    birds,
  ]);
  write.fail(new Error("offline"));
  await read.reached;
  app.globalLogic.plugins.tags.applyTagToContentEntityCache({
    contentId: app.page,
    tagId: nests,
  });
  app.globalLogic.plugins.tags.removeTagFromContentEntityCache({
    contentId: app.page,
    tagId: eggs,
  });
  read.release();
  await saving;
  expect(app.shownTags()).toEqual([nests]);
});

it("attaches and shows the stored tag when another device has the new name", async () => {
  const app = await setup();
  const { rows } = await app.sql.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, 'Owls') returning id",
    [app.firstUser.id],
  );
  const owls = rows[0].id;
  await app.picker.createTagByName("Owls");
  expect(app.messages).toEqual([]);
  expect(app.reports()).toEqual([]);
  const stored = await app.sql.query<{ tag_id: string }>(
    `select tag_id from public.${TAG_LINKS} where content_entity_id = $1`,
    [app.page],
  );
  expect(stored.rows).toEqual([{ tag_id: owls }]);
  expect(app.shownTags()).toEqual([owls]);
  expect(
    Object.values(app.globalLogic.plugins.tags.state.tagEntities)
      .filter((tag) => tag.name === "Owls")
      .map((tag) => tag.id),
  ).toEqual([owls]);
});

it("shows the stored tag when a tag is added by a name that another device has", async () => {
  const app = await setup();
  const { rows } = await app.sql.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, 'Owls') returning id",
    [app.firstUser.id],
  );
  const { tags } = app.globalLogic.plugins;
  await tags.addTagForContentEntity({ contentId: app.page, name: "Owls" });
  expect(app.messages).toEqual([]);
  expect(app.shownTags()).toEqual([rows[0].id]);
  expect(
    Object.values(tags.state.tagEntities)
      .filter((tag) => tag.name === "Owls")
      .map((tag) => tag.id),
  ).toEqual([rows[0].id]);
});
