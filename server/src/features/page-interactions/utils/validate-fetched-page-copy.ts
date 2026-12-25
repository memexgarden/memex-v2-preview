import { Effect } from "effect";
import { attempt, attemptSync } from "../../core/utils/attempt";
import type { PageRetrievalRequest } from "../types";
import type { PageCheckDeps } from "./assess-page-content";
import { assessPageHtml, comparePageCopies } from "./assess-page-content";
import { compareBrowserAndFetchedHtml } from "./compare-browser-and-fetched-html";
import {
  checkFetchRedirect,
  inspectFetchedHtmlIntegrity,
} from "./inspect-fetched-html-integrity";
import { isFetchedPdfContent } from "./is-fetched-pdf-content";
import { isImageUrl } from "./is-image-url";
import { roundScore } from "./page-content-retrieval-helpers";
import type { WebRetrievalSummary } from "./page-content-retrieval-types";
import type { FetchedPublicUrlContent } from "./save-content-entity-shared";
import { WebFetchFailedError } from "./save-content-entity-shared";

const CONTENT_MATCH_MIN_SCORE = 0.7;
const CONTENT_MISMATCH_MAX_SCORE = 0.4;
const DECLARED_BODY_MIN_WORDS = 80;
const DECLARED_BODY_MIN_CONTAINMENT = 0.25;

function getPageHtml(
  content: FetchedPublicUrlContent,
  source: "origin" | "provider",
): string | null {
  if (content.html !== undefined) {
    return content.html;
  }
  if (
    isFetchedPdfContent(content, content.url) ||
    content.contentType?.toLowerCase().startsWith("image/") ||
    isImageUrl(content.url)
  ) {
    return null;
  }
  throw new WebFetchFailedError(
    "Retrieved page did not return HTML content",
    content.status,
    source,
    { reasonCode: "not_html" },
  );
}

/**
 * The browser copy is the reference for the page's identity: the fetch
 * fails when it was redirected to a barrier or the site root, or lacks the
 * browser copy's content. A fetch that matches still has to pass the page
 * check, as the user's own tab may have shown a barrier too.
 */
export function validateOriginAgainstBrowserCopy(params: {
  url: string;
  content: FetchedPublicUrlContent;
  browserHtml: string;
  summary: WebRetrievalSummary;
  billingContext: PageRetrievalRequest["billingContext"];
  deps: PageCheckDeps;
}): Effect.Effect<FetchedPublicUrlContent, unknown> {
  return Effect.gen(function* () {
    const { content, summary } = params;
    const html = yield* attemptSync(() => getPageHtml(content, "origin"));
    if (html === null) return content;

    const redirect = checkFetchRedirect({
      requestedUrl: params.url,
      finalUrl: content.url,
      explicitBarriersOnly: false,
    });
    summary.redirected = redirect.redirected;
    if (redirect.failure) {
      return yield* Effect.fail(
        new WebFetchFailedError(
          redirect.failure.message,
          content.status,
          "origin",
          { reasonCode: redirect.failure.reasonCode },
        ),
      );
    }

    const comparison = yield* attempt(() =>
      compareBrowserAndFetchedHtml({
        browserHtml: params.browserHtml,
        fetchedHtml: html,
      }),
    );
    summary.proseContainment = roundScore(comparison.proseContainment);
    summary.fullContainment = roundScore(comparison.fullContainment);
    if (comparison.score !== null) {
      if (comparison.score < CONTENT_MISMATCH_MAX_SCORE) {
        return yield* Effect.fail(
          new WebFetchFailedError(
            "The fetched page lacks the content of the browser copy",
            content.status,
            "origin",
            { reasonCode: "content_mismatch" },
          ),
        );
      }
      if (comparison.score < CONTENT_MATCH_MIN_SCORE) {
        const decision = yield* comparePageCopies({
          url: params.url,
          content,
          redirected: redirect.redirected,
          comparison,
          billingContext: params.billingContext,
          deps: params.deps,
        });
        summary.jevGreyZoneDecision = decision;
        if (decision !== "same_page_complete") {
          return yield* Effect.fail(
            new WebFetchFailedError(
              `The fetched page was judged ${decision} against the browser copy`,
              content.status,
              "origin",
              {
                reasonCode:
                  decision === "missing_main_content"
                    ? "content_mismatch"
                    : "wrong_page",
              },
            ),
          );
        }
      }
    }

    const integrity = yield* attempt(() => inspectFetchedHtmlIntegrity(html));
    summary.jsonLdContainment = roundScore(integrity.declaredBodyContainment);
    const decision = yield* assessPageHtml({
      requestedUrl: params.url,
      content: { ...content, html },
      integrity,
      redirected: redirect.redirected,
      billingContext: params.billingContext,
      deps: params.deps,
    });
    summary.jevDecision = decision;
    if (decision !== "usable") {
      return yield* Effect.fail(
        new WebFetchFailedError(
          `Retrieved page content was classified as ${decision}`,
          content.status,
          "origin",
          { reasonCode: decision },
        ),
      );
    }
    return content;
  });
}

/**
 * Without a browser copy the fetch can only be checked against itself:
 * a login or challenge redirect, an empty body, a declared article body
 * missing from the visible text, and the page check.
 */
export function validateUrlOnlyCopy(params: {
  url: string;
  content: FetchedPublicUrlContent;
  source: "origin" | "provider";
  summary?: WebRetrievalSummary;
  billingContext: PageRetrievalRequest["billingContext"];
  deps: PageCheckDeps;
}): Effect.Effect<FetchedPublicUrlContent, unknown> {
  return Effect.gen(function* () {
    const { content, source, summary } = params;
    const html = yield* attemptSync(() => getPageHtml(content, source));
    if (html === null) return content;

    const redirect = checkFetchRedirect({
      requestedUrl: params.url,
      finalUrl: content.url,
      explicitBarriersOnly: true,
    });
    if (summary) summary.redirected = redirect.redirected;
    if (redirect.failure) {
      return yield* Effect.fail(
        new WebFetchFailedError(
          redirect.failure.message,
          content.status,
          source,
          { reasonCode: redirect.failure.reasonCode },
        ),
      );
    }

    const integrity = yield* attempt(() => inspectFetchedHtmlIntegrity(html));
    if (summary) {
      summary.jsonLdContainment = roundScore(integrity.declaredBodyContainment);
    }
    if (integrity.visibleTextWords === 0) {
      return yield* Effect.fail(
        new WebFetchFailedError(
          "Retrieved page has no visible text",
          content.status,
          source,
          { reasonCode: "empty_body" },
        ),
      );
    }
    // A paywalled page may declare its full body while showing a teaser:
    // the page check then decides, so the teaser is not sent to Firecrawl.
    if (
      !integrity.declaresNotAccessibleForFree &&
      (integrity.declaredArticleBodyWords ?? 0) >= DECLARED_BODY_MIN_WORDS &&
      (integrity.declaredBodyContainment ?? 0) < DECLARED_BODY_MIN_CONTAINMENT
    ) {
      return yield* Effect.fail(
        new WebFetchFailedError(
          "Retrieved page lacks the article body its structured data declares",
          content.status,
          source,
          { reasonCode: "missing_declared_body" },
        ),
      );
    }

    const decision = yield* assessPageHtml({
      requestedUrl: params.url,
      content: { ...content, html },
      integrity,
      redirected: redirect.redirected,
      billingContext: params.billingContext,
      deps: params.deps,
    });
    if (summary) summary.jevDecision = decision;
    if (decision !== "usable") {
      return yield* Effect.fail(
        new WebFetchFailedError(
          `Retrieved page content was classified as ${decision}`,
          content.status,
          source,
          { reasonCode: decision },
        ),
      );
    }
    return content;
  });
}
