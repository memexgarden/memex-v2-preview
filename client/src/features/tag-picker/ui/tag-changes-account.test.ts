import { expect, it } from "vitest";
import {
  buildSavedPage,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

runOnTestServer();

/** The page shows the first account. Both accounts have the same saved page. */
async function setup() {
  const app = await setupSharedReadApp();
  const { sql, firstUser, secondUser, globalLogic } = app;
  const insertId = async (query: string, values: unknown[]) =>
    (await sql.query<{ id: string }>(query, values)).rows[0].id;
  const page = await insertId(
    "insert into public.content_entities (type, metadata, external_id) values ('web', '{}', $1) returning id",
    [crypto.randomUUID()],
  );
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $3), ($2, $3)",
    [firstUser.id, secondUser.id, page],
  );
  const insertTag = (name: string) =>
    insertId(
      "insert into public.user_tags (user_id, name) values ($1, $2) returning id",
      [firstUser.id, name],
    );
  const birds = await insertTag("Birds");
  const nests = await insertTag("Nests");
  await sql.query(
    "insert into public.user_content_entity_tags (user_id, content_entity_id, tag_id) values ($1, $2, $3)",
    [firstUser.id, page, birds],
  );
  await globalLogic.plugins.tags.loadAllTagsIntoCache();
  const savedPage = { ...buildSavedPage(page), tag_ids: [birds] };
  globalLogic.addContentEntitiesToCache([savedPage]);
  const messages: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  return {
    page,
    savedPage,
    birds,
    nests,
    messages,
    globalLogic,
    tags: globalLogic.plugins.tags,
    signInSecond: async () => {
      await app.switchTo(app.second);
      expect(globalLogic.state.user?.id).toBe(firstUser.id);
    },
    stored: async () => {
      const users = [firstUser.id, secondUser.id];
      const { rows: tags } = await sql.query<{ user_id: string }>(
        "select user_id, id, name, hidden from public.user_tags where user_id = any($1::uuid[]) order by id",
        [users],
      );
      const { rows: links } = await sql.query<{ user_id: string }>(
        "select user_id, content_entity_id, tag_id from public.user_content_entity_tags where user_id = any($1::uuid[]) order by user_id, tag_id",
        [users],
      );
      const ofSecond = [...tags, ...links].filter(
        ({ user_id }) => user_id === secondUser.id,
      );
      return { tags, links, ofSecond };
    },
    selectInNotification: (tagId: string, name: string) => {
      const saveRequest = { id: page, url: "https://example.com/post" };
      const post = { type: "tweet", saveRequest } as const;
      globalLogic.showSaveNotification({ ...post, status: "saving" });
      globalLogic.openSaveNotificationTagPicker();
      globalLogic.selectSaveNotificationTag({
        id: tagId,
        name,
        created_at: 1,
        updated_at: 1,
      });
      globalLogic.showSaveNotification({
        ...post,
        status: "success",
        saveRequest: { ...saveRequest, entity: savedPage },
      });
    },
  };
}

type TestApp = Awaited<ReturnType<typeof setup>>;

const CHANGES: [string, (app: TestApp) => unknown][] = [
  [
    "a new tag",
    ({ tags }) =>
      tags.createTagOrFolder({
        name: "Eggs",
        type: "tag",
        parent_id: "",
        position: 0,
        addToFolder: false,
      }),
  ],
  [
    "a new name of a tag",
    ({ tags, nests }) =>
      tags.renameTagOrFolder({ id: nests, name: "Eggs", type: "tag" }),
  ],
  [
    "a change of a tag",
    ({ tags, nests }) =>
      tags.updateTag({ tagId: nests, data: { hidden: true } }),
  ],
  [
    "the delete of a tag",
    ({ tags, nests }) => tags.deleteTagOrFolder({ id: nests, type: "tag" }),
  ],
  [
    "a tag on a page",
    ({ tags, page, nests }) =>
      tags.addTagForContentEntity({ contentId: page, tagId: nests }),
  ],
  [
    "a new tag on a page",
    ({ tags, page }) =>
      tags.addTagForContentEntity({ contentId: page, name: "Eggs" }),
  ],
  [
    "the removal of a tag from a page",
    ({ tags, page, birds }) =>
      tags.removeTagForContentEntity({ contentId: page, tagId: birds }),
  ],
  [
    "a tag from the save notification",
    (app) => app.selectInNotification(app.nests, "Nests"),
  ],
];

it.each(CHANGES)(
  "refuses %s after another account signed in",
  async (_name, change) => {
    const app = await setup();
    const before = await app.stored();
    await app.signInSecond();

    const [result] = await Promise.allSettled([change(app)]);
    const reason = result.status === "rejected" ? String(result.reason) : "";

    await expect
      .poll(() => reason + app.messages.join())
      .toContain("Your account changed.");
    expect(await app.stored()).toEqual(before);
  },
  30_000,
);

it.each(CHANGES)(
  "stores %s in the account that made it",
  async (_name, change) => {
    const app = await setup();
    const before = await app.stored();

    await change(app);

    await expect.poll(app.stored).not.toEqual(before);
    expect((await app.stored()).ofSecond).toEqual(before.ofSecond);
    expect(app.messages).toEqual([]);
  },
  30_000,
);
