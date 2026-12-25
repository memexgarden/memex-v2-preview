import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

/** A signed-in account with one saved page and the ID of a tag that is not stored yet. */
async function setup() {
  const app = await setupSharedReadApp();
  const { cloud, first, modules, paths, sql } = app;
  const userId = first.user.id;
  const url = `https://example.com/${crypto.randomUUID()}`;
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities (type, external_id, metadata) values ('web', $1, jsonb_build_object('url', $1::text)) returning id",
    [url],
  );
  const contentId = rows[0].id;
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web')",
    [userId, contentId],
  );
  const tagId = crypto.randomUUID();
  const librarySaves: string[] = [];
  cloud.setMockResponse("save-user-library-entry", async () => {
    librarySaves.push(contentId);
    return { ok: true };
  });
  paths.length = 0;
  return {
    ...app,
    librarySaves,
    attach: () =>
      modules.pageInteractions.addTagRelationship({
        contentEntityId: contentId,
        tagId,
        startSaveIfMissing: true,
      }),
    storeTag: () =>
      sql.query(
        "insert into public.user_tags (id, user_id, name) values ($1, $2, 'Baking')",
        [tagId, userId],
      ),
    storedTagIds: async () => {
      const stored = await sql.query<{ tag_id: string }>(
        "select tag_id from public.user_content_entity_tags where user_id = $1 and content_entity_id = $2",
        [userId, contentId],
      );
      return stored.rows.map((row) => row.tag_id);
    },
    tagWrites: () =>
      paths.filter((path) => path === "user_content_entity_tags").length,
    tagId,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("saves the library entry once when the database rejects the first tag write", async () => {
  const consoleCalls = installExpectedConsoleCallTracker([
    {
      method: "error",
      messageIncludes: "user_content_entity_tags_tag_id_fkey",
    },
  ]);
  onTestFinished(() => consoleCalls.restore());
  const app = await setup();
  const rejected = app.holdNext("user_content_entity_tags");
  const outcome = app.attach();
  // The tag is missing, so the foreign key rejects the first write.
  await rejected.reached;
  expect(await app.storedTagIds()).toEqual([]);
  await app.storeTag();
  rejected.release();

  await outcome;

  expect(await app.storedTagIds()).toEqual([app.tagId]);
  expect(app.tagWrites()).toBe(2);
  expect(app.librarySaves).toHaveLength(1);
}, 30_000);

it("does not repeat a stored tag write when its readback fails", async () => {
  const app = await setup();
  await app.storeTag();
  const write = app.holdNext("user_content_entity_tags");
  const outcome = app.attach().catch((error: unknown) => error);
  await write.reached;
  const readback = app.holdNext("get_content_entities");
  write.release();
  await readback.reached;
  readback.fail(new Error("The connection closed"));

  expect(await outcome).toMatchObject({
    message: expect.stringContaining("The connection closed"),
  });

  expect(await app.storedTagIds()).toEqual([app.tagId]);
  expect(app.tagWrites()).toBe(1);
}, 30_000);

it("reports recent tags that cannot be stored, and keeps the tag as saved", async () => {
  const app = await setup();
  await app.storeTag();
  // The message matches a retryable write error, so only the retry scope protects the write.
  const failure = new Error("Content entity not found for id tag-usage");
  vi.spyOn(app.webExtAPIs.storage.local, "set").mockRejectedValue(failure);

  const captureError = vi.spyOn(app.services.errorHandling, "captureError");

  await app.attach();

  expect(captureError.mock.calls).toEqual([
    [
      failure,
      { context: "page-interactions:record-tag-usage", errorClass: "yellow" },
    ],
  ]);

  expect(await app.storedTagIds()).toEqual([app.tagId]);
  expect(app.tagWrites()).toBe(1);
}, 30_000);

it("does not save a tagged page in an account that signs in while its tab is read", async () => {
  const app = await setup();
  const pageSaves: unknown[] = [];
  app.cloud.setMockResponse("save-content-entity", async (input: unknown) => {
    pageSaves.push(input);
    throw new Error("No page save is expected");
  });
  const url = `https://example.com/${crypto.randomUUID()}`;
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vi.spyOn(app.webExtAPIs.tabs, "get").mockImplementation((async () => {
    reached.resolve();
    await release.promise;
    return { id: 1, url };
  }) as never);
  const outcome = app.modules.pageInteractions.addTagRelationship
    .call({ rpcContext: { callingTabId: 1 } } as never, {
      contentEntityId: url,
      tagId: app.tagId,
      startSaveIfMissing: true,
    })
    .catch((error: unknown) => error);
  await reached.promise;
  await app.switchTo(app.second);
  release.resolve();

  // The next attempt stops because the account changed.
  expect(await outcome).toMatchObject({
    message:
      "Your account changed. Check which account is signed in, then try again.",
  });
  expect(pageSaves).toEqual([]);
}, 30_000);
