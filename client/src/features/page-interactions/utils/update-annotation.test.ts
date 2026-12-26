import { expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import {
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import youtubeVideoFixture from "@/features/testing/fixtures/content-types/youtube-video.json";
import type { PageInteractionsEvent } from "../logic/types";

const { title: FIRST_TEXT, description: SECOND_TEXT } =
  youtubeVideoFixture.videoInfo;

const noteContent = (text: string): AnnotationEntity["content"] => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

async function setup() {
  const app = await setupSharedReadApp();
  const { modules, secondUser, sql } = app;
  const { note } = await seedOwnNote(app);

  await sql.query(
    "update public.content_entities set metadata = $2::jsonb where id = $1",
    [note, JSON.stringify({ content: noteContent(FIRST_TEXT), private: true })],
  );
  await sql.query(
    "insert into public.user_content_entities(user_id, content_id) values ($1, $2)",
    [secondUser.id, note],
  );

  const entityUpdates: Extract<
    PageInteractionsEvent,
    { type: "entityUpdated" }
  >[] = [];
  const unsubscribe = modules.pageInteractions.events.listen((event) => {
    if (event.type === "entityUpdated") {
      entityUpdates.push(event);
    }
  });
  onTestFinished(() => unsubscribe());

  const stored = async () => {
    const { rows } = await sql.query<{
      metadata: Record<string, unknown>;
    }>("select metadata from public.content_entities where id = $1", [note]);
    return rows[0]?.metadata;
  };

  return {
    ...app,
    note,
    entityUpdates,
    stored,
  };
}

it("resolves and emits one entityUpdated only after persisting content with privacy preserved", async () => {
  const app = await setup();
  const before = await app.stored();
  expect(before).toEqual({
    content: noteContent(FIRST_TEXT),
    private: true,
  });

  const pendingWrites = app.holdRequests("POST", [
    "memex_write_content_entity_metadata",
  ]);
  const updatedContent = noteContent(SECOND_TEXT);

  let settled = false;
  const updating = app.modules.pageInteractions
    .updateAnnotation({
      annotationContentId: app.note,
      updates: { content: updatedContent },
    })
    .then((result) => {
      settled = true;
      return result;
    });

  await vi.waitFor(() => {
    expect(pendingWrites).toHaveLength(1);
  });

  expect(settled).toBe(false);
  expect(app.entityUpdates).toEqual([]);
  expect(await app.stored()).toEqual(before);

  pendingWrites[0].release();

  expect(await updating).toBeUndefined();
  expect(app.entityUpdates).toEqual([
    {
      type: "entityUpdated",
      entity: { content: updatedContent },
    },
  ]);
  expect(await app.stored()).toEqual({
    ...before,
    content: updatedContent,
    private: true,
  });
}, 30_000);

it("rejects without emitting entityUpdated or changing the database for another account", async () => {
  const consoleCalls = installExpectedConsoleCallTracker([
    {
      method: "error",
      messageIncludes: "Content entity not found for id",
    },
  ]);
  onTestFinished(() => consoleCalls.restore());
  const app = await setup();
  const before = await app.stored();
  await app.switchTo(app.second);

  const updating = app.modules.pageInteractions.updateAnnotation({
    annotationContentId: app.note,
    updates: { content: noteContent(SECOND_TEXT) },
  });

  await expect(updating).rejects.toThrow("Content entity not found for id");
  expect(app.entityUpdates).toEqual([]);
  expect(await app.stored()).toEqual(before);
}, 30_000);
