import { Effect } from "effect";
import type { Tables } from "@app/common/features/core/database/database.types";
import { mapCanonicalChunkAnchorContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { attempt, attemptWrite } from "../../../core/utils/attempt";
import { persistSelectorChunks } from "./selector-chunks";
import type { IndexingContext } from "./types";

const INDEXING_DONE_STATUS = "indexing-done";
const AUTHOR_INDEX_WAIT_TIMEOUT_MS = 15_000;
const AUTHOR_INDEX_WAIT_INTERVAL_MS = 100;

type ContentType = Tables<"content_entities">["type"];

type Author = {
  type: ContentType;
  externalId: string;
};

type AuthorTitle = {
  type: ContentType;
  /** The saved field. It can be missing or have another type. */
  externalId: unknown;
  waitForIndexing: boolean;
  /** Metadata fields with the name. The first one that is a text counts. */
  titleFields: string[];
};

/** The author of a new save is often still in its own indexing. */
function waitForIndexedAuthor(
  context: IndexingContext,
  { type, externalId }: Author,
) {
  const { search } = context.deps.storage;
  return Effect.gen(function* () {
    const deadline = Date.now() + AUTHOR_INDEX_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const row = yield* attempt(() =>
        search.findContentEntityByTypeAndExternalId({ type, externalId }),
      );
      if (row?.id && row.lifecycle_status === INDEXING_DONE_STATUS) return row;
      yield* Effect.sleep(AUTHOR_INDEX_WAIT_INTERVAL_MS);
    }
    return null;
  });
}

/**
 * Links the title chunk of an author or community to the content. Search does
 * not find the content through this link: a name matches in its own text.
 */
export function linkAuthorTitle(
  context: IndexingContext,
  author: AuthorTitle,
): Effect.Effect<void, unknown> {
  const { deps, effectiveUserId } = context;
  const { type } = author;
  const externalId =
    typeof author.externalId === "string" ? author.externalId.trim() : "";
  return Effect.gen(function* () {
    if (!externalId) return;
    const row = author.waitForIndexing
      ? yield* waitForIndexedAuthor(context, { type, externalId })
      : yield* attempt(() =>
          deps.storage.search.findContentEntityByTypeAndExternalId({
            type,
            externalId,
          }),
        );
    const metadata = (row?.metadata ?? {}) as Record<string, unknown>;
    const title = author.titleFields
      .map((field) => metadata[field])
      .find((value): value is string => typeof value === "string")
      ?.trim();
    if (!row?.id || !title) return;

    // The same selector as in the author's own indexing. Both writers then wait
    // for each other at its row, and the chunk keeps one primary anchor.
    const selectorContentId = yield* attempt(() =>
      mapCanonicalChunkAnchorContentIdDeterministic({
        externalId,
        fieldKey: "title",
        index: 0,
      }),
    );
    yield* persistSelectorChunks({
      deps,
      userId: effectiveUserId,
      parentContentEntityId: row.id,
      parentContentType: type,
      skipStaleCleanup: true,
      selectorChunks: [
        {
          selectorContentId,
          selectorType: "title",
          chunkRole: "title",
          index: 0,
          fieldKey: "title",
          text: title,
          externalId,
        },
      ],
    });
    yield* attemptWrite(() =>
      deps.storage.pageInteractions.upsertContentEntityRelationship({
        sourceContentId: selectorContentId,
        targetContentId: context.row.id,
      }),
    );
  });
}
