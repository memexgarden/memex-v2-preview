import { describe, expect, test } from "vitest";
import {
  mapPublicWebContentIdDeterministic,
  mapSelectorLibraryIdDeterministic,
  mapSharedSegmentContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { saveContentEntity } from "./save-content-entity-logic";
import {
  createTestSaveContentBackend,
  TEST_REQUEST_ID,
  TEST_USER_ID,
} from "./test-save-content-backend";
import { useSaveContentDatabase } from "./test-save-content-database";

const content = useSaveContentDatabase();
const PAGE_URL = "https://en.wikipedia.org/wiki/Sourdough";
const pageId = "5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b";
const pageKey = getContentIdForUrl(PAGE_URL);
/** The ID of the copy of the page that all users share. */
const sharedPageId = await mapPublicWebContentIdDeterministic({
  externalId: pageKey,
});
const selectorId = "6c1d2e3f-4051-4b62-9c73-8d9e0f1a2b3c";
const libraryId = "7d2e3f40-5162-4c73-8d84-9e0f1a2b3c4d";
const storage = (method: string) => `storage.pageInteractions.${method}`;
const page = { type: "web", url: PAGE_URL };
/** The server cannot fetch the page, so the save keeps the copy of the browser. */
const pageFromBrowser = {
  ...page,
  html: `<article><p>${"Feed the starter twice a day. ".repeat(20)}</p></article>`,
};
const refusedPage = {
  "services.pageInteractions.fetchPublicUrlResponse": async () => ({
    response: new Response(null, { status: 403 }),
    bytes: new Uint8Array(),
  }),
};
const addSharedPage = (inLibrary = false) =>
  content.addContent({
    id: sharedPageId,
    type: "web",
    externalId: pageKey,
    metadata: { url: PAGE_URL, public_web_scope: "shared-public-web" },
    inLibrary,
  });
const save = (
  backend: ReturnType<typeof createTestSaveContentBackend>,
  payload: object,
) => saveContentEntity(payload as never, backend.deps);

describe("the rows that a save writes", () => {
  test("needs a user, except for shared content that is not billed", async () => {
    const backend = createTestSaveContentBackend({ userId: null });

    await expect(save(backend, { data: page })).rejects.toThrow(
      "Authentication required",
    );
    await expect(
      save(backend, { data: page, skipUserLibrary: true }),
    ).rejects.toThrow("Authentication required");
    await save(backend, {
      data: page,
      skipUserLibrary: true,
      skipBilling: true,
    });

    expect(backend.inputsOf(storage("saveContentEntity"))).toHaveLength(1);
    expect(backend.inputsOf(storage("saveUserLibraryEntry"))).toEqual([]);
  });

  test("checks the credits before it stores a chargeable save", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        "workflow.saveBilling.resolveLibrarySaveChargeMicros": async () => 500,
        "workflow.saveBilling.assertCanStartSaveStep": async () => {
          throw new Error("No credits");
        },
      },
    });

    await expect(save(backend, { data: page })).rejects.toThrow("No credits");

    expect(backend.inputsOf(storage("saveContentEntity"))).toEqual([]);
    expect(
      backend.inputsOf(
        "workflow.contentProcessing.failCurrentContentProcessingStage",
      ),
    ).toEqual([{ requestId: TEST_REQUEST_ID, error: new Error("No credits") }]);
  });

  test("does not charge or check credits for content in the library", async () => {
    const backend = content.createBackend({
      respond: {
        "workflow.saveBilling.resolveLibrarySaveChargeMicros": async () => 500,
      },
    });

    await addSharedPage(true);

    await save(backend, { data: page });

    expect(
      backend.inputsOf("workflow.saveBilling.assertCanStartSaveStep"),
    ).toEqual([]);
    expect(await content.readLibrary()).toMatchObject([
      { content_id: sharedPageId },
    ]);
  });

  test("gives a personal page copy its own ID and owner", async () => {
    const backend = content.createBackend({ respond: refusedPage });
    const personalId = await mapUserOwnedContentIdDeterministic({
      userId: content.userId,
      type: "web",
      externalId: pageKey,
    });

    const { entity } = await save(backend, { data: pageFromBrowser });

    expect(entity).toMatchObject({ contentEntityId: personalId });
    expect(await content.readContent()).toMatchObject([
      { id: personalId, type: "web", user_id: content.userId },
    ]);
  });

  test("saves a chat that was stored twice to the entry in the library", async () => {
    const url = "https://chatgpt.com/c/5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b";
    const stored = {
      type: "chatgpt",
      externalId: getContentIdForUrl(url),
      owner: content.userId,
      metadata: { url, title: "Old" },
    };
    const other = await content.addContent(stored);
    const inLibrary = await content.addContent({ ...stored, inLibrary: true });

    await save(content.createBackend(), {
      data: { type: "chatgpt", url, title: "New" },
    });

    const rows = await content.readContent();
    expect(rows.map(({ id, metadata }) => [id, metadata.title])).toEqual([
      [other, "Old"],
      [inLibrary, "New"],
    ]);
    expect(await content.readLibrary()).toMatchObject([
      { content_id: inLibrary },
    ]);
  });

  test("stops when another user owns the personal page copy", async () => {
    const backend = content.createBackend({ respond: refusedPage });
    const owner = await content.createUser();
    await content.addContent({
      id: await mapUserOwnedContentIdDeterministic({
        userId: content.userId,
        type: "web",
        externalId: pageKey,
      }),
      type: "web",
      externalId: pageKey,
      owner,
      metadata: { public_web_scope: "user-scoped-web" },
    });

    await expect(save(backend, { data: pageFromBrowser })).rejects.toThrow(
      "Could not establish ownership of the personal page",
    );
    expect(await content.readContent()).toMatchObject([{ user_id: owner }]);
    expect(await content.readLibrary()).toEqual([]);
  });

  test("saves a book under the ID of a known alias", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        "storage.books.findBookContentIdByAliasKeys": async () => pageId,
      },
    });

    const { entity } = await save(backend, {
      data: { type: "book", title: "Moby Dick", isbn_13: ["9780142437247"] },
    });

    expect(entity).toMatchObject({ contentEntityId: pageId });
    expect(backend.inputsOf(storage("saveContentEntity"))).toEqual([]);
    expect(backend.inputsOf(storage("updateContentEntity"))).toHaveLength(1);
    expect(
      backend.inputsOf("storage.books.upsertBookIdentityAliases")[0],
    ).toEqual([
      expect.objectContaining({ bookContentId: pageId, aliasSource: "isbn" }),
    ]);
  });

  test("finds the ID of a TikTok short link and refuses other links", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        "services.pageInteractions.fetchRedirectResponse": async () => ({
          url: "https://www.tiktok.com/@scout2015/video/6718335390845095173",
        }),
        "tiktok.getTiktokVideoCoreData": async () => ({ type: "tiktok" }),
      },
    });
    const video = (original_url: string) => ({
      data: { type: "tiktok", media: [{ type: "video", original_url }] },
    });

    await save(backend, video("https://vm.tiktok.com/ZMabc/"));
    await expect(save(backend, video("https://example.com/v"))).rejects.toThrow(
      "Only TikTok video URLs are supported",
    );

    expect(
      backend
        .inputsOf("tiktok.getTiktokVideoCoreData")
        .map((input) => input[0]),
    ).toEqual(["6718335390845095173"]);
  });

  test("gives a transcript segment the same ID for each user", async () => {
    const segment = {
      type: "selector",
      selector_type: "text_chunk",
      external_id: "sourdough",
      position: 3,
      quote: "Sourdough is a type of bread",
    };
    const contentEntityId = await mapSharedSegmentContentIdDeterministic({
      externalId: "sourdough",
      fieldKey: "pageChunk",
      index: 3,
      text: segment.quote,
    });
    const backend = content.createBackend();

    await save(backend, { data: segment });
    await expect(
      save(backend, { data: { ...segment, id: selectorId } }),
    ).rejects.toThrow("Selector content ID mismatch");

    expect(await content.readContent()).toMatchObject([
      { id: contentEntityId, external_id: "sourdough" },
    ]);
    expect(await content.readLibrary()).toEqual([
      {
        id: await mapSelectorLibraryIdDeterministic({
          userId: content.userId,
          sharedContentId: contentEntityId,
        }),
        content_id: contentEntityId,
      },
    ]);
  });

  test("stores an internal selector without an owner and links it to its page", async () => {
    const backend = createTestSaveContentBackend({ userId: null });
    const internal = { skipUserLibrary: true, skipBilling: true };
    const data = {
      type: "selector",
      selector_type: "summary",
      external_id: "sourdough",
      target_id: pageId,
    };

    await save(backend, { data: { ...data, id: selectorId }, ...internal });

    expect(backend.inputsOf(storage("upsertContentEntity"))).toEqual([
      { row: expect.objectContaining({ id: selectorId, user_id: null }) },
    ]);
    expect(
      backend.inputsOf(storage("upsertContentEntityRelationship")),
    ).toEqual([
      {
        sourceContentId: selectorId,
        targetContentId: pageId,
        relationshipType: "chunks",
        replaceExistingTargets: true,
      },
    ]);
  });

  test("links a highlight to its page, keeps the user's colour and indexes it again", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        [storage("findUserLibraryEntry")]: async () => ({ id: libraryId }),
      },
    });

    await save(backend, {
      data: {
        id: selectorId,
        type: "selector",
        selector_type: "text_selector",
        target_id: pageId,
        color: 2,
      },
    });

    expect(backend.inputsOf(storage("setUserSelectorColor"))).toEqual([
      { userId: TEST_USER_ID, selectorId, color: 2 },
    ]);
    expect(backend.inputsOf(storage("saveUserLibraryReference"))).toEqual([
      {
        userId: TEST_USER_ID,
        sourceLibraryId: selectorId,
        targetLibraryId: libraryId,
        relationshipType: "selector",
        replaceExistingTargets: true,
      },
    ]);
    expect(
      backend.inputsOf("workflow.scheduleDirectIndexContentInvocation")[0],
    ).toEqual({
      contentEntityId: selectorId,
      contentType: "selector",
      force: true,
    });
  });

  test("links a highlight to a page outside the library, but not to a missing page", async () => {
    const highlight = {
      data: {
        id: selectorId,
        type: "selector",
        selector_type: "pdf_text",
        target_id: pageId,
      },
    };
    const backend = createTestSaveContentBackend();
    await save(backend, highlight);
    expect(
      backend.inputsOf(storage("upsertContentEntityRelationship")),
    ).toEqual([
      expect.objectContaining({
        sourceContentId: selectorId,
        targetContentId: pageId,
      }),
    ]);

    const missing = createTestSaveContentBackend({
      respond: { [storage("contentEntityExists")]: async () => false },
    });
    await expect(save(missing, highlight)).rejects.toThrow(
      `Selector target library entry not found for id: ${pageId}`,
    );
  });

  test("links the save to its source and to its references", async () => {
    const source = await content.addContent({ type: "image", inLibrary: true });
    const reference = await content.addContent({ type: "image" });
    const payload = {
      data: page,
      sourceContentId: source,
      unsavedReferences: [
        { clientReferenceId: reference, relationship_type: "reference" },
        { clientReferenceId: "not-linked" },
      ],
    };
    const backend = content.createBackend();

    await save(backend, payload);

    const links = await content.query(
      `select source_id, target_id, relationship_type
         from public.content_entities_relationships`,
    );
    expect(links).toHaveLength(2);
    expect(links).toContainEqual(
      expect.objectContaining({ source_id: source, target_id: sharedPageId }),
    );
    expect(links).toContainEqual({
      source_id: reference,
      target_id: sharedPageId,
      relationship_type: "reference",
    });
    await expect(
      save(backend, { ...payload, sourceContentId: reference }),
    ).rejects.toThrow(`Source content entry not found for id: ${reference}`);
  });

  test("adds only the missing publish date to a stored page", async () => {
    const backend = content.createBackend();
    await addSharedPage(true);
    const [before] = await content.readContent();

    await save(backend, {
      data: { ...page, title: "Sourdough", published_at: 1_076_000_000_000 },
    });

    expect(await content.readContent()).toEqual([
      {
        ...before,
        metadata: { ...before.metadata, published_at: 1_076_000_000_000 },
      },
    ]);
  });
});
