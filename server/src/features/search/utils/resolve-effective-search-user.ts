import { Effect } from "effect";
import { isDemoUserId } from "@app/common/features/demo-mode/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attemptSync } from "../../core/utils/attempt";

// Shared searches replace the effective user with the library owner. Keep
// the verified caller's read-only policy when that owner is a different user.
export function isReadOnlyDemoSearch(
  deps: Pick<FunctionHandlerDeps, "userId" | "authClaims">,
): boolean {
  const caller = deps.authClaims?.sub;
  return (
    isDemoUserId(deps.userId) ||
    (typeof caller === "string" && isDemoUserId(caller))
  );
}

type SearchPreviewResolution =
  | {
      effectiveUserId: string;
      isTwitterBotPreview: false;
    }
  | {
      effectiveUserId: string;
      isTwitterBotPreview: true;
      twitterHandle: string;
    }
  | {
      effectiveUserId: string;
      isTwitterBotPreview: false;
      isDemo: true;
    }
  | {
      effectiveUserId: null;
      isTwitterBotPreview: false;
    };

function normalizeTid(value: string | null | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

/**
 * Resolves which user a search request should execute as.
 *
 * Behavior:
 * - Requests with `tid` always resolve that handle first, even when a normal
 *   authenticated `userId` is present.
 * - `tid` is only allowed when it resolves to an active, unclaimed
 *   twitter-bot placeholder account.
 * - Claimed and missing `tid` handles are rejected.
 * - Without `tid`, a valid `demoSlug` selects its demo owner, even without an
 *   authenticated `userId`.
 * - Otherwise, use the authenticated `userId` or return no effective user.
 */
export function resolveEffectiveSearchUser(params: {
  deps: FunctionHandlerDeps;
  twitterBotDashboardTid?: string | null;
  demoSlug?: string | null;
}): Effect.Effect<SearchPreviewResolution, unknown> {
  return Effect.gen(function* () {
    const { resolveLandingDemoOwnerUserId } = params.deps.searchRuntimeWorkflow;
    const tid = normalizeTid(params.twitterBotDashboardTid);
    if (tid) {
      const viewer =
        yield* params.deps.twitterBotWorkflow.resolveDashboardViewer({
          tid,
          userId: params.deps.userId,
        });
      if (viewer.status !== "active") {
        return {
          effectiveUserId: null,
          isTwitterBotPreview: false,
        };
      }

      return {
        effectiveUserId: viewer.userId,
        isTwitterBotPreview: true,
        twitterHandle: viewer.twitterHandle,
      };
    }

    const demoOwnerUserId = yield* attemptSync(() =>
      resolveLandingDemoOwnerUserId(params.demoSlug, {
        apiUrl: params.deps.getApiUrl(),
      }),
    );
    if (demoOwnerUserId) {
      return {
        effectiveUserId: demoOwnerUserId,
        isTwitterBotPreview: false,
        isDemo: true,
      };
    }

    if (!params.deps.userId) {
      return {
        effectiveUserId: null,
        isTwitterBotPreview: false,
      };
    }

    return {
      effectiveUserId: params.deps.userId,
      isTwitterBotPreview: false,
    };
  });
}
