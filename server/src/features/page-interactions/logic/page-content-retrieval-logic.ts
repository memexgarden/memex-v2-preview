import { Effect, Result } from "effect";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { Logic } from "@app/common/features/core/logic/logic";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackendSentryServiceInterface } from "~/features/error-handling/types";
import type { PageInteractionsServiceInterface } from "../services/types";
import type { PageRetrievalEvaluation, PageRetrievalRequest } from "../types";
import { assessPageHtml } from "../utils/assess-page-content";
import { cleanHtmlForSave } from "../utils/clean-html-for-save";
import { fetchPublicUrlContentWithFirecrawlFallback } from "../utils/fetch-public-url-content-with-firecrawl-fallback";
import { inspectFetchedHtmlIntegrity } from "../utils/inspect-fetched-html-integrity";
import { getDomain } from "../utils/page-content-retrieval-helpers";
import type {
  PageContentRetrievalResult,
  PublicWebFetchFailedEvidence,
  WebRetrievalSummary,
} from "../utils/page-content-retrieval-types";
import { WebFetchFailedError } from "../utils/save-content-entity-shared";
import type { FetchedPublicUrlContent } from "../utils/save-content-entity-shared";
import {
  validateOriginAgainstBrowserCopy,
  validateUrlOnlyCopy,
} from "../utils/validate-fetched-page-copy";
import type { FetchPublicUrlContentOperation } from "./types";

const FIRECRAWL_LOADING_WAIT_MS = 2_000;
type PageContentRetrievalLogicDeps = {
  service: PageInteractionsServiceInterface;
  logger: LoggerServiceInterface;
  fetchPublicUrlContent: FetchPublicUrlContentOperation;
  evaluate: PageRetrievalEvaluation;
  backendSentry: BackendSentryServiceInterface;
  recordRetrievalSummary: (
    processingRequestId: string,
    summary: WebRetrievalSummary,
  ) => Promise<void>;
  isSelfHosted?: boolean;
};

export class PageContentRetrievalLogic extends Logic<
  PageContentRetrievalLogicDeps,
  Record<string, never>
> {
  constructor(deps: PageContentRetrievalLogicDeps) {
    super({ deps, initialState: {} });
  }

  /** Self-hosted: the browser copy is saved without a fetch of the page. */
  needsDownload(browserHtml: string | undefined): boolean {
    return !(this.deps.isSelfHosted && browserHtml);
  }

  /**
   * Retrieves the copy of a page to save. The server's own fetch is the
   * primary copy; fallbacks run only when it is found to have failed: a
   * browser copy is saved as a personal copy, and Firecrawl, which is paid,
   * runs only as a last resort for failures it can fix. A paywalled teaser
   * is saved as a personal copy. Fails when no copy can be saved.
   */
  retrieve(
    params: PageRetrievalRequest,
    fetchPublicUrlContent = this.deps.fetchPublicUrlContent,
  ): Effect.Effect<PageContentRetrievalResult, unknown> {
    const { processingRequestId } = params;
    const browserHtml = params.browserHtml?.trim()
      ? params.browserHtml
      : undefined;
    return Effect.suspend(() => {
      const summary: WebRetrievalSummary = {
        hadBrowserCopy: browserHtml !== undefined,
        originOutcome: "unknown",
        firecrawlAttempted: false,
      };
      const recordSummary = processingRequestId
        ? this.recordSummary(processingRequestId, summary)
        : Effect.void;
      return this.retrieveCopy(
        { ...params, browserHtml },
        summary,
        fetchPublicUrlContent,
      ).pipe(
        Effect.catch((error) =>
          this.retrieveStoredCopy(params, summary, error),
        ),
        Effect.catchDefect((defect) => Effect.fail(defect)),
        Effect.tap((result) => {
          summary.winner =
            result.kind === "personal"
              ? result.winner
              : summary.firecrawlOutcome === "passed"
                ? "provider"
                : "origin";
          return recordSummary;
        }),
        Effect.tapError((error) =>
          Effect.andThen(
            recordSummary,
            Effect.sync(() => this.reportFailure(params.url, error, summary)),
          ),
        ),
      );
    });
  }

  /** The summary is only for diagnosis, so it does not decide the save. */
  private recordSummary(
    processingRequestId: string,
    summary: WebRetrievalSummary,
  ): Effect.Effect<void> {
    return attemptWrite(() =>
      this.deps.recordRetrievalSummary(processingRequestId, summary),
    ).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          this.deps.backendSentry.captureException(error, {
            context: "page-content:retrieval-summary-failed",
            extras: { processingRequestId },
          });
        }),
      ),
    );
  }

  private retrieveStoredCopy(
    params: PageRetrievalRequest,
    summary: WebRetrievalSummary,
    error: unknown,
  ): Effect.Effect<PageContentRetrievalResult, unknown> {
    const { loadStoredPersonalCopy } = params;
    if (!(error instanceof WebFetchFailedError) || !loadStoredPersonalCopy) {
      return Effect.fail(error);
    }
    return Effect.gen({ self: this }, function* () {
      const stored = yield* loadStoredPersonalCopy(error);
      if (!stored) return yield* Effect.fail(error);
      return {
        kind: "personal",
        winner: "memex_v1_personal",
        html: yield* this.validatePersonalCopy({
          url: params.url,
          html: stored.html,
          title: params.title,
          userId: params.userId,
          billingContext: params.billingContext,
        }),
        sourceHtml: stored.html,
        memexV1SourceId: stored.sourceId,
        failure: error,
        evidence: this.getFailureEvidence(error, summary),
      };
    });
  }

  private reportFailure(
    url: string,
    error: unknown,
    summary: WebRetrievalSummary,
  ): void {
    if (!(error instanceof WebFetchFailedError)) return;
    this.deps.backendSentry.captureException(error, {
      context: "page-content:retrieval-failed",
      extras: {
        domain: getDomain(url),
        status: error.status,
        source: error.source,
        reasonCode: error.reasonCode,
        hadBrowserCopy: summary.hadBrowserCopy,
        firecrawlAttempted: summary.firecrawlAttempted,
        proseContainment: summary.proseContainment,
        fullContainment: summary.fullContainment,
        jsonLdContainment: summary.jsonLdContainment,
        jevDecision: summary.jevDecision,
      },
    });
  }

  private retrieveCopy(
    params: PageRetrievalRequest,
    summary: WebRetrievalSummary,
    fetchPublicUrlContent: FetchPublicUrlContentOperation,
  ): Effect.Effect<PageContentRetrievalResult, unknown> {
    const { userId, billingContext } = params;
    return Effect.gen({ self: this }, function* () {
      // Self-hosted: the browser copy is what the user saw, so it is saved
      // as their private copy without fetching the page again.
      const { browserHtml } = params;
      if (browserHtml && !this.needsDownload(browserHtml)) {
        yield* this.requirePersonalCopyOwner(userId);
        summary.originOutcome = "skipped";
        const html = yield* attempt(() => cleanHtmlForSave(browserHtml));
        return {
          kind: "personal",
          winner: "browser_self_hosted",
          html: html.trim() ? html : undefined,
          sourceHtml: browserHtml,
          evidence: { type: "self-hosted-browser-copy" },
        };
      }
      let originContent: FetchedPublicUrlContent | undefined;
      const origin = yield* Effect.result(
        fetchPublicUrlContent({
          url: params.url,
          service: this.deps.service,
          logger: this.deps.logger,
        }).pipe(
          Effect.tap((content) =>
            Effect.sync(() => {
              originContent = content;
              summary.originStatus = content.status;
            }),
          ),
          Effect.flatMap((content) =>
            this.validateOriginCopy(params, content, summary),
          ),
        ),
      );
      if (Result.isSuccess(origin)) {
        summary.originOutcome = "passed";
        return { kind: "public", content: origin.success };
      }
      const originFailure = origin.failure;
      if (!(originFailure instanceof WebFetchFailedError)) {
        return yield* Effect.fail(originFailure);
      }
      summary.originOutcome = originFailure.reasonCode;
      summary.originStatus ??= originFailure.status;
      const fetchProviderCopy = this.fetchProviderCopy({
        url: params.url,
        originFailure,
        summary,
        billingContext,
      }).pipe(Effect.map((content) => ({ kind: "public" as const, content })));

      if (params.browserHtml) {
        const html = yield* this.validatePersonalCopy({
          url: params.url,
          html: params.browserHtml,
          title: params.title,
          userId,
          billingContext,
        });
        const personalCopy: PageContentRetrievalResult = {
          kind: "personal",
          winner: "browser_personal",
          html,
          sourceHtml: params.browserHtml,
          failure: originFailure,
          evidence: this.getFailureEvidence(originFailure, summary),
        };
        if (html !== undefined || !originFailure.providerFallbackEligible) {
          return personalCopy;
        }
        return yield* fetchProviderCopy.pipe(
          Effect.catch((error) =>
            error instanceof WebFetchFailedError
              ? Effect.succeed(personalCopy)
              : Effect.fail(error),
          ),
        );
      }

      const teaserHtml = originContent?.html;
      if (originFailure.reasonCode === "paywalled" && teaserHtml) {
        yield* this.requirePersonalCopyOwner(userId);
        const html = yield* attempt(() => cleanHtmlForSave(teaserHtml));
        return {
          kind: "personal",
          winner: "origin_paywalled_personal",
          html: html.trim() ? html : undefined,
          sourceHtml: teaserHtml,
          originContent,
          failure: originFailure,
          evidence: this.getFailureEvidence(originFailure, summary),
        };
      }

      return yield* fetchProviderCopy;
    });
  }

  private validateOriginCopy(
    params: PageRetrievalRequest,
    content: FetchedPublicUrlContent,
    summary: WebRetrievalSummary,
  ): Effect.Effect<FetchedPublicUrlContent, unknown> {
    const { url, browserHtml, billingContext } = params;
    return browserHtml
      ? validateOriginAgainstBrowserCopy({
          url,
          content,
          browserHtml,
          summary,
          billingContext,
          deps: this.deps,
        })
      : validateUrlOnlyCopy({
          url,
          content,
          source: "origin",
          summary,
          billingContext,
          deps: this.deps,
        });
  }

  private getFailureEvidence(
    failure: WebFetchFailedError,
    summary: WebRetrievalSummary,
  ): PublicWebFetchFailedEvidence {
    return {
      type: "public-fetch-failed",
      reason: failure.message,
      reasonCode: failure.reasonCode,
      ...(summary.proseContainment !== undefined
        ? { proseContainment: summary.proseContainment }
        : {}),
      ...(summary.fullContainment !== undefined
        ? { fullContainment: summary.fullContainment }
        : {}),
    };
  }

  private requirePersonalCopyOwner(
    userId: PageRetrievalRequest["userId"],
  ): Effect.Effect<void, Error> {
    return userId
      ? Effect.void
      : Effect.fail(
          new Error("Authentication required for a personal page copy"),
        );
  }

  /**
   * Returns the cleaned page HTML to save, or undefined when the copy has no
   * readable content: the page is then saved with its metadata only.
   * Fails when the copy is an access barrier, whose metadata would be wrong.
   */
  private validatePersonalCopy(params: {
    url: string;
    html: string;
    title?: string;
    userId: PageRetrievalRequest["userId"];
    billingContext: PageRetrievalRequest["billingContext"];
  }): Effect.Effect<string | undefined, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* this.requirePersonalCopyOwner(params.userId);
      const decision = yield* assessPageHtml({
        requestedUrl: params.url,
        content: {
          url: params.url,
          html: params.html,
          title: params.title,
        },
        integrity: yield* attempt(() =>
          inspectFetchedHtmlIntegrity(params.html),
        ),
        redirected: false,
        billingContext: params.billingContext,
        deps: this.deps,
      });
      if (decision === "blocked") {
        return yield* Effect.fail(
          new WebFetchFailedError(
            "The site blocked access to this page",
            undefined,
            "unknown",
            { reasonCode: "blocked", providerFallbackEligible: false },
          ),
        );
      }
      if (decision !== "usable" && decision !== "paywalled") {
        return undefined;
      }
      const html = yield* attempt(() => cleanHtmlForSave(params.html));
      return html.trim() ? html : undefined;
    });
  }

  private fetchProviderCopy(params: {
    url: string;
    originFailure: WebFetchFailedError;
    summary: WebRetrievalSummary;
    billingContext: PageRetrievalRequest["billingContext"];
  }): Effect.Effect<FetchedPublicUrlContent, unknown> {
    const { url, originFailure, summary, billingContext } = params;
    const { service } = this.deps;
    const validateContent = (content: FetchedPublicUrlContent) =>
      validateUrlOnlyCopy({
        url,
        content,
        source: "provider",
        billingContext,
        deps: this.deps,
      });
    return Effect.suspend(() => {
      summary.firecrawlAttempted = originFailure.providerFallbackEligible;
      return fetchPublicUrlContentWithFirecrawlFallback({
        url,
        service,
        originError: originFailure,
        validateContent: (content) =>
          validateContent(content).pipe(
            Effect.catch((error) =>
              error instanceof WebFetchFailedError &&
              error.reasonCode === "still_loading"
                ? service
                    .fetchFirecrawlWebContentEffect(url, {
                      waitForMs: FIRECRAWL_LOADING_WAIT_MS,
                      maxAgeMs: 0,
                    })
                    .pipe(Effect.flatMap(validateContent))
                : Effect.fail(error),
            ),
          ),
      });
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          summary.firecrawlOutcome = "passed";
        }),
      ),
      Effect.mapError((error) => {
        if (
          !(error instanceof WebFetchFailedError) ||
          error === originFailure
        ) {
          return error;
        }
        summary.firecrawlOutcome = error.reasonCode;
        this.deps.backendSentry.captureException(error, {
          context: "page-content:provider-fallback-failed",
          extras: {
            domain: getDomain(url),
            status: error.status,
            source: error.source,
            reasonCode: error.reasonCode,
            originReasonCode: originFailure.reasonCode,
            hadBrowserCopy: summary.hadBrowserCopy,
          },
        });
        return new WebFetchFailedError(
          `${originFailure.message}; Firecrawl fallback failed: ${error.message}`,
          error.status ?? originFailure.status,
          error.status === undefined ? originFailure.source : error.source,
          {
            reasonCode: originFailure.reasonCode,
            providerFallbackEligible: false,
          },
        );
      }),
    );
  }
}
