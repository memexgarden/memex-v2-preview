import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  ContentEntity,
  FailedUrlInboxEntry,
} from "@app/common/features/page-interactions/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { getContentEntityUrl } from "~/features/core/utils/page-interactions";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

type AsyncFailureInboxDeps = {
  storage: {
    pageInteractions: Pick<
      FunctionHandlerDeps["storage"]["pageInteractions"],
      | "getFailureInboxContentEntity"
      | "upsertFailureInboxEntry"
      | "deleteFailureInboxEntry"
    >;
  };
  services: Pick<
    FunctionHandlerDeps["services"],
    "runtimeConfig" | "backendSentry"
  >;
};

type FailureInboxEntityFallback = Partial<ContentEntity> &
  Pick<ContentEntity, "type">;

type FailureInboxTarget = {
  entityId: string;
  userId?: string | null;
  fallbackEntity?: FailureInboxEntityFallback | null;
};

export class AsyncFailureInboxLogic extends Logic<
  AsyncFailureInboxDeps,
  Record<string, never>
> {
  constructor(deps: AsyncFailureInboxDeps) {
    super({ deps, initialState: {} });
  }

  private resolveEntity(params: FailureInboxTarget) {
    return Effect.gen({ self: this }, function* () {
      const fallbackEntity = params.fallbackEntity ?? null;
      if (!isUuidString(params.entityId)) return fallbackEntity;

      const data =
        yield* this.deps.storage.pageInteractions.getFailureInboxContentEntity(
          params.entityId,
        );
      if (!data) return fallbackEntity;

      return {
        id: data.id,
        type: data.type as ContentEntity["type"],
        external_id: data.external_id ?? undefined,
        ...((data.metadata ?? {}) as Record<string, unknown>),
        status: data.lifecycle_status ?? undefined,
      } as ContentEntity & { status?: string };
    });
  }

  /** The type and the address of an item, or null for an item without an address. */
  private resolveAddress(params: FailureInboxTarget) {
    return this.resolveEntity(params).pipe(
      Effect.flatMap((entity) =>
        attemptSync(() => {
          const url =
            entity &&
            getContentEntityUrl(
              entity as ContentEntity,
              this.deps.services.runtimeConfig,
            );
          return url
            ? { url, normalizedUrl: normalizeUrl(url), type: entity.type }
            : null;
        }),
      ),
    );
  }

  recordAsyncIngestionFailure(
    params: FailureInboxTarget & {
      source?: FailedUrlInboxEntry["source"];
      failureCode?: string;
      failureMessage: string;
    },
  ): Promise<void> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const address = yield* this.resolveAddress(params);
        if (!address) return;
        yield* this.deps.storage.pageInteractions.upsertFailureInboxEntry({
          user_id: params.userId ?? null,
          url: address.url,
          normalized_url: address.normalizedUrl,
          content_type: address.type,
          source: params.source ?? "in-page-save",
          failure_code: params.failureCode ?? null,
          failure_message: params.failureMessage,
        });
      }),
    );
  }

  clearAsyncIngestionFailure(params: FailureInboxTarget): Promise<void> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const address = yield* this.resolveAddress(params);
        if (!address) return;
        yield* this.deps.storage.pageInteractions
          .deleteFailureInboxEntry({
            normalizedUrl: address.normalizedUrl,
            userId: params.userId,
          })
          .pipe(
            // A failure here would mark the finished save or index as failed,
            // and the next attempt would repeat its paid work.
            Effect.catch((error) =>
              Effect.sync(() =>
                this.deps.services.backendSentry.captureException(error, {
                  context: "failure-inbox:clear",
                  extras: { entityId: params.entityId },
                }),
              ),
            ),
          );
      }),
    );
  }
}
