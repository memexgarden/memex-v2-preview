import { expect, it, vi } from "vitest";
import { setupSharedContentScriptApp } from "./test-fixtures/shared-read-app";

const NOTE_TEXT = "Only for the first account";

/** The content script with the real background and database, on a page that the first account saved. */
async function openSavedPage(name: string) {
  const url = `https://example.com/articles/${name}`;
  const app = await setupSharedContentScriptApp({ url, initialize: false });
  const { sql, logic, firstUser } = app;
  const insert = async (statement: string, params: unknown[]) => {
    const { rows } = await sql.query<{ id: string }>(
      `insert into public.${statement} returning id`,
      params,
    );
    return rows[0].id;
  };
  const page = await insert(
    "content_entities(type,external_id,metadata) values ('web',$1,$2)",
    [
      `example.com--articles--${name}`,
      JSON.stringify({ title: "Article", url }),
    ],
  );
  const note = await insert(
    "content_entities(user_id,type,metadata) values ($1,'annotation',$2)",
    [
      firstUser.id,
      JSON.stringify({
        text: NOTE_TEXT,
        content: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: NOTE_TEXT }] },
          ],
        },
      }),
    ],
  );
  const entry = await insert(
    "user_content_entities(user_id,content_id) values ($1,$2)",
    [firstUser.id, page],
  );
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
    [firstUser.id, note],
  );
  await sql.query(
    "insert into public.content_entities_relationships(source_id,target_id) values ($1,$2)",
    [note, page],
  );
  const tag = await insert("user_tags(user_id,name) values ($1,$2)", [
    firstUser.id,
    name,
  ]);
  await sql.query(
    "insert into public.user_content_entity_tags(user_library_id,tag_id,user_id,content_entity_id) values ($1,$2,$3,$4)",
    [entry, tag, firstUser.id, page],
  );
  await logic.initialize();
  const currentPage = () => {
    const { currentContentEntity, contentEntities } = logic.state;
    return currentContentEntity
      ? contentEntities[currentContentEntity]
      : undefined;
  };
  expect(currentPage()).toMatchObject({ id: page, tag_ids: [tag] });
  expect(logic.state.contentEntities).toHaveProperty(note);
  return { ...app, note, currentPage };
}

const eventually = (check: () => void) =>
  vi.waitFor(check, { timeout: 10_000 });

it("shows the open page as not saved to an account that did not save it", async () => {
  const app = await openSavedPage("next-account");
  const { logic, note, secondUser } = app;

  await app.switchTo(app.second);
  app.modules.auth.events.emitDetached({
    type: "authStateChanged",
    user: secondUser,
    hasAuthSession: true,
  });

  await eventually(() => {
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.csLoadState).toBe("success");
    expect(app.currentPage()).toMatchObject({
      user_id: secondUser.id,
      unsaved: true,
      tag_ids: [],
    });
  });
  expect(Object.keys(logic.state.contentEntities)).toEqual([
    logic.state.currentContentEntity,
  ]);
  expect(JSON.stringify(logic.state.referencesByContentEntityId)).not.toContain(
    note,
  );
  expect(app.callsTo("pageInteractions", "setBadgeText").at(-1)).toBe("");
}, 30_000);

it("keeps nothing of the saved page after a sign-out", async () => {
  const app = await openSavedPage("sign-out");
  const { logic } = app;

  app.modules.auth.events.emitDetached({
    type: "authStateChanged",
    user: null,
    hasAuthSession: false,
  });

  await eventually(() => expect(logic.state.csLoadState).toBe("error"));
  expect(logic.state.contentEntities).toEqual({});
  expect(logic.state.referencesByContentEntityId).toEqual({});
}, 30_000);

it("loads the saved page again when the same account signs in after a sign-out", async () => {
  const app = await openSavedPage("same-account");
  const { logic, note, firstUser } = app;
  const { events } = app.modules.auth;
  events.emitDetached({
    type: "authStateChanged",
    user: null,
    hasAuthSession: false,
  });
  await eventually(() => expect(logic.state.csLoadState).toBe("error"));

  events.emitDetached({
    type: "authStateChanged",
    user: firstUser,
    hasAuthSession: true,
  });

  await eventually(() =>
    expect(logic.state.contentEntities).toHaveProperty(note),
  );
}, 30_000);

it("keeps the saved page when the session of the account is refreshed", async () => {
  const app = await openSavedPage("refreshed-session");
  const { contentEntities } = app.logic.state;

  await app.switchTo(app.first);
  await app.logic.refreshGlobalState({ force: true });

  expect(app.logic.state.contentEntities).toBe(contentEntities);
}, 30_000);
