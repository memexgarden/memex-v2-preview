/**
 * `updateAnnotationEntity` of the shared page Storage, as a signed-in client
 * calls it, while another change of the same note is not finished.
 */
import { randomUUID } from "node:crypto";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import bookCapture from "../../books/services/testing/fixtures/isbn-designing-data-intensive-applications.json";
import { createTestBackend, type TestUser } from "../../core/tests/api";

// The notes hold texts of a captured Google Books response.
const { subtitle: FIRST_TEXT, description: SECOND_TEXT } =
  bookCapture.items[0].volumeInfo;

const noteContent = (text: string): AnnotationEntity["content"] => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const id = randomUUID();
  const saved = await backend.callFunction("save-content-entity", {
    as: owner,
    body: {
      data: {
        id,
        type: "annotation",
        text: FIRST_TEXT,
        content: noteContent(FIRST_TEXT),
        tag_ids: [],
      },
    },
  });
  expect(saved.status, JSON.stringify(saved.body).slice(0, 300)).toBe(200);

  const stored = async () => {
    const { rows } = await backend.db.query<{
      metadata: Record<string, unknown>;
    }>("select metadata from public.content_entities where id = $1", [id]);
    return rows[0]?.metadata;
  };
  const updateContent = (user: TestUser, text: string) =>
    Effect.runPromise(
      new PageInteractionsStorage({
        storage: user.client,
      }).updateAnnotationEntity(id, {
        content: noteContent(text),
      } as AnnotationEntity),
    );
  return { backend, owner, id, stored, updateContent };
}

it("keeps a privacy change that commits while the new content waits for it", async () => {
  const { backend, owner, id, stored, updateContent } = await setup();
  const before = await stored();

  // The open transaction holds the row, so the content update starts before
  // the privacy change is visible and can only finish after it.
  const other = await backend.db.connect();
  onTestFinished(async () => {
    await other.query("rollback");
    other.release();
  });
  await other.query("begin");
  await other.query("select public.set_annotation_private($1, true)", [id]);
  const { rows } = await other.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  const update = updateContent(owner, SECOND_TEXT);
  await vi.waitFor(
    async () => {
      const { rows: waiting } = await backend.db.query(
        "select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
        [rows[0].pid],
      );
      expect(waiting).toHaveLength(1);
    },
    { timeout: 10_000 },
  );
  await other.query("commit");
  await update;

  expect(await stored()).toEqual({
    ...before,
    content: noteContent(SECOND_TEXT),
    private: true,
  });
});

it("changes only the content of the note of its owner", async () => {
  const { backend, owner, stored, updateContent } = await setup();
  const before = await stored();
  const reader = await backend.createUser();

  await expect(updateContent(reader, SECOND_TEXT)).rejects.toThrow();
  expect(await stored()).toEqual(before);

  await updateContent(owner, SECOND_TEXT);
  expect(await stored()).toEqual({
    ...before,
    content: noteContent(SECOND_TEXT),
  });
});
