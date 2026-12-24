import { Effect, Result } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { base64ToDataUrl } from "@app/common/features/core/utils/blob-utils";
import type { ImageRenderProfileId } from "@app/common/features/image-support/utils/image-url";

import { LatestRequest } from "@/features/core/logic/latest-request";
import type { FrontendLogicProps } from "@/features/core/logic/types";
import type { ExtDependencies } from "@/features/core/live/types";
import {
  isBackgroundFetchableImageUrl,
  isDirectUiSafeImageUrl,
} from "../utils/allowed-remote-image-hosts";

import type {
  ResolvedImageCandidateChange,
  ResolvedImageCandidateStatus,
  UnavailableImageRetryOptions,
} from "../types";

export type {
  ResolvedImageCandidateChange,
  ResolvedImageCandidateStatus,
  UnavailableImageRetryOptions,
} from "../types";

export type ResolvedImageCandidateOptions = {
  enabled?: boolean;
  profile?: ImageRenderProfileId;
  maxAgeMs?: number;
  refreshKey?: unknown;
  retryUnavailable?: UnavailableImageRetryOptions;
  onChange?: (change: ResolvedImageCandidateChange) => void;
};

export interface ResolvedImageCandidateLogicDependencies extends ResolvedImageCandidateOptions {
  src?: string;
  imageSupport?: ExtDependencies["bgModules"]["imageSupport"];
}

export interface ResolvedImageCandidateLogicState {
  resolvedSrc?: string;
  status: ResolvedImageCandidateStatus;
}

const normalizeImageResolverSrc = (src: string): string => {
  if (src.startsWith("data:") || src.startsWith("blob:")) {
    return src;
  }

  try {
    return new URL(
      src,
      typeof document !== "undefined"
        ? document.baseURI
        : globalThis.location?.href,
    ).href;
  } catch {
    return src;
  }
};

export class ResolvedImageCandidateLogic extends Logic<
  FrontendLogicProps & {
    initialInputs: ResolvedImageCandidateLogicDependencies;
  },
  ResolvedImageCandidateLogicState
> {
  /** Only the last resolution publishes. Null while the Logic is closed. */
  private resolutions: LatestRequest | null = null;

  constructor(
    deps: FrontendLogicProps & {
      initialInputs: ResolvedImageCandidateLogicDependencies;
    },
  ) {
    super({
      deps,
      initialState: { resolvedSrc: undefined, status: "idle" },
    });
  }

  protected onInputsChange(
    previous: ResolvedImageCandidateLogicDependencies,
  ): void {
    if (
      this.resolutions &&
      (previous.src !== this.currentInputs.src ||
        previous.imageSupport !== this.currentInputs.imageSupport ||
        previous.enabled !== this.currentInputs.enabled ||
        previous.profile !== this.currentInputs.profile ||
        previous.maxAgeMs !== this.currentInputs.maxAgeMs ||
        previous.refreshKey !== this.currentInputs.refreshKey ||
        previous.retryUnavailable?.maxAttempts !==
          this.currentInputs.retryUnavailable?.maxAttempts ||
        previous.retryUnavailable?.intervalMs !==
          this.currentInputs.retryUnavailable?.intervalMs)
    ) {
      void this.resolveCandidate();
    }
  }

  protected async onInitialize(): Promise<void> {
    this.resolutions = new LatestRequest(this.signal);
    await this.resolveCandidate();
  }

  protected async onCleanup(): Promise<void> {
    this.resolutions?.cancel();
    this.resolutions = null;
  }

  private async resolveCandidate(): Promise<void> {
    const signal = this.resolutions?.start();
    if (!signal) return;
    const outcome = await runTask({
      name: "resolveImageCandidate",
      signal,
      deps: this.deps,
      task: () => this.resolve(),
    });
    if (outcome.kind === "error" || outcome.kind === "defect") {
      throw outcome.error;
    }
  }

  private publish(
    resolvedSrc: string | undefined,
    status: ResolvedImageCandidateStatus,
  ): void {
    this.setState({ resolvedSrc, status });
    this.currentInputs.onChange?.({
      source: this.currentInputs.src,
      resolvedSrc,
      status,
    });
  }

  private resolve(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const { imageSupport, retryUnavailable, profile, maxAgeMs } =
        this.currentInputs;
      const normalizedSrc = this.currentInputs.src
        ? normalizeImageResolverSrc(this.currentInputs.src)
        : undefined;

      if (!normalizedSrc || this.currentInputs.enabled === false) {
        this.publish(undefined, "idle");
        return;
      }

      if (isDirectUiSafeImageUrl(normalizedSrc)) {
        this.publish(normalizedSrc, "ready");
        return;
      }

      if (
        !isBackgroundFetchableImageUrl(normalizedSrc) ||
        typeof imageSupport?.fetchImage !== "function"
      ) {
        this.publish(undefined, "unavailable");
        return;
      }

      this.publish(undefined, "loading");
      const maxAttempts = retryUnavailable
        ? Math.max(1, retryUnavailable.maxAttempts)
        : 1;
      const fetchImageParams = {
        url: normalizedSrc,
        ...(profile == null ? {} : { profile }),
        ...(maxAgeMs == null ? {} : { maxAgeMs }),
        ...(retryUnavailable ? { bypassRecentFailure: true } : {}),
      };

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        if (attempt > 1 && retryUnavailable) {
          yield* Effect.sleep(retryUnavailable.intervalMs);
        }
        // The signal ends only this wait. A download that another image
        // needs continues in the background.
        const shown = yield* Effect.tryPromise({
          try: (signal) =>
            imageSupport.fetchImage(fetchImageParams, { signal }),
          catch: (error) => error,
        }).pipe(
          Effect.flatMap((image) =>
            Effect.try({
              try: () =>
                this.publish(
                  base64ToDataUrl(image.bytesBase64, image.mimeType),
                  "ready",
                ),
              catch: (error) => error,
            }),
          ),
          Effect.result,
        );
        if (Result.isSuccess(shown)) return;
      }

      this.publish(undefined, "unavailable");
    });
  }
}
