import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import {
  WEB_FETCH_HEADERS,
  WEB_FETCH_TIMEOUT_MS,
  WebFetchFailedError,
  type FetchedPublicUrlContent,
} from "./save-content-entity-shared";

import { extractDescriptionFromHtml } from "./extract-description-from-html";
import { extractPublishedAtFromHtml } from "./extract-published-at-from-html";
import { extractSocialPreviewImageFromHtml } from "./extract-social-preview-image-from-html";
import { extractTitleFromHtml } from "./extract-title-from-html";
import type { PageInteractionsServiceInterface } from "../services/types";

export function fetchPublicUrlContent({
  url,
  service,
  ignoreConfiguredPrivateHosts,
}: {
  url: string;
  service: PageInteractionsServiceInterface;
  logger: LoggerServiceInterface;
  ignoreConfiguredPrivateHosts?: boolean;
}): Effect.Effect<FetchedPublicUrlContent, WebFetchFailedError> {
  return service
    .fetchPublicUrlResponse({
      url,
      headers: WEB_FETCH_HEADERS,
      timeoutMs: WEB_FETCH_TIMEOUT_MS,
      ignoreConfiguredPrivateHosts,
    })
    .pipe(
      Effect.flatMap((fetched) =>
        attempt(() => readPublicUrlContent(url, fetched)),
      ),
      Effect.mapError((error) =>
        error instanceof WebFetchFailedError
          ? error
          : new WebFetchFailedError(
              `Failed to fetch public webpage: ${error instanceof Error ? error.message : String(error)}`,
              undefined,
              undefined,
              { reasonCode: "transport_error" },
            ),
      ),
    );
}

async function readPublicUrlContent(
  url: string,
  { response, bytes }: { response: Response; bytes: Uint8Array },
): Promise<FetchedPublicUrlContent> {
  if (!response.ok) {
    throw new WebFetchFailedError(
      `Web fetch failed with status ${response.status}`,
      response.status,
      "origin",
    );
  }
  if (bytes.byteLength === 0) {
    throw new WebFetchFailedError(
      "Web fetch returned an empty response body",
      undefined,
      undefined,
      { reasonCode: "empty_response" },
    );
  }

  const contentType = response.headers.get("content-type") ?? undefined;
  const contentDisposition =
    response.headers.get("content-disposition") ?? undefined;
  const xRobotsTag = response.headers.get("x-robots-tag") ?? undefined;
  const rawText = new TextDecoder().decode(bytes);
  const looksLikeHtml =
    contentType?.toLowerCase().includes("text/html") ||
    /^\s*<!doctype\s+html/i.test(rawText) ||
    /^\s*<html[\s>]/i.test(rawText);
  if (!looksLikeHtml) {
    return {
      url: response.url?.trim() || url,
      bytes,
      status: response.status,
      contentType,
      contentDisposition,
      xRobotsTag,
    };
  }
  if (!rawText.trim()) {
    throw new WebFetchFailedError(
      "Web fetch returned an empty response body",
      undefined,
      undefined,
      { reasonCode: "empty_response" },
    );
  }

  const resolvedUrl = response.url?.trim() || url;
  return {
    url: resolvedUrl,
    bytes,
    status: response.status,
    contentType,
    contentDisposition,
    xRobotsTag,
    html: rawText,
    title: extractTitleFromHtml(rawText),
    description: extractDescriptionFromHtml(rawText),
    image_url: extractSocialPreviewImageFromHtml(rawText, resolvedUrl),
    published_at: await extractPublishedAtFromHtml(rawText, resolvedUrl),
  };
}

export function fetchPublicWebPageContent({
  url,
  service,
  logger,
}: {
  url: string;
  service: PageInteractionsServiceInterface;
  logger: LoggerServiceInterface;
}): Effect.Effect<
  {
    html: string;
    title?: string;
    description?: string;
    image_url?: string;
    published_at?: number;
  },
  unknown
> {
  return Effect.gen(function* () {
    const fetchedContent = yield* fetchPublicUrlContent({
      url,
      service,
      logger,
    });
    if (!fetchedContent.html?.trim()) {
      return yield* Effect.fail(
        new WebFetchFailedError("Fetched URL did not return HTML content"),
      );
    }
    return {
      html: fetchedContent.html,
      title: fetchedContent.title,
      description: fetchedContent.description,
      image_url: fetchedContent.image_url,
      published_at: fetchedContent.published_at,
    };
  });
}
