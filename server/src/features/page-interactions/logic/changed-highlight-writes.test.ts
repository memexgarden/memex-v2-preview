/**
 * Changes of a highlight that stop after one of their database writes, overlap
 * or come from another user, on the isolated backend.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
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
} from "./test-delete-backend";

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
    const { rows } = await backend.db.query<{ target_id: string }>(
      "select target_id from public.content_entities_relationships where source_id = $1",
      [highlightId],
    );
    return rows.map((row) => row.target_id);
  };
  const readMetadata = async (highlightId: string) => {
    const { rows } = await backend.db.query(
      "select metadata from public.content_entities where id = $1",
      [highlightId],
    );
    return rows[0]?.metadata;
  };

  it.each(["updateSelector", "saveSelector"] as const)(
    "%s never leaves the highlight without its page when it stops",
    async (method) => {
      const pagesAfterStop: string[][] = [];
      for (let stopAfter = 1, stopped = true; stopped; stopAfter += 1) {
        const { page, selector } = await addScreenshotHighlight();
        const change = (pages: Pages) =>
          pages[method]({
            userId: owner.id,
            selector: { ...selector, color: 2 },
          });
        stopped = await isStopped(
          change(createPages({ user: owner, stopAfter })),
        );
        pagesAfterStop.push(
          (await readPages(selector.id)).map((id) =>
            id === page ? "page" : id,
          ),
        );
        if (stopped) await change(createPages({ user: owner }));
        expect(await readPages(selector.id)).toEqual([page]);
        expect(await readMetadata(selector.id)).toMatchObject({ color: 2 });
      }
      expect(pagesAfterStop.length).toBeGreaterThan(1);
      expect(pagesAfterStop).toEqual(pagesAfterStop.map(() => ["page"]));
    },
  );

  it("moves the highlight to another page, also when it stops", async () => {
    for (let stopAfter = 1, stopped = true; stopped; stopAfter += 1) {
      const { selector } = await addScreenshotHighlight();
      const nextPage = await addPage();
      const move = (pages: Pages) =>
        pages.updateSelector({
          userId: owner.id,
          selector: { ...selector, target_id: nextPage },
        });
      stopped = await isStopped(move(createPages({ user: owner, stopAfter })));
      expect(await readPages(selector.id)).not.toEqual([]);
      if (stopped) await move(createPages({ user: owner }));
      expect(await readPages(selector.id)).toEqual([nextPage]);
    }
  });

  it("keeps a page when two moves to different pages overlap", async () => {
    const { page, selector } = await addScreenshotHighlight();
    const nextPages = [await addPage(), await addPage()];
    // Neither move deletes a link before both have written their new one.
    let waiting = 0;
    const bothWritten = Promise.withResolvers<void>();
    const beforeDelete = {
      run: () => {
        waiting += 1;
        if (waiting === nextPages.length) bothWritten.resolve();
        return bothWritten.promise;
      },
    };

    await Promise.all(
      nextPages.map((target_id) =>
        createPages({ user: owner, beforeDelete }).updateSelector({
          userId: owner.id,
          selector: { ...selector, target_id },
        }),
      ),
    );

    const pages = await readPages(selector.id);
    expect(pages).not.toEqual([]);
    expect(pages).not.toContain(page);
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
