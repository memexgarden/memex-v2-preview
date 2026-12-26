import { composePageInteractionsStorage } from "@app/common/features/core/live/compose-page-interactions-storage";
import {
  PageInteractionsStorage as CommonPageInteractionsStorage,
  type SearchRetrievalExecutor,
} from "@app/common/features/page-interactions/storage/page-interactions-storage";
import type { BackendDatabaseClient } from "../database/database";
import type { BackendStorageModules } from "../types";
import { createContentEntityMetadataWrites } from "../../page-interactions/storage/content-entity-metadata-write-storage";
import { PageInteractionsStorage } from "../../page-interactions/storage/page-interactions-storage";

/** The page Storage of the backend, for the service client or for one user's client. */
export function createPageInteractionsStorage(deps: {
  db: BackendDatabaseClient;
  getServerTimestamp: () => number;
  contentBodies: Pick<
    BackendStorageModules["contentBodies"],
    "offloadMetadataBodies"
  >;
  searchRetrievalExecutor?: SearchRetrievalExecutor;
}): BackendStorageModules["pageInteractions"] {
  const { db, contentBodies } = deps;
  return new PageInteractionsStorage({
    db,
    contentBodies,
    saveAnnotation: (client, params) =>
      new CommonPageInteractionsStorage({
        storage: client,
        getServerTimestamp: deps.getServerTimestamp,
      }).saveAnnotationWithRelationships(params),
    common: composePageInteractionsStorage(
      new CommonPageInteractionsStorage({
        storage: db,
        getServerTimestamp: deps.getServerTimestamp,
        searchRetrievalExecutor: deps.searchRetrievalExecutor,
        metadataWrites: createContentEntityMetadataWrites(contentBodies),
      }),
    ),
  });
}
