import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import type { ViewerBackend } from "../types";
import { WebDocumentRenderer } from "../ui/web-renderer";
import { hasStaticDemoWebViewerHtml } from "./demo-pages";
import {
  type WebViewerDocument,
  type WebViewerPageInteractions,
  resolveWebViewerDocument,
} from "./web-resolve";

export const webViewerBackend: ViewerBackend<
  ContentEntity,
  WebViewerDocument,
  WebViewerPageInteractions
> = {
  key: "web",
  supportedContentTypes: ["web", "substack", "chatgpt", "claude", "twitter"],
  capabilities: {
    textHighlights: true,
    areaHighlights: false,
  },
  isFallback: true,
  matches: ({
    contentId,
    demoId,
    contentType,
    contentEntity,
    detectedContentType,
    url,
    runtimeConfig,
  }) =>
    contentType === "web" ||
    contentType === "substack" ||
    contentType === "chatgpt" ||
    contentType === "claude" ||
    contentType === "twitter" ||
    contentEntity?.type === "web" ||
    contentEntity?.type === "substack" ||
    contentEntity?.type === "chatgpt" ||
    contentEntity?.type === "claude" ||
    contentEntity?.type === "twitter" ||
    detectedContentType === "web" ||
    detectedContentType === "substack" ||
    detectedContentType === "chatgpt" ||
    detectedContentType === "claude" ||
    (contentEntity != null &&
      getContentEntityUrl(contentEntity, runtimeConfig) != null) ||
    hasStaticDemoWebViewerHtml({
      contentId,
      demoId,
      sourceUrl: contentEntity?.url ?? url,
    }) ||
    (!!url && !contentType && !contentEntity),
  // The load of the reader drops a late document, but an accepted save finishes.
  resolveDocument: (params) =>
    runBoundaryEffect(resolveWebViewerDocument(params)),
  DocumentRenderer: WebDocumentRenderer,
};
