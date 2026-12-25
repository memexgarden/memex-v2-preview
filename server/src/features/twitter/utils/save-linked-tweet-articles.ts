import { Effect, Result } from "effect";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { mapPublicWebContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { isUrlOnDomain } from "@app/common/features/core/utils/url-utils/url-host";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite, databaseStep } from "../../core/utils/attempt";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";

function getLinkedArticleUrls(tweet: Partial<TweetContentEntity>): string[] {
  const text = typeof tweet.text === "string" ? tweet.text : "";
  const candidates =
    Array.isArray(tweet.links) && tweet.links.length > 0
      ? tweet.links.flatMap((link) =>
          link?.kind === "media" || link?.kind === "quote"
            ? []
            : [link?.expanded_url],
        )
      : (text.match(/https?:\/\/[^\s<>"'[\]()]+/gi) ?? []).map((url) =>
          url.replace(/[.,!?;:]+$/, ""),
        );
  const urls = new Map<string, string>();
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !URL.canParse(candidate)) continue;

    const url = new URL(candidate);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      isUrlOnDomain(url.href, ["t.co"]) ||
      !["web", "substack"].includes(detectContentType(url.href))
    ) {
      continue;
    }

    const key = normalizeUrl(url.href);
    if (!urls.has(key)) urls.set(key, url.href);
  }
  return [...urls.values()];
}

type LinkedArticles = { updated: boolean; failed: number };

/** Saves one article at a time. A stop waits for the article that is open. */
export function saveLinkedTweetArticles(params: {
  deps: FunctionHandlerDeps;
  tweetId: string;
  tweet: Partial<TweetContentEntity>;
  existingTargets?: Set<string>;
}): Effect.Effect<LinkedArticles> {
  const { deps, tweetId, tweet, existingTargets } = params;
  return Effect.gen(function* () {
    let updated = false;
    let failed = 0;
    for (const url of getLinkedArticleUrls(tweet)) {
      const article = Effect.gen(function* () {
        const articleId = mapPublicWebContentIdDeterministicSync({
          externalId: getContentIdForUrl(url),
        });
        if (existingTargets?.has(articleId)) return;
        const saved = yield* attemptWrite(async () =>
          deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
            {
              data: {
                type:
                  detectContentType(url) === "substack" ? "substack" : "web",
                url,
              },
              requireSharedWebPage: true,
              skipUserLibrary: !deps.userId,
              skipBilling: true,
              waitForIndexing: true,
            },
            deps,
            { source: "tweet-linked-article" },
          ),
        ).pipe(Effect.result);
        if (Result.isFailure(saved)) {
          // The save of an indexed article also fails when only its search
          // update does. The article is there, so the tweet can link to it.
          const status = yield* databaseStep(async () =>
            deps.storage.pageInteractions.getContentEntityLifecycleStatus(
              articleId,
            ),
          );
          if (status !== "indexing-done") {
            return yield* Effect.fail(saved.failure);
          }
        }
        const entity = Result.isSuccess(saved)
          ? saved.success.entity
          : { contentEntityId: articleId };
        const contentId =
          "contentEntityId" in entity ? entity.contentEntityId : undefined;
        if (typeof contentId !== "string") {
          return yield* Effect.fail(
            new Error("Linked article save did not return a content ID"),
          );
        }
        yield* databaseStep(async () =>
          deps.storage.pageInteractions.upsertContentEntityRelationship({
            sourceContentId: tweetId,
            targetContentId: contentId,
            relationshipType: "reference",
          }),
        );
        // The link is stored, also when the next step fails.
        updated = true;
        // The new edge also grants membership to anyone who already
        // saved the post, including saves concurrent with this fetch.
        yield* databaseStep(async () =>
          deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
            deps,
            contentId,
          }),
        );
        if (Result.isFailure(saved)) return yield* Effect.fail(saved.failure);
      });
      yield* article.pipe(
        Effect.uninterruptible,
        Effect.catch((error) =>
          Effect.sync(() => {
            // The article has its own processing request. An inaccessible
            // article must still leave the saved tweet available to search.
            failed += 1;
            reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "twitter",
              stage: "linked-article",
              entityId: tweetId,
              userId: deps.userId,
              extras: { articleOrigin: new URL(url).origin },
            });
          }),
        ),
      );
    }
    return { updated, failed };
  });
}

// A save by ID or a second reader's save skips post enrichment. The library
// write has already established any known links. Only fetch URLs missing
// from older posts, and refresh membership on the existing search points.
export function syncSavedSocialPostTargets(params: {
  deps: FunctionHandlerDeps;
  postId: string;
  libraryId: string;
  tweet?: Partial<TweetContentEntity>;
}): Effect.Effect<void, unknown> {
  const { deps, tweet, postId, libraryId } = params;
  return Effect.gen(function* () {
    const ids = yield* attempt(async () =>
      deps.storage.search.getSavedSocialTargetIds(libraryId),
    );
    yield* Effect.forEach(
      ids,
      (contentId) =>
        databaseStep(async () =>
          deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
            deps,
            contentId,
          }),
        ),
      { concurrency: "unbounded", discard: true },
    );
    if (tweet) {
      yield* saveLinkedTweetArticles({
        deps,
        tweetId: postId,
        tweet,
        existingTargets: new Set(ids),
      });
    }
  });
}
