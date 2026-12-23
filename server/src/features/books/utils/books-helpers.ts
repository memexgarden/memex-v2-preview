import type { OpenLibraryDoc, OpenLibraryEditionDoc } from "../types";
import type { BookProviderMatchConfidence } from "../types";
import type { AuthorMatchStrength } from "./matching";

export type OpenLibraryTitleAuthorMatch = {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
  confidence: BookProviderMatchConfidence;
  editionSpecific: boolean;
  requiresFallbackRanking: boolean;
  authorMatchStrength: AuthorMatchStrength;
};
