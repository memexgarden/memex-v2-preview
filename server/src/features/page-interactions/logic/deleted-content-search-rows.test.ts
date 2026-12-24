/** The rows that indexing makes from the text of content, after its delete. */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { DeleteContentEntityInput } from "@app/common/features/page-interactions/handlers/types";
import { persistContentIndexChunkBatch } from "../../search/storage/search-chunk-storage";
import {
  addChatWithSummary,
  addNote,
  addPage,
  backend,
  createDb,
  deleteContent,
  indexContent,
  isStopped,
  noteText,
  owner,
  quote,
  reader,
  readStoredIds,
  setExternalId,
  useDeleteBackend,
} from "./test-delete-backend";

useDeleteBackend();

describe("the search rows of deleted content", () => {
  const contents: {
    name: string;
    type: "annotation" | "chatThread";
    add: () => Promise<{ id: string; input: DeleteContentEntityInput }>;
  }[] = [
    {
      name: "a chat",
      type: "chatThread",
      add: async () => {
        const { thread: id } = await addChatWithSummary();
        return { id, input: { kind: "chatThread", threadId: id } };
      },
    },
    {
      name: "a note",
      type: "annotation",
      add: async () => {
        const id = await addNote({ user: owner, references: [] });
        return { id, input: { kind: "annotation", annotationId: id } };
      },
    },
    {
      name: "an imported note",
      type: "annotation",
      add: async () => {
        const id = await addNote({ user: owner, references: [] });
        await setExternalId(id, `kindle-annotation:${randomUUID()}`);
        return { id, input: { kind: "annotation", annotationId: id } };
      },
    },
    {
      name: "a note of a deleted page",
      type: "annotation",
      add: async () => {
        const pageId = await addPage();
        const id = await addNote({ user: owner, references: [pageId] });
        return { id, input: { kind: "page", pageId } };
      },
    },
  ];

  it.each(contents)(
    "go with $name, also after a stop and a repeat",
    async ({ add }) => {
      const results: unknown[] = [];
      for (let stopAfter = 1, stopped = true; stopped; stopAfter += 1) {
        const { id, input } = await add();
        const rows = await indexContent(id);
        stopped = await isStopped(deleteContent(input, { stopAfter }));
        if (stopped) await deleteContent(input);
        const left = await readStoredIds([id, ...rows.map((row) => row.id)]);
        results.push({ stopAfter, stopped, left });
      }
      expect(results.length).toBeGreaterThan(2);
      expect(results).toEqual(
        results.map((_, index) => ({
          stopAfter: index + 1,
          stopped: index + 1 < results.length,
          left: [],
        })),
      );
    },
  );

  it.each(contents)(
    "go with $name when it changes and is indexed during the delete",
    async ({ add, type }) => {
      const { id, input } = await add();
      let rows: { id: string }[] = [];
      await deleteContent(input, {
        beforeDelete: {
          type,
          run: async () => {
            // An indexed chat gets new search rows only for new text.
            await backend.db.query(
              `update public.content_entities
                  set metadata = metadata || $2::jsonb where id = $1`,
              [id, JSON.stringify({ title: noteText })],
            );
            rows = await indexContent(id);
          },
        },
      });
      expect(rows).not.toEqual([]);
      expect(await readStoredIds([id, ...rows.map((row) => row.id)])).toEqual(
        [],
      );
    },
  );

  it.each(contents)(
    "do not come back when an indexing job of $name writes after the delete",
    async ({ add }) => {
      const { id, input } = await add();
      const rows = await indexContent(id);
      await deleteContent(input);

      await expect(
        persistContentIndexChunkBatch(createDb(), {
          parentContentEntityId: id,
          selectorRows: rows,
          relationshipRows: rows.map((row) => ({
            source_id: row.id,
            target_id: id,
            relationship_type: "chunks",
          })),
          searchChunkRows: [],
          anchorRows: [],
          embeddingJobs: [],
        }),
      ).rejects.toMatchObject({
        message: expect.stringContaining("foreign key constraint"),
      });
      expect(await readStoredIds(rows.map((row) => row.id))).toEqual([]);
    },
  );

  it("go with a chat that has more of them than one request reads", async () => {
    const { thread } = await addChatWithSummary();
    const { rows } = await backend.db.query<{ id: string }>(
      `with selectors as (
         insert into public.content_entities (type, external_id, metadata)
         select 'selector', $1::text,
                jsonb_build_object('selector_type', 'text_chunk', 'quote', $2 || n)
           from generate_series(1, 250) n
         returning id
       ), links as (
         insert into public.content_entities_relationships (source_id, target_id, relationship_type)
         select id, $1::uuid, 'chunks' from selectors
       )
       select id from selectors`,
      [thread, quote],
    );
    expect(rows).toHaveLength(250);
    await deleteContent({ kind: "chatThread", threadId: thread });
    expect(await readStoredIds(rows.map((row) => row.id))).toEqual([]);
  });

  it("stay when an imported note of another user has the same ones", async () => {
    const [ownNote, readersNote] = await Promise.all(
      [owner, reader].map((user) => addNote({ user, references: [] })),
    );
    const externalId = `kindle-annotation:${randomUUID()}`;
    await setExternalId(ownNote, externalId);
    await setExternalId(readersNote, externalId);
    const readersRows = await indexContent(readersNote, reader);
    expect(await indexContent(ownNote)).toEqual(readersRows);

    await deleteContent({ kind: "annotation", annotationId: ownNote });

    const kept = [readersNote, ...readersRows.map((row) => row.id)].sort();
    expect(await readStoredIds([ownNote, ...kept])).toEqual(kept);
  });

  it("stay when a user removes a chat or note of another user", async () => {
    const { thread } = await addChatWithSummary();
    const note = await addNote({ user: owner, references: [] });
    const rows = [
      ...(await indexContent(thread)),
      ...(await indexContent(note)),
    ];
    for (const input of [
      { kind: "chatThread", threadId: thread },
      { kind: "annotation", annotationId: note },
    ] as const) {
      await deleteContent(input, { userId: reader.id });
    }
    const ids = rows.map((row) => row.id).sort();
    expect(await readStoredIds(ids)).toEqual(ids);
  });
});
