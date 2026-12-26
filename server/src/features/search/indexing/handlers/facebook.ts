import { extractFacebookEmbedText } from "../../extractors/types/facebook";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexFacebookContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractFacebookEmbedText(context.contentRow),
    embeddingErrorLabel: "Facebook embedding error:",
  });
