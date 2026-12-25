import { readFileSync } from "node:fs";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { PostTagPickerBridgeLogic } from "./post-tag-picker-bridge-logic";

runOnTestServer();

const POST_URL =
  "https://www.linkedin.com/feed/update/urn:li:share:7475148172114284544/";
const POST_PAGE = readFileSync(
  "../server/src/features/linkedIn/testing/linkedin-7475148172114284544-no-quote.html",
  "utf8",
);

/** The picker with the real background and database. Only LinkedIn is a double. */
async function setup() {
  const app = await setupSharedReadApp();
  await answerOutside({ address: POST_URL, body: POST_PAGE });
  const { sql, bgModules } = app;
  const userId = app.first.user.id;
  const { rows: tags } = await sql.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, $2) returning id",
    [userId, crypto.randomUUID()],
  );
  const tag = { id: tags[0].id } as TagEntity;

  const server = watchCloudCalls(app);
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
    initialInputs: {
      events,
      now: () => 1,
      getUserId: () => app.globalLogic.state.user?.id,
      overlayHost: null,
    },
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
    signInSecond: () => app.switchTo(app.second),
    savedOfSecond: () => server.saved(app.second.user.id),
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
  // The server answers first, and then stores the post.
  await expect.poll(taggedPosts).toEqual([POST_URL]);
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
  // The server answers first, and then stores the post.
  await expect.poll(taggedPosts).toEqual([POST_URL]);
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

it("does not store the post in an account that the page does not know yet", async () => {
  const { logic, tag, request, errors, pill, ...app } = await setup();
  await app.signInSecond();
  request.release();
  await logic.selectTag(tag);

  expect(await app.savedOfSecond()).toEqual([]);
  expect(pill.textContent).toBe("Add tags");
  expect(errors).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message:
        "Error saving LinkedIn post with tag: Your account changed. Check which account is signed in, then try again.",
    },
  ]);
}, 30000);
