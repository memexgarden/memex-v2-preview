import { hasInlineContentBodies } from "@app/common/features/content-bodies/types";
import { isRecord } from "@app/common/features/page-interactions/utils/is-record";
import type { ContentBodyStorageInterface } from "../../content-bodies/types";

export type PageBodyStorage = Pick<
  ContentBodyStorageInterface,
  "offloadMetadataBodies"
>;

/** Moves the page bodies in `metadata` to object storage and returns metadata with their references. */
export async function offloadContentBodies<
  T extends Record<string, unknown>,
>(params: {
  contentBodies: PageBodyStorage;
  contentEntityId: string | null | undefined;
  metadata: T;
}): Promise<T> {
  const { contentBodies, contentEntityId, metadata } = params;
  // An absent transcript key is not a request to clear the stored one.
  const withoutUndefinedTranscripts = Array.isArray(metadata.media)
    ? {
        ...metadata,
        media: metadata.media.map((entry: unknown) => {
          if (
            !isRecord(entry) ||
            !("transcript" in entry) ||
            entry.transcript !== undefined
          ) {
            return entry;
          }
          const { transcript: _transcript, ...rest } = entry;
          return rest;
        }),
      }
    : metadata;
  if (!hasInlineContentBodies(withoutUndefinedTranscripts)) {
    return withoutUndefinedTranscripts;
  }
  if (!contentEntityId) {
    throw new Error(
      "Content bodies can only be stored for a content entity with a known id",
    );
  }
  return contentBodies.offloadMetadataBodies(
    contentEntityId,
    withoutUndefinedTranscripts,
  );
}
