import { describe, expect, it, vi } from "vitest";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import type {
  ContentReferences,
  PageEntity,
} from "@app/common/features/page-interactions/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";

const RESULT_ID = "11111111-1111-4111-8111-111111111111";
const OWN_REFERENCE_ID = "22222222-2222-4222-8222-222222222222";
const SOCIAL_REFERENCE_ID = "33333333-3333-4333-8333-333333333333";

function page(id: string): PageEntity {
  return {
    id,
    type: "web",
    created_at: 1,
    updated_at: 1,
    title: `Page ${id}`,
    url: `https://example.com/${id}`,
    normalized_url: `example.com/${id}`,
  };
}

function referencesTo(referenceId: string): ContentReferences {
  return {
    contentEntities: [page(referenceId)],
    tagEntities: [],
    referencesByContentEntityId: {
      [RESULT_ID]: { contentEntityIds: [{ id: referenceId }], tagIds: [] },
    },
  };
}

// Any use of the database fails the test: only the replaced members can
// supply the page annotations.
const databaseWithoutAccess = new Proxy(
  {},
  {
    get(_target, key) {
      throw new Error(`Unexpected database access: ${String(key)}`);
    },
  },
) as CommonDataClient;

describe("PageInteractionsStorage.loadSearchRelatedAnnotationsForResults", () => {
  // The search reads these two members at call time, so a member that the owner
  // of the instance replaces after construction applies to the next search.
  it("uses page annotation members that were replaced after construction", async () => {
    const storage = new PageInteractionsStorage({
      storage: databaseWithoutAccess,
    });
    const getCurrentUserPageAnnotations = vi.fn(async () =>
      referencesTo(OWN_REFERENCE_ID),
    );
    const getSocialPageAnnotations = vi.fn(async () =>
      referencesTo(SOCIAL_REFERENCE_ID),
    );
    storage.getCurrentUserPageAnnotations = getCurrentUserPageAnnotations;
    storage.getSocialPageAnnotations = getSocialPageAnnotations;

    const result = await storage.loadSearchRelatedAnnotationsForResults({
      results: [page(RESULT_ID)],
      user_id: "user-1",
    });

    const expectedOptions = {
      includeRelationships: true,
      selectorScope: "annotation_references",
    };
    expect(getCurrentUserPageAnnotations).toHaveBeenCalledWith(
      [RESULT_ID],
      expectedOptions,
    );
    expect(getSocialPageAnnotations).toHaveBeenCalledWith(
      [RESULT_ID],
      expectedOptions,
    );
    expect(result.referencedEntities.map((entity) => entity.id)).toEqual([
      OWN_REFERENCE_ID,
      SOCIAL_REFERENCE_ID,
    ]);
    expect(result.referencesByContentEntityId[RESULT_ID]).toEqual({
      contentEntityIds: [{ id: OWN_REFERENCE_ID }, { id: SOCIAL_REFERENCE_ID }],
      tagIds: [],
    });
  });
});
