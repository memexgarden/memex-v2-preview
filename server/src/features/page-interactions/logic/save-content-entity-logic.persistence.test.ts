import { describe, expect, test } from "vitest";
import {
  mapSelectorLibraryIdDeterministic,
  mapSharedSegmentContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import { saveContentEntity } from "./save-content-entity-logic";
import {
  createTestSaveContentBackend,
  TEST_REQUEST_ID,
  TEST_STORED_CONTENT_ID,
  TEST_USER_ID,
} from "./test-save-content-backend";

const PAGE_URL = "https://en.wikipedia.org/wiki/Sourdough";
const pageId = "5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b";
const selectorId = "6c1d2e3f-4051-4b62-9c73-8d9e0f1a2b3c";
const libraryId = "7d2e3f40-5162-4c73-8d84-9e0f1a2b3c4d";
const storage = (method: string) => `storage.pageInteractions.${method}`;
const page = { type: "web", url: PAGE_URL };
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

  test("charges the library row and does not check credits for content in the library", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        "workflow.saveBilling.resolveLibrarySaveChargeMicros": async () => 500,
        [storage("getContentEntityByExternalId")]: async () => ({
          ...page,
          id: pageId,
        }),
        [storage("findUserLibraryEntry")]: async () => ({ id: libraryId }),
      },
    });

    await save(backend, { data: page });

    expect(
      backend.inputsOf("workflow.saveBilling.assertCanStartSaveStep"),
    ).toEqual([]);
    expect(backend.inputsOf(storage("saveUserLibraryEntry"))).toEqual([
      expect.objectContaining({ contentEntityId: pageId, chargeMicros: 500 }),
    ]);
  });

  test("gives a personal page copy its own ID and owner", async () => {
    const backend = createTestSaveContentBackend();
    const copy = {
      ...page,
      external_id: "sourdough",
      public_web_scope: "user-scoped-web",
      public_web_detection_evidence: [{ type: "public-fetch-failed" }],
    };
    const personalId = await mapUserOwnedContentIdDeterministic({
      userId: TEST_USER_ID,
      type: "web",
      externalId: "sourdough",
    });

    const { entity } = await save(backend, { data: copy });

    expect(entity).toMatchObject({ contentEntityId: personalId });
    expect(
      backend.inputsOf(storage("getDirectContentEntitiesByIds"))[0],
    ).toEqual([[personalId], { user_id: TEST_USER_ID }]);
    expect(
      backend.inputsOf(storage("assignContentOwnerIfUnownedOrMatching")),
    ).toEqual([
      {
        contentEntityId: personalId,
        contentType: "web",
        publicWebScope: "user-scoped-web",
        userId: TEST_USER_ID,
      },
    ]);
  });

  test("stops when another user owns the personal page copy", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        [storage("assignContentOwnerIfUnownedOrMatching")]: async () => false,
      },
    });

    await expect(
      save(backend, {
        data: {
          ...page,
          public_web_scope: "user-scoped-web",
          public_web_detection_evidence: [{ type: "public-fetch-failed" }],
        },
      }),
    ).rejects.toThrow("Could not establish ownership of the personal page");
    expect(backend.inputsOf(storage("saveUserLibraryEntry"))).toEqual([]);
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
    const backend = createTestSaveContentBackend();

    await save(backend, { data: segment });
    await expect(
      save(backend, { data: { ...segment, id: selectorId } }),
    ).rejects.toThrow("Selector content ID mismatch");

    expect(backend.inputsOf(storage("upsertContentEntity"))).toEqual([
      {
        row: expect.objectContaining({
          id: contentEntityId,
          external_id: "sourdough",
        }),
        ignoreDuplicates: true,
      },
    ]);
    expect(backend.inputsOf(storage("saveUserLibraryEntry"))).toEqual([
      expect.objectContaining({
        contentEntityId,
        userLibraryId: await mapSelectorLibraryIdDeterministic({
          userId: TEST_USER_ID,
          sharedContentId: contentEntityId,
        }),
      }),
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
        [storage("getStoredContentEntity")]: async () => ({
          id: selectorId,
          type: "selector",
          user_id: TEST_USER_ID,
        }),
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
    const backend = createTestSaveContentBackend({
      respond: {
        [storage("getStoredContentEntity")]: async () => ({
          id: selectorId,
          type: "selector",
          user_id: TEST_USER_ID,
        }),
      },
    });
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
    const respond = {
      [storage("findUserLibraryEntry")]: async () => ({ id: libraryId }),
    };
    const payload = {
      data: page,
      sourceContentId: pageId,
      unsavedReferences: [
        { clientReferenceId: selectorId, relationship_type: "reference" },
        { clientReferenceId: "not-linked" },
      ],
    };
    const backend = createTestSaveContentBackend({ respond });

    await save(backend, payload);

    expect(backend.inputsOf(storage("saveUserLibraryReference"))).toEqual([
      {
        userId: TEST_USER_ID,
        sourceLibraryId: libraryId,
        targetLibraryId: TEST_STORED_CONTENT_ID,
      },
    ]);
    expect(
      backend.inputsOf(storage("upsertContentEntityRelationship")),
    ).toEqual([
      {
        sourceContentId: selectorId,
        targetContentId: TEST_STORED_CONTENT_ID,
        relationshipType: "reference",
      },
    ]);
    await expect(save(createTestSaveContentBackend(), payload)).rejects.toThrow(
      `Source content entry not found for id: ${pageId}`,
    );
  });

  test("adds only the missing publish date to a stored page", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        [storage("saveContentEntity")]: async () => ({
          contentEntityId: pageId,
          isNew: false,
        }),
        [storage("getContentEntitiesByIds")]: async () => [
          { ...page, id: pageId },
        ],
      },
    });

    await save(backend, {
      data: { ...page, title: "Sourdough", published_at: 1_076_000_000_000 },
    });

    expect(backend.inputsOf(storage("updateContentEntity"))).toEqual([
      {
        userId: TEST_USER_ID,
        contentEntityId: pageId,
        data: { published_at: 1_076_000_000_000 },
      },
    ]);
  });
});
