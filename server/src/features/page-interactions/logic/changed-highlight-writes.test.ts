/**
 * Changes of a highlight that stop after one of their database writes, overlap
 * or come from another user, on the isolated backend.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { VideoScreenshotSelectorEntity } from "@app/common/features/page-interactions/types";
import { createTestBackend } from "../../core/tests/api";
import {
  addNote,
  addPage,
  backend,
  createPages,
  isStopped,
  owner,
  quote,
  reader,
  type Pages,
  useDeleteBackend,
} from "../../core/tests/test-page-interactions-backend";

useDeleteBackend(createTestBackend);

describe("a change of a highlight", () => {
  async function addScreenshotHighlight() {
    const page = await addPage();
    const id = randomUUID();
    const metadata = {
      selector_type: "video_screenshot" as const,
      image_id: randomUUID(),
      start_time: 12,
      color: 1,
    };
    await addNote({
      user: owner,
      highlights: [{ id, metadata }],
      pageId: page,
      references: [],
    });
    const now = Date.now();
    const selector: VideoScreenshotSelectorEntity = {
      ...metadata,
      id,
      type: "selector",
      target_id: page,
      created_at: now,
      updated_at: now,
    };
    return { page, selector };
  }

  const readPages = async (highlightId: string) => {
    const { data, error } = await owner.client
      .from("content_entities_relationships")
      .select("target_id")
      .eq("source_id", highlightId);
    expect(error).toBeNull();
    return data!.map((row) => row.target_id);
  };
  const readMetadata = async (highlightId: string) => {
    const { data, error } = await owner.client
      .from("content_entities")
      .select("metadata")
      .eq("id", highlightId)
      .single();
    expect(error).toBeNull();
    const metadata = data!.metadata;
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
      throw new Error("Expected screenshot metadata");
    }
    return metadata;
  };

  it.each(["updateSelector", "saveSelector"] as const)(
    "%s never leaves the highlight without its page when it stops",
    async (method) => {
      for (let stopAfter = 0, stopped = true; stopped; stopAfter += 1) {
        const { page, selector } = await addScreenshotHighlight();
        const change = (pages: Pages) =>
          pages[method]({
            userId: owner.id,
            selector: { ...selector, color: 2 },
          });
        stopped = await isStopped(
          change(createPages({ user: owner, stopAfter })),
        );
        expect(await readPages(selector.id)).toEqual([page]);
        if (stopAfter === 0) {
          expect(stopped).toBe(true);
          expect(await readMetadata(selector.id)).toMatchObject({ color: 1 });
        }
        if (stopped) await change(createPages({ user: owner }));
        expect(await readPages(selector.id)).toEqual([page]);
        expect(await readMetadata(selector.id)).toMatchObject({ color: 2 });
      }
    },
  );

  it("moves the highlight in one write and accepts a replay", async () => {
    const { page, selector } = await addScreenshotHighlight();
    const nextPage = await addPage();
    const move = (pages: Pages) =>
      pages.updateSelector({
        userId: owner.id,
        selector: { ...selector, target_id: nextPage },
        changedFields: ["target_id"],
      });
    expect(
      await isStopped(move(createPages({ user: owner, stopAfter: 0 }))),
    ).toBe(true);
    expect(await readPages(selector.id)).toEqual([page]);
    await move(createPages({ user: owner, stopAfter: 1 }));
    expect(await readPages(selector.id)).toEqual([nextPage]);
    await move(createPages({ user: owner }));
    expect(await readPages(selector.id)).toEqual([nextPage]);
  });

  it("keeps one destination when two moves overlap", async () => {
    const { selector } = await addScreenshotHighlight();
    const nextPages = [await addPage(), await addPage()];
    const lock = await backend.db.connect();
    try {
      await lock.query("begin");
      const { rows } = await lock.query<{ pid: number }>(
        "select pg_backend_pid() as pid from public.content_entities where id = $1 for update",
        [selector.id],
      );
      const moves = Promise.allSettled(
        nextPages.map((target_id) =>
          createPages({ user: owner }).updateSelector({
            userId: owner.id,
            selector: { ...selector, target_id },
            changedFields: ["target_id"],
          }),
        ),
      );

      // The second transaction can wait on the first instead of the lock holder.
      let results;
      try {
        await vi.waitFor(
          async () => {
            const waiting = await backend.db.query(
              `with recursive blocked(pid) as (
               select $1::int
               union
               select a.pid from pg_stat_activity a
               join blocked b on b.pid = any(pg_blocking_pids(a.pid))
             ) select pid from blocked where pid <> $1`,
              [rows[0]!.pid],
            );
            expect(waiting.rows).toHaveLength(2);
          },
          { timeout: 10000 },
        );
      } finally {
        await lock.query("rollback");
        results = await moves;
      }
      for (const result of results) {
        if (result.status === "rejected") throw result.reason;
      }
    } finally {
      lock.release();
    }
    const pages = await readPages(selector.id);
    expect(pages).toHaveLength(1);
    expect(nextPages).toContain(pages[0]);
  });

  it("keeps the image description that the server added after the client read the highlight", async () => {
    const { selector } = await addScreenshotHighlight();
    const before = await readMetadata(selector.id);
    await createPages().patchContentEntityMetadata({
      contentEntityId: selector.id,
      patch: { text: quote },
    });

    await createPages({ user: owner }).updateSelector({
      userId: owner.id,
      selector: { ...selector, color: 2 },
    });

    expect(await readMetadata(selector.id)).toEqual({
      ...before,
      color: 2,
      text: quote,
    });
  });

  it("refuses a change by another user", async () => {
    const { page, selector } = await addScreenshotHighlight();
    const before = await readMetadata(selector.id);

    await expect(
      createPages({ user: reader }).updateSelector({
        userId: reader.id,
        selector: { ...selector, color: 2 },
      }),
    ).rejects.toMatchObject({ message: expect.any(String) });

    expect(await readMetadata(selector.id)).toEqual(before);
    expect(await readPages(selector.id)).toEqual([page]);
  });
});
