import { describe, expect, it } from "vitest";
import type {
  ContentEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import {
  NAMED_ENTITY_ID,
  NOTE_ID,
  TAG_ID,
  USER,
  compactTag,
  createSearchBackgroundHarness,
  first,
  note,
  second,
} from "./test-search-background-module";

describe("related content of search results", () => {
  const references = (
    values: Partial<ContentReferences>,
  ): Partial<ContentReferences> => ({
    contentEntities: [],
    tagEntities: [],
    ...values,
  });

  it("merges the notes, tags and named entities of each result", async () => {
    const associations = { [first.id]: [{ id: NAMED_ENTITY_ID }] };
    const { client, storageCalls } = await createSearchBackgroundHarness({
      storage: {
        "pageInteractions.loadSearchRelatedAnnotationsForResults": {
          annotationEntities: [],
          referencedEntities: [],
          referencesByContentEntityId: {},
        },
        "pageInteractions.getNamedEntityAssociationsForContent": associations,
        "pageInteractions.getReferencesForUserLibraryEntry": (
          _userId: string,
          resultId: string,
        ) =>
          resultId === first.id
            ? references({
                contentEntities: [note],
                tagEntities: [compactTag],
              })
            : references({}),
      },
    });
    const related = await client.search.enrichSearchResultsRelatedContent({
      results: [first, second],
      includeTags: true,
      includeNotes: true,
      includeNamedEntities: true,
    });
    expect(Object.keys(related.noteEntitiesByResultId)).toEqual([first.id]);
    expect(related.noteEntitiesByResultId[first.id]).toEqual([note]);
    expect(related.referencedTags).toMatchObject([
      { id: TAG_ID, name: "talks", user_id: USER.uid },
    ]);
    expect(related.referencedEntities).toEqual([note]);
    expect(related.referencesByContentEntityId).toMatchObject({
      [first.id]: { contentEntityIds: [{ id: NOTE_ID }], tagIds: [TAG_ID] },
    });
    expect(related.namedEntitiesByResultId).toEqual(associations);
    expect(
      storageCalls.find((call) =>
        call.name.endsWith("loadSearchRelatedAnnotationsForResults"),
      )?.args,
    ).toMatchObject([
      { results: [{ id: first.id }, { id: second.id }], user_id: USER.uid },
      { projection: {} },
    ]);
  });

  it("gives no tags to a caller that asks only for the notes", async () => {
    const { client } = await createSearchBackgroundHarness({
      storage: {
        "pageInteractions.loadSearchRelatedAnnotationsForResults": {
          annotationEntities: [],
          referencedEntities: [],
          referencesByContentEntityId: {},
        },
        "pageInteractions.getReferencesForUserLibraryEntry": references({
          contentEntities: [note],
          tagEntities: [compactTag],
        }),
      },
    });
    const related = await client.search.enrichSearchResultsRelatedContent({
      results: [first],
      includeNotes: true,
    });
    expect(related.referencedTags).toEqual([]);
    expect(related.referencesByContentEntityId[first.id]?.tagIds).toEqual([]);
  });

  it("loads only the references of a chat thread that the results do not have", async () => {
    const thread = {
      id: "f3c9a7f0-3e0f-4f6d-9a52-2e1b7c1d5e05",
      type: "chatThread",
      reference_content_ids: [first.id, second.id],
    } as unknown as ContentEntity;
    const { client, storageCalls } = await createSearchBackgroundHarness({
      storage: { "pageInteractions.getContentEntitiesByIds": [second] },
    });
    const related = await client.search.loadSearchExtraEntities({
      results: [thread, first],
    });
    expect(storageCalls).toEqual([
      {
        name: "pageInteractions.getContentEntitiesByIds",
        args: [[second.id], { user_id: USER.uid, includeSelectors: true }],
      },
    ]);
    expect(related.extraEntities).toEqual([]);
    expect(
      related.referencesByContentEntityId[thread.id]?.contentEntityIds.map(
        (reference) => reference.id,
      ),
    ).toEqual([first.id, second.id]);
  });

  it("loads the quoted post of a result as an extra entity", async () => {
    const quoted = { ...second, id: "quoted" };
    const { client, storageCalls } = await createSearchBackgroundHarness({
      storage: { "pageInteractions.getDirectContentEntitiesByIds": [quoted] },
    });
    const related = await client.search.enrichSearchResultsRelatedContent({
      results: [
        { id: "post", type: "twitter", quote_tweet: quoted.id } as never,
      ],
    });
    expect(storageCalls).toEqual([
      {
        name: "pageInteractions.getDirectContentEntitiesByIds",
        args: [[quoted.id], { user_id: USER.uid }],
      },
    ]);
    expect(related.extraEntities).toEqual([quoted]);
  });

  it("reads nothing without a user or without results", async () => {
    const signedOut = await createSearchBackgroundHarness({ user: null });
    const signedIn = await createSearchBackgroundHarness();
    const empty = {
      extraEntities: [],
      referencesByContentEntityId: {},
      annotationEntities: [],
      referencedEntities: [],
      referencedTags: [],
      noteEntitiesByResultId: {},
      namedEntitiesByResultId: {},
    };
    expect(
      await signedOut.client.search.enrichSearchResultsRelatedContent({
        results: [first],
        includeNotes: true,
      }),
    ).toEqual(empty);
    expect(
      await signedIn.client.search.enrichSearchResultsRelatedContent({
        results: [],
        includeNotes: true,
      }),
    ).toEqual(empty);
    expect([...signedOut.storageCalls, ...signedIn.storageCalls]).toEqual([]);
  });
});
