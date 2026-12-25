import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { isGloballySharedUserSelector } from "@app/common/features/page-interactions/utils/is-globally-shared-user-selector";
import { toCommonJson } from "../../core/utils/to-common-json";
import * as contentEntityWrites from "@app/common/features/page-interactions/storage/content-entity-write-storage";
import { ContentEntityIdTakenError } from "../utils/content-entity-id-taken-error";
import { hasCallerChosenId } from "../utils/has-caller-chosen-id";
import {
  offloadContentBodies,
  type PageBodyStorage,
} from "../utils/offload-content-bodies";

/**
 * The common write below replaces a stored row of any account. This one never
 * does: of two saves of a new ID at the same time, only one can store content.
 */
async function takeContentEntityId(
  db: CommonDataClient,
  content: Parameters<typeof contentEntityWrites.createContentEntity>[1] & {
    id: string;
  },
): Promise<void> {
  const { id, type, metadata } = content;
  const { data, error } = await db
    .from("content_entities")
    .upsert(
      {
        id,
        type,
        external_id: content.externalId,
        user_id: isGloballySharedUserSelector({ type, metadata })
          ? undefined
          : content.user_id,
        metadata: metadata ? toCommonJson(metadata) : undefined,
      },
      { onConflict: "id", ignoreDuplicates: true },
    )
    .select("id");
  if (error) throw error;
  if (data.length === 0) throw new ContentEntityIdTakenError(id);
}

/**
 * The metadata writes that the common page Storage uses on the server. Each one
 * moves stored page HTML, full text and media transcripts to object storage
 * first, so metadata only ever holds their references (see content-bodies/types).
 */
export function createContentEntityMetadataWrites(
  contentBodies: PageBodyStorage,
): contentEntityWrites.ContentEntityMetadataWrites {
  return {
    createContentEntity: async (db, params) => {
      const content = {
        ...params,
        metadata: params.metadata
          ? await offloadContentBodies({
              contentBodies,
              contentEntityId: params.id,
              metadata: params.metadata,
            })
          : params.metadata,
      };
      if (params.id && hasCallerChosenId(params.type)) {
        await takeContentEntityId(db, { ...content, id: params.id });
      }
      return contentEntityWrites.createContentEntity(db, content);
    },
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
