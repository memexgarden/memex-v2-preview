import * as contentEntityWrites from "@app/common/features/page-interactions/storage/content-entity-write-storage";
import {
  offloadContentBodies,
  type PageBodyStorage,
} from "../utils/offload-content-bodies";

/**
 * The metadata writes that the common page Storage uses on the server. Each one
 * moves stored page HTML, full text and media transcripts to object storage
 * first, so metadata only ever holds their references (see content-bodies/types).
 */
export function createContentEntityMetadataWrites(
  contentBodies: PageBodyStorage,
): contentEntityWrites.ContentEntityMetadataWrites {
  return {
    createContentEntity: async (db, params) =>
      contentEntityWrites.createContentEntity(db, {
        ...params,
        metadata: params.metadata
          ? await offloadContentBodies({
              contentBodies,
              contentEntityId: params.id,
              metadata: params.metadata,
            })
          : params.metadata,
      }),
    updateContentEntity: async (db, params) =>
      contentEntityWrites.updateContentEntity(db, {
        ...params,
        data: await offloadContentBodies({
          contentBodies,
          contentEntityId: params.contentEntityId,
          metadata: params.data,
        }),
      }),
    updateContentEntityMetadataRecord: async (db, params) =>
      contentEntityWrites.updateContentEntityMetadataRecord(db, {
        ...params,
        metadata: await offloadContentBodies({
          contentBodies,
          contentEntityId: params.contentEntityId,
          metadata: params.metadata,
        }),
      }),
    updateContentEntityMetadataPatch: async (db, params) =>
      contentEntityWrites.updateContentEntityMetadataPatch(db, {
        ...params,
        patch: await offloadContentBodies({
          contentBodies,
          contentEntityId: params.contentEntityId,
          metadata: params.patch,
        }),
      }),
    patchContentEntityMediaEntry: async (db, params) => {
      const { media } = await offloadContentBodies({
        contentBodies,
        contentEntityId: params.contentEntityId,
        metadata: { media: [params.patch] },
      });
      const patch = media[0] as Record<string, unknown>;
      // The entry patch is merged into the stored entry, so a cleared
      // transcript has to clear the stored reference explicitly.
      if (
        params.patch.transcript !== undefined &&
        !("transcript_ref" in patch)
      ) {
        patch.transcript_ref = null;
      }
      return contentEntityWrites.patchContentEntityMediaEntry(db, {
        ...params,
        patch,
      });
    },
  };
}
