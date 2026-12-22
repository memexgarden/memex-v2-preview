import { composePageInteractionsStorage } from "@app/common/features/page-interactions/logic";
import type { SearchRetrievalExecutor } from "@app/common/features/page-interactions/storage";
import type { BackendDatabaseClient } from "../database/database";
import type { BackendStorageModules } from "../types";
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
  return composePageInteractionsStorage(new PageInteractionsStorage(deps));
}
