import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { PostTagPickerBridgeLogic } from "./post-tag-picker-bridge-logic";

const POST_URL = "https://www.linkedin.com/feed/update/urn:li:activity:1";

type SaveInput = { data: { url: string }; tag_ids: string[] };

/** The picker with the real background and database. Only the server function is a double. */
async function setup() {
  const app = await setupSharedReadApp();
  const { sql, cloud, bgModules } = app;
  const userId = app.first.user.id;
  const { rows: tags } = await sql.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, $2) returning id",
    [userId, crypto.randomUUID()],
  );
  const tag = { id: tags[0].id } as TagEntity;

  const requested = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  // The server stores the post with its tags when the test lets it answer.
  cloud.setMockResponse(
    "save-content-entity",
    async ({ data, tag_ids }: SaveInput) => {
      requested.resolve();
      await answer.promise;
      const { rows } = await sql.query<{ id: string }>(
        "insert into public.content_entities (type, external_id, metadata) values ('linkedin', $1, $2::jsonb) returning id",
        [crypto.randomUUID(), JSON.stringify(data)],
      );
      const contentId = rows[0].id;
      const library = await sql.query<{ id: string }>(
        "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'linkedin') returning id",
        [userId, contentId],
      );
      for (const tagId of tag_ids)
        await sql.query(
          "insert into public.user_content_entity_tags (user_library_id, tag_id, user_id, content_entity_id) values ($1, $2, $3, $4)",
          [library.rows[0].id, tagId, userId, contentId],
        );
      return { contentEntityId: contentId };
    },
  );

  const logError = vi.fn();
  const events = new EventEmitter<ExtUIEvent>();
  const errors: ExtUIEvent[] = [];
  events.listen((event) => {
    if (event.type === "showError") errors.push(event);
  });
  const logic = new PostTagPickerBridgeLogic({
    storage: {} as never,
    services: { logger: { error: logError } as never },
    api: { background: bgModules },
    initialInputs: { events, now: () => 1, overlayHost: null },
  });
  await logic.initialize();
  const pill = document.createElement("span");
  pill.dataset.linkedinPostUrl = POST_URL;
  document.body.append(pill);
  onTestFinished(async () => {
    answer.resolve();
    await logic.cleanup();
  });
  await events.emit({
    type: "linkedinPostTagPickerRequested",
    postUrl: POST_URL,
    targetElement: pill,
  });
  return {
    logic,
    tag,
    requested: requested.promise,
    answer,
    logError,
    errors,
    pill,
    /** The posts that the database has with this tag. */
    taggedPosts: async () => {
      const { rows } = await sql.query<{ url: string }>(
        `select content.metadata->>'url' as url
           from public.user_content_entity_tags tagged
           join public.content_entities content on content.id = tagged.content_entity_id
          where tagged.tag_id = $1 and tagged.user_id = $2`,
        [tag.id, userId],
      );
      return rows.map(({ url }) => url);
    },
  };
}

it("stores the post with the tag one time and closes the picker", async () => {
  const { logic, tag, requested, answer, errors, pill, taggedPosts } =
    await setup();
  const save = logic.selectTag(tag);
  await logic.selectTag(tag);
  expect(pill.textContent).toBe("Saving...");
  expect(logic.state.savingTagId).toBe(tag.id);

  await requested;
  answer.resolve();
  await save;
  expect(await taggedPosts()).toEqual([POST_URL]);
  expect(pill.textContent).toBe("Tagged");
  expect(logic.state.request).toBeNull();
  expect(errors).toEqual([]);
}, 30000);

it("keeps the picker open after a failed save", async () => {
  const { logic, tag, answer, logError, errors, pill, taggedPosts } =
    await setup();
  const save = logic.selectTag(tag);
  answer.reject(new Error("offline"));
  await save;
  expect(await taggedPosts()).toEqual([]);
  expect(pill.textContent).toBe("Add tags");
  expect(logic.state.savingTagId).toBeNull();
  expect(logic.state.request).not.toBeNull();
  expect(errors).toHaveLength(1);
  expect(logError).toHaveBeenCalledTimes(1);
}, 30000);

it("stores the post after the picker leaves the page", async () => {
  const { logic, tag, requested, answer, errors, taggedPosts } = await setup();
  const save = logic.selectTag(tag);
  await requested;
  await logic.cleanup();
  answer.resolve();
  await save;
  expect(await taggedPosts()).toEqual([POST_URL]);
  expect(errors).toEqual([]);
}, 30000);

it("reports a save once that fails after the picker leaves the page", async () => {
  const { logic, tag, requested, answer, logError, errors, pill } =
    await setup();
  const save = logic.selectTag(tag);
  await requested;
  await logic.cleanup();
  const error = new Error("offline");
  answer.reject(error);
  await save;
  expect(errors).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Error saving LinkedIn post with tag: offline",
    },
  ]);
  expect(logError.mock.calls).toEqual([
    ["Memex: Failed to save LinkedIn post with tag", { error }],
  ]);
  expect(pill.textContent).toBe("Add tags");
}, 30000);
