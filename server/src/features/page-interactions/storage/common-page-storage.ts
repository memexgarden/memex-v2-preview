import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { ContentEntityMissingError } from "../types";

/**
 * The common page Storage as the server uses it. The common metadata patch
 * fails with a plain error for a missing row. Callers here must tell deleted
 * content from other failures.
 */
export class CommonPageStorage extends PageInteractionsStorage {
  override async getContentEntityMetadataForPatch(contentEntityId: string) {
    const entity = await super.getContentEntityMetadataForPatch(
      contentEntityId,
    );
    if (!entity) throw new ContentEntityMissingError(contentEntityId);
    return entity;
  }
}
