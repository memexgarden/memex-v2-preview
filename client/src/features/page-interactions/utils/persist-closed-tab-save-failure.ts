import { detectContentType } from "@app/common/features/core/utils/content/content-entity-utils";
import type { FailedUrlInboxEntry } from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { checkContentScriptAlive } from "./check-content-script-alive";
import { upsertFailedUrlInboxEntry } from "./failed-url-inbox";
import { normalizeFailureMessage } from "./normalize-failure-message";
import type { OperationContext } from "./operation-context";

export async function maybePersistClosedTabSaveFailure(
  ctx: OperationContext,
  params: {
    url: string;
    error: unknown;
    failureFallbackSource?: FailedUrlInboxEntry["source"];
    expectedUserId?: string;
  },
): Promise<void> {
  if (!params.failureFallbackSource) {
    return;
  }

  const tabId = ctx.getCallingTabId();
  if (tabId == null) {
    return;
  }

  const isAlive = await checkContentScriptAlive(ctx.deps, tabId);
  if (isAlive) {
    return;
  }

  const normalizedUrl = normalizeUrl(params.url);
  const contentType = detectContentType(params.url);

  try {
    await upsertFailedUrlInboxEntry(ctx, {
      url: params.url,
      normalized_url: normalizedUrl,
      content_type: contentType,
      source: params.failureFallbackSource,
      failure_code: "initial-save-failed",
      failure_message: normalizeFailureMessage(params.error),
      expectedUserId: params.expectedUserId,
    });
  } catch (fallbackError) {
    const reportedError =
      fallbackError instanceof Error
        ? fallbackError
        : new Error(String(fallbackError));

    ctx.deps.services.errorHandling.captureError(reportedError, {
      context: "page-interactions:initial-save-failure-fallback",
      errorClass: "yellow",
    });
  }
}
