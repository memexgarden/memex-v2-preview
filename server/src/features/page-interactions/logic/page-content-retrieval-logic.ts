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

  /**
   * Retrieves the copy of a page to save. The server's own fetch is the
   * primary copy; fallbacks run only when it is found to have failed: a
   * browser copy is saved as a personal copy, and Firecrawl, which is paid,
   * runs only as a last resort for failures it can fix. A paywalled teaser
   * is saved as a personal copy. Throws when no copy can be saved.
   */
  async retrieve(
    params: PageRetrievalRequest,
    fetchPublicUrlContent = this.deps.fetchPublicUrlContent,
  ): Promise<PageContentRetrievalResult> {
    const { userId, processingRequestId, billingContext } = params;
    const browserHtml = params.browserHtml?.trim()
      ? params.browserHtml
      : undefined;
    const summary: WebRetrievalSummary = {
      hadBrowserCopy: browserHtml !== undefined,
      originOutcome: "unknown",
      firecrawlAttempted: false,
    };
    try {
      let result: PageContentRetrievalResult;
      try {
        result = await this.retrieveCopy(
          { ...params, browserHtml },
          summary,
          fetchPublicUrlContent,
        );
      } catch (error) {
        if (
          !(error instanceof WebFetchFailedError) ||
          !params.loadStoredPersonalCopy
        ) {
          throw error;
        }
        const stored = await params.loadStoredPersonalCopy(error);
        if (!stored) throw error;
        result = {
          kind: "personal",
          winner: "memex_v1_personal",
          html: await this.validatePersonalCopy({
            url: params.url,
            html: stored.html,
            title: params.title,
            userId,
            billingContext,
          }),
          sourceHtml: stored.html,
          memexV1SourceId: stored.sourceId,
          failure: error,
          evidence: this.getFailureEvidence(error, summary),
        };
      }
      summary.winner =
        result.kind === "personal"
          ? result.winner
          : summary.firecrawlOutcome === "passed"
            ? "provider"
            : "origin";
      if (processingRequestId) {
        await this.deps.recordRetrievalSummary(processingRequestId, summary);
      }
      return result;
    } catch (error) {
      if (processingRequestId) {
        await this.deps.recordRetrievalSummary(processingRequestId, summary);
      }
      if (error instanceof WebFetchFailedError) {
        this.deps.backendSentry.captureException(error, {
          context: "page-content:retrieval-failed",
          extras: {
            domain: getDomain(params.url),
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
      throw error;
    }
  }

  private async retrieveCopy(
    params: PageRetrievalRequest,
    summary: WebRetrievalSummary,
    fetchPublicUrlContent: FetchPublicUrlContentOperation,
  ): Promise<PageContentRetrievalResult> {
    const { userId, billingContext } = params;
    // Self-hosted: the browser copy is what the user saw, so it is saved
    // as their private copy without fetching the page again.
    if (this.deps.isSelfHosted && params.browserHtml) {
      this.assertPersonalCopyOwner(userId);
      summary.originOutcome = "skipped";
      const html = await cleanHtmlForSave(params.browserHtml);
      return {
        kind: "personal",
        winner: "browser_self_hosted",
        html: html.trim() ? html : undefined,
        sourceHtml: params.browserHtml,
        evidence: { type: "self-hosted-browser-copy" },
      };
    }
    let originContent: FetchedPublicUrlContent | undefined;
    let originFailure: WebFetchFailedError;
    try {
      originContent = await fetchPublicUrlContent({
        url: params.url,
        service: this.deps.service,
        logger: this.deps.logger,
      });
      summary.originStatus = originContent.status;
      const content = params.browserHtml
        ? await validateOriginAgainstBrowserCopy({
            url: params.url,
            content: originContent,
            browserHtml: params.browserHtml,
            summary,
            billingContext,
            deps: this.deps,
          })
        : await validateUrlOnlyCopy({
            url: params.url,
            content: originContent,
            source: "origin",
            summary,
            billingContext,
            deps: this.deps,
          });
      summary.originOutcome = "passed";
      return { kind: "public", content };
    } catch (error) {
      if (!(error instanceof WebFetchFailedError)) throw error;
      originFailure = error;
      summary.originOutcome = error.reasonCode;
      summary.originStatus ??= error.status;
    }

    if (params.browserHtml) {
      const html = await this.validatePersonalCopy({
        url: params.url,
        html: params.browserHtml,
        title: params.title,
        userId,
        billingContext,
      });
      if (html === undefined && originFailure.providerFallbackEligible) {
        try {
          return {
            kind: "public",
            content: await this.fetchProviderCopy({
              url: params.url,
              originFailure,
              summary,
              billingContext,
            }),
          };
        } catch (error) {
          if (!(error instanceof WebFetchFailedError)) throw error;
        }
      }
      return {
        kind: "personal",
        winner: "browser_personal",
        html,
        sourceHtml: params.browserHtml,
        failure: originFailure,
        evidence: this.getFailureEvidence(originFailure, summary),
      };
    }

    if (originFailure.reasonCode === "paywalled" && originContent?.html) {
      this.assertPersonalCopyOwner(userId);
      const html = await cleanHtmlForSave(originContent.html);
      return {
        kind: "personal",
        winner: "origin_paywalled_personal",
        html: html.trim() ? html : undefined,
        sourceHtml: originContent.html,
        originContent,
        failure: originFailure,
        evidence: this.getFailureEvidence(originFailure, summary),
      };
    }

    return {
      kind: "public",
      content: await this.fetchProviderCopy({
        url: params.url,
        originFailure,
        summary,
        billingContext,
      }),
    };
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

  private assertPersonalCopyOwner(
    userId: PageRetrievalRequest["userId"],
  ): void {
    if (!userId) {
      throw new Error("Authentication required for a personal page copy");
    }
  }

  /**
   * Returns the cleaned page HTML to save, or undefined when the copy has no
   * readable content: the page is then saved with its metadata only.
   * Throws when the copy is an access barrier, whose metadata would be wrong.
   */
  private async validatePersonalCopy(params: {
    url: string;
    html: string;
    title?: string;
    userId: PageRetrievalRequest["userId"];
    billingContext: PageRetrievalRequest["billingContext"];
  }): Promise<string | undefined> {
    this.assertPersonalCopyOwner(params.userId);
    const decision = await assessPageHtml({
      requestedUrl: params.url,
      content: {
        url: params.url,
        html: params.html,
        title: params.title,
      },
      integrity: await inspectFetchedHtmlIntegrity(params.html),
      redirected: false,
      billingContext: params.billingContext,
      deps: this.deps,
    });
    if (decision === "blocked") {
      throw new WebFetchFailedError(
        "The site blocked access to this page",
        undefined,
        "unknown",
        { reasonCode: "blocked", providerFallbackEligible: false },
      );
    }
    if (decision !== "usable" && decision !== "paywalled") {
      return undefined;
    }
    const html = await cleanHtmlForSave(params.html);
    return html.trim() ? html : undefined;
  }

  private async fetchProviderCopy(params: {
    url: string;
    originFailure: WebFetchFailedError;
    summary: WebRetrievalSummary;
    billingContext: PageRetrievalRequest["billingContext"];
  }): Promise<FetchedPublicUrlContent> {
    const { url, originFailure, summary, billingContext } = params;
    summary.firecrawlAttempted = originFailure.providerFallbackEligible;
    try {
      const content = await fetchPublicUrlContentWithFirecrawlFallback({
        url,
        service: this.deps.service,
        originError: originFailure,
        validateContent: async (providerContent) => {
          try {
            return await validateUrlOnlyCopy({
              url,
              content: providerContent,
              source: "provider",
              billingContext,
              deps: this.deps,
            });
          } catch (error) {
            if (
              !(error instanceof WebFetchFailedError) ||
              error.reasonCode !== "still_loading"
            ) {
              throw error;
            }
            return validateUrlOnlyCopy({
              url,
              content: await this.deps.service.fetchFirecrawlWebContent(url, {
                waitForMs: FIRECRAWL_LOADING_WAIT_MS,
                maxAgeMs: 0,
              }),
              source: "provider",
              billingContext,
              deps: this.deps,
            });
          }
        },
      });
      summary.firecrawlOutcome = "passed";
      return content;
    } catch (error) {
      if (!(error instanceof WebFetchFailedError) || error === originFailure) {
        throw error;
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
      throw new WebFetchFailedError(
        `${originFailure.message}; Firecrawl fallback failed: ${error.message}`,
        error.status ?? originFailure.status,
        error.status === undefined ? originFailure.source : error.source,
        {
          reasonCode: originFailure.reasonCode,
          providerFallbackEligible: false,
        },
      );
    }
  }
}
