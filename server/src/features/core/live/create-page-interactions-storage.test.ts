import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import type { BackendDatabase } from "../database/database";
import { createPageInteractionsStorage } from "./create-page-interactions-storage";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CONTENT_ID = "22222222-2222-4222-8222-222222222222";
const HTML = "<main>Saved page</main>";
const TRANSCRIPT = { en: [{ start: 0, end: 2, text: "First words" }] };

type StoredRow = {
  type: ContentEntity["type"];
  user_id: string | null;
  metadata: Record<string, unknown>;
};

/** The real Storage on a database client that answers reads with `row` and records writes. */
function createWorld(row: StoredRow | null = null) {
  const writes: Array<{ target: string; body: Record<string, unknown> }> = [];
  const objects = new Map<string, string>();
  const db = createClient<BackendDatabase>("http://database.test", "key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const target = new URL(String(input)).pathname.split("/").at(-1) ?? "";
        if (init?.method === "GET") {
          return Response.json(row ? [{ id: CONTENT_ID, ...row }] : []);
        }
        writes.push({ target, body: JSON.parse(String(init?.body)) });
        return new Response(null, { status: 204 });
      },
    },
  });
  const contentBodies = new ContentBodyStorage({
    objectStorage: {
      upload: async ({ path, body }) => {
        objects.set(path, new TextDecoder().decode(body as Uint8Array));
        return { data: { path }, error: null };
      },
    } as Partial<ObjectStorageServiceInterface> as ObjectStorageServiceInterface,
    openObjectReads: () => {
      throw new Error("The test reads no stored object");
    },
  });
  const storage = createPageInteractionsStorage({
    db,
    getServerTimestamp: () => 0,
    contentBodies,
  });
  return { storage, writes, objects };
}

type World = ReturnType<typeof createWorld>;

const ownedPage: StoredRow = {
  type: "web",
  user_id: USER_ID,
  metadata: { title: "Before" },
};

const pageWithBodies = {
  id: CONTENT_ID,
  type: "web",
  title: "After",
  url: "https://example.com/",
  normalized_url: "example.com",
  created_at: 1,
  updated_at: 1,
  html: HTML,
  media: [{ type: "video", transcript: TRANSCRIPT }],
} as unknown as ContentEntity;

const { html, media } = pageWithBodies as unknown as {
  html: string;
  media: unknown[];
};

const metadataWrites: Array<{
  name: string;
  row: StoredRow | null;
  target: string;
  metadataKey: string;
  write: (storage: World["storage"]) => Promise<unknown>;
}> = [
  {
    name: "saveContentEntity of new content",
    row: null,
    target: "content_entities",
    metadataKey: "metadata",
    write: (storage) =>
      storage.saveContentEntity({ data: pageWithBodies, userId: USER_ID }),
  },
  {
    name: "saveContentEntity of stored content",
    row: ownedPage,
    target: "memex_write_content_entity_metadata",
    metadataKey: "p_metadata",
    write: (storage) =>
      storage.saveContentEntity({ data: pageWithBodies, userId: USER_ID }),
  },
  {
    name: "updateContentEntity",
    row: ownedPage,
    target: "memex_write_content_entity_metadata",
    metadataKey: "p_metadata",
    write: (storage) =>
      storage.updateContentEntity({
        userId: USER_ID,
        contentEntityId: CONTENT_ID,
        data: { html, media },
      }),
  },
  {
    name: "patchContentEntityMetadata",
    row: ownedPage,
    target: "update_content_entity_metadata_preserving_import_progress",
    metadataKey: "p_metadata",
    write: (storage) =>
      storage.patchContentEntityMetadata({
        contentEntityId: CONTENT_ID,
        patch: { html, media },
      }),
  },
  {
    name: "upsertContentEntity",
    row: null,
    target: "content_entities",
    metadataKey: "metadata",
    write: (storage) =>
      storage.upsertContentEntity({
        row: {
          id: CONTENT_ID,
          type: "web",
          metadata: {
            html,
            media: [{ type: "video", transcript: TRANSCRIPT }],
          },
        },
      }),
  },
];

describe("page metadata writes of the backend", () => {
  it.each(metadataWrites)(
    "$name moves the page bodies to object storage",
    async ({ row, target, metadataKey, write }) => {
      const { storage, writes, objects } = createWorld(row);

      await write(storage);

      const written = writes.filter((entry) => entry.target === target);
      expect(written).toHaveLength(1);
      const metadata = written[0]?.body[metadataKey] as {
        html_ref: { path: string };
        media: Array<{ transcript_ref: { path: string } }>;
      };
      expect(JSON.stringify(writes)).not.toContain("Saved page");
      expect(JSON.stringify(writes)).not.toContain("First words");
      expect(objects.get(metadata.html_ref.path)).toBe(HTML);
      expect(
        JSON.parse(
          objects.get(metadata.media[0]?.transcript_ref.path ?? "") ?? "null",
        ),
      ).toEqual(TRANSCRIPT);
    },
  );

  it("moves the transcript of one media entry to object storage", async () => {
    const { storage, writes, objects } = createWorld(ownedPage);

    await storage.patchContentEntityMediaEntry({
      contentEntityId: CONTENT_ID,
      mediaIndex: 0,
      patch: { transcript: TRANSCRIPT },
    });

    const patch = writes[0]?.body.p_media_patch as {
      transcript_ref: { path: string };
    };
    expect(patch).not.toHaveProperty("transcript");
    expect(
      JSON.parse(objects.get(patch.transcript_ref.path) ?? "null"),
    ).toEqual(TRANSCRIPT);
  });

  it("clears the stored transcript of one media entry", async () => {
    const { storage, writes } = createWorld(ownedPage);

    await storage.patchContentEntityMediaEntry({
      contentEntityId: CONTENT_ID,
      mediaIndex: 0,
      patch: { transcript: null },
    });

    expect(writes[0]?.body.p_media_patch).toEqual({ transcript_ref: null });
  });

  it("does not read an absent transcript as a page body", async () => {
    const { storage, writes } = createWorld();

    // Page bodies need an ID, so this write fails if the empty key counts.
    await storage.upsertContentEntity({
      row: {
        type: "web",
        metadata: { media: [{ type: "video", transcript: undefined }] },
      },
    });

    expect(writes[0]?.body.metadata).toEqual({ media: [{ type: "video" }] });
  });

  it("refuses a page body for content without an ID", async () => {
    const { storage, writes } = createWorld();

    await expect(
      storage.upsertContentEntity({ row: { type: "web", metadata: { html } } }),
    ).rejects.toThrow("known id");
    expect(writes).toEqual([]);
  });
});
