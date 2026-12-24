/**
 * Deletes and highlight changes of the common page Logic that stop after one
 * of their database writes and then run again, on the isolated backend. Only
 * the stop is a test double.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composePageInteractionsStorage } from "@app/common/features/core/live/compose-page-interactions-storage";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { VideoScreenshotSelectorEntity } from "@app/common/features/page-interactions/types";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import type { BackendDatabase } from "../../core/database/database";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";

// The page and the quotes come from a real paper. The recording names its source file.
const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const paper: { title: string; abstract: string } =
  expected.contentEntities[0].metadata;
const [quote, noteText] = paper.abstract.split(/(?<=\.) /);

const STOP_MESSAGE = "The process stopped";

let backend: TestBackend;
let owner: TestUser;
let reader: TestUser;

beforeAll(async () => {
  backend = await createTestBackend();
  [owner, reader] = await Promise.all([
    backend.createUser(),
    backend.createUser(),
  ]);
});

afterAll(() => backend.close());

/**
 * The page Storage with its Logic, as a cloud function has it, or as the app
 * of `user` has it. No request leaves after `stopAfter` writes. A delete
 * request waits for `beforeDelete`.
 */
function createPages({
  user,
  stopAfter = Infinity,
  beforeDelete,
}: {
  user?: TestUser;
  stopAfter?: number;
  beforeDelete?: () => Promise<void>;
} = {}) {
  const { stack } = backend;
  let writes = 0;
  const stoppingFetch: typeof fetch = async (input, init) => {
    if (writes >= stopAfter) throw new Error(STOP_MESSAGE);
    if (init?.method === "DELETE") await beforeDelete?.();
    const response = await fetch(input, init);
    if (init?.method !== "GET") writes += 1;
    return response;
  };
  const client = createClient<BackendDatabase>(
    stack.baseUrl,
    user ? stack.publishableKey : stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: withMemexApiRequests(stoppingFetch, [stack.baseUrl]),
        ...(user
          ? { headers: { Authorization: `Bearer ${user.accessToken}` } }
          : {}),
      },
    },
  );
  return composePageInteractionsStorage(
    new PageInteractionsStorage({ storage: client }),
  );
}

type Pages = ReturnType<typeof createPages>;

/** Any failure other than the stop is a fault of the operation, and fails the test. */
async function isStopped(operation: Promise<unknown>): Promise<boolean> {
  try {
    await operation;
    return false;
  } catch (error) {
    expect(error).toMatchObject({
      message: expect.stringContaining(STOP_MESSAGE),
    });
    return true;
  }
}

async function addPage(): Promise<string> {
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, metadata)
     values ('web', $1, $2::jsonb) returning id`,
    [
      owner.id,
      JSON.stringify({
        title: paper.title,
        public_web_scope: "user-scoped-web",
      }),
    ],
  );
  const { id } = rows[0]!;
  await backend.db.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [owner.id, id],
  );
  return id;
}

async function addNote({
  user,
  highlights = [],
  pageId,
  references,
}: {
  user: TestUser;
  highlights?: { id: string; metadata: Record<string, string | number> }[];
  pageId?: string;
  references: string[];
}): Promise<string> {
  const id = randomUUID();
  const { error } = await user.client.rpc(
    "save_annotation_with_relationships",
    {
      p_user_id: user.id,
      p_annotation_id: id,
      p_annotation_metadata: { text: noteText },
      p_new_selectors: highlights.map((highlight) => ({
        ...highlight,
        target_content_id: pageId ?? null,
      })),
      p_relationships: references.map((target) => ({
        target_content_id: target,
        relationship_type: "reference",
      })),
    },
  );
  expect(error).toBeNull();
  return id;
}

/** A note on a page with four highlights. Only the first is used by nothing else. */
async function addNoteWithSharedHighlights() {
  const page = await addPage();
  const [ownHighlight, ownersHighlight, readersHighlight, pagesHighlight] =
    Array.from({ length: 4 }, () => randomUUID());
  const note = await addNote({
    user: owner,
    highlights: [
      ownHighlight,
      ownersHighlight,
      readersHighlight,
      pagesHighlight,
    ].map((id) => ({
      id,
      metadata: { selector_type: "text_selector", quote, color: 1 },
    })),
    pageId: page,
    references: [page],
  });
  const ownersNote = await addNote({
    user: owner,
    references: [ownersHighlight],
  });
  const readersNote = await addNote({
    user: reader,
    references: [readersHighlight],
  });
  await backend.db.query(
    `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
     values ($1, $2, 'reference')`,
    [page, pagesHighlight],
  );
  return {
    page,
    note,
    ownHighlight,
    ownersHighlight,
    readersHighlight,
    pagesHighlight,
    ownersNote,
    readersNote,
  };
}

/** The stored rows of the content, with names instead of IDs. */
async function readRows(content: Record<string, string>) {
  const names = new Map(
    Object.entries(content).map(([name, id]) => [id, name]),
  );
  const ids = [...names.keys()];
  const [entities, library, links] = await Promise.all([
    backend.db.query<{ id: string }>(
      "select id from public.content_entities where id = any($1)",
      [ids],
    ),
    backend.db.query<{ id: string }>(
      "select content_id as id from public.user_content_entities where content_id = any($1)",
      [ids],
    ),
    backend.db.query<{ source: string; target: string }>(
      `select source_id as source, target_id as target
         from public.content_entities_relationships
        where source_id = any($1) or target_id = any($1)`,
      [ids],
    ),
  ]);
  const toNames = (rows: { id: string }[]) =>
    rows.map(({ id }) => names.get(id)).sort();
  return {
    content: toNames(entities.rows),
    library: toNames(library.rows),
    links: links.rows
      .map(
        ({ source, target }) => `${names.get(source)} > ${names.get(target)}`,
      )
      .sort(),
  };
}

describe("a delete that stops after one of its writes and runs again", () => {
  const usedElsewhere = [
    "ownersHighlight",
    "ownersNote",
    "pagesHighlight",
    "readersHighlight",
    "readersNote",
  ];
  const withoutNote = {
    content: [...usedElsewhere, "page"].sort(),
    library: [...usedElsewhere, "page"].sort(),
    links: [
      "ownersHighlight > page",
      "ownersNote > ownersHighlight",
      "page > pagesHighlight",
      "pagesHighlight > page",
      "readersHighlight > page",
      "readersNote > readersHighlight",
    ],
  };
  const withoutPage = {
    content: usedElsewhere,
    library: usedElsewhere,
    links: ["ownersNote > ownersHighlight", "readersNote > readersHighlight"],
  };

  it.each<{
    name: string;
    remove: (
      pages: Pages,
      ids: { page: string; note: string },
    ) => Promise<unknown>;
    remaining: typeof withoutNote;
  }>([
    {
      name: "a note",
      remove: (pages, { note }) =>
        pages.deleteAnnotationByContentId(note, { user_id: owner.id }),
      remaining: withoutNote,
    },
    {
      name: "the notes of a page",
      remove: (pages, { page }) =>
        pages.deleteAnnotationsForPage(page, { user_id: owner.id }),
      remaining: withoutNote,
    },
    {
      name: "a page",
      remove: (pages, { page }) =>
        pages.deletePageForUser(page, { user_id: owner.id }),
      remaining: withoutPage,
    },
  ])(
    "leaves no row of $name, and keeps each highlight that is used elsewhere",
    async ({ remove, remaining }) => {
      const results: unknown[] = [];
      for (let stopAfter = 1, stopped = true; stopped; stopAfter += 1) {
        const ids = await addNoteWithSharedHighlights();
        stopped = await isStopped(remove(createPages({ stopAfter }), ids));
        if (stopped) await remove(createPages(), ids);
        results.push({ stopAfter, stopped, ...(await readRows(ids)) });
      }
      expect(results.length).toBeGreaterThan(2);
      expect(results).toEqual(
        results.map((_, index) => ({
          stopAfter: index + 1,
          stopped: index + 1 < results.length,
          ...remaining,
        })),
      );
    },
  );
});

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
    const beforeDelete = () => {
      waiting += 1;
      if (waiting === nextPages.length) bothWritten.resolve();
      return bothWritten.promise;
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
