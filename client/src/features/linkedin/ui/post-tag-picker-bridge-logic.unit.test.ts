import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { PostTagPickerBridgeLogic } from "./post-tag-picker-bridge-logic";

const POST_URL = "https://www.linkedin.com/feed/update/urn:li:activity:1";

/** The picker with the real background and database. Only the server function is a double. */
async function setup() {
  const app = await setupSharedReadApp();
  const { sql, bgModules } = app;
  const userId = app.first.user.id;
  const { rows: tags } = await sql.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, $2) returning id",
    [userId, crypto.randomUUID()],
  );
  const tag = { id: tags[0].id } as TagEntity;

  const server = serveContentSaves(app);
  const request = server.holdRequest("save-content-entity");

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
    request.release();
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
    request,
    logError,
    errors,
    pill,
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
  const { logic, tag, request, errors, pill, taggedPosts } = await setup();
  const save = logic.selectTag(tag);
  await logic.selectTag(tag);
  expect(pill.textContent).toBe("Saving...");
  expect(logic.state.savingTagId).toBe(tag.id);

  await request.reached;
  request.release();
  await save;
  expect(await taggedPosts()).toEqual([POST_URL]);
  expect(pill.textContent).toBe("Tagged");
  expect(logic.state.request).toBeNull();
  expect(errors).toEqual([]);
}, 30000);

it("keeps the picker open after a failed save", async () => {
  const { logic, tag, request, logError, errors, pill, taggedPosts } =
    await setup();
  const save = logic.selectTag(tag);
  request.fail(new Error("offline"));
  await save;
  expect(await taggedPosts()).toEqual([]);
  expect(pill.textContent).toBe("Add tags");
  expect(logic.state.savingTagId).toBeNull();
  expect(logic.state.request).not.toBeNull();
  expect(errors).toHaveLength(1);
  expect(logError).toHaveBeenCalledTimes(1);
}, 30000);

it("stores the post after the picker leaves the page", async () => {
  const { logic, tag, request, errors, taggedPosts } = await setup();
  const save = logic.selectTag(tag);
  await request.reached;
  await logic.cleanup();
  request.release();
  await save;
  expect(await taggedPosts()).toEqual([POST_URL]);
  expect(errors).toEqual([]);
}, 30000);

it("reports a save once that fails after the picker leaves the page", async () => {
  const { logic, tag, request, logError, errors, pill } = await setup();
  const save = logic.selectTag(tag);
  await request.reached;
  await logic.cleanup();
  const error = new Error("offline");
  request.fail(error);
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
