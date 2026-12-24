import { Effect } from "effect";
import { detectContentType } from "@app/common/features/core/utils/content/content-entity-utils";
import type { FailedUrlInboxEntry } from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { checkContentScriptAlive } from "./check-content-script-alive";
import { upsertFailedUrlInboxEntry } from "./failed-url-inbox";
import { normalizeFailureMessage } from "./normalize-failure-message";
import type { OperationContext } from "./operation-context";

export function maybePersistClosedTabSaveFailure(
  ctx: OperationContext,
  params: {
    url: string;
    error: unknown;
    failureFallbackSource?: FailedUrlInboxEntry["source"];
    expectedUserId?: string;
  },
): Effect.Effect<void, unknown> {
  const { url, failureFallbackSource: source } = params;
  return Effect.gen(function* () {
    if (!source) return;
    const tabId = ctx.getCallingTabId();
    if (tabId == null) return;
    const isAlive = yield* Effect.tryPromise({
      try: () => checkContentScriptAlive(ctx.deps, tabId),
      catch: (error) => error,
    });
    if (isAlive) return;

    const { normalizedUrl, contentType } = yield* Effect.try({
      try: () => ({
        normalizedUrl: normalizeUrl(url),
        contentType: detectContentType(url),
      }),
      catch: (error) => error,
    });
    yield* Effect.tryPromise({
      try: () =>
        upsertFailedUrlInboxEntry(ctx, {
          url,
          normalized_url: normalizedUrl,
          content_type: contentType,
          source,
          failure_code: "initial-save-failed",
          failure_message: normalizeFailureMessage(params.error),
          expectedUserId: params.expectedUserId,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          ctx.deps.services.errorHandling.captureError(
            error instanceof Error ? error : new Error(String(error)),
            {
              context: "page-interactions:initial-save-failure-fallback",
              errorClass: "yellow",
            },
          );
        }),
      ),
    );
  });
}
