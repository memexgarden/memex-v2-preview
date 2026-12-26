import { keepEmbeddedChunkRoles } from "../shared/embedded-chunk-roles";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexLinkedInCompanyContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    selectEmbeddings: (embeddings) =>
      keepEmbeddedChunkRoles("linkedinCompany", embeddings),
    embeddingErrorLabel: "LinkedIn company embedding error:",
  });
