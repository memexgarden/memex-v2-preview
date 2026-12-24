import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import {
  MEMEX_LATEX_RENDER_REQUEST,
  type LatexRenderRequestMessage,
} from "./extension-messages";
import type {
  LatexOffscreenServiceInterface,
  LatexRenderer,
  LatexRendererSubscriber,
} from "./types";

interface LatexRendererLogicDependencies {
  logger: LoggerServiceInterface;
  offscreenService: LatexOffscreenServiceInterface;
}

interface LatexRendererLogicState {}

export class LatexRendererLogic
  extends Logic<LatexRendererLogicDependencies, LatexRendererLogicState>
  implements LatexRenderer
{
  private readonly htmlCache = new Map<string, string>();
  private readonly pendingRequests = new Map<string, AbortSignal>();
  private readonly subscribers = new Set<LatexRendererSubscriber>();
  private requestCounter = 0;

  constructor(deps: LatexRendererLogicDependencies) {
    super({ deps, initialState: {} });
  }

  isLatexRendererReady: LatexRenderer["isLatexRendererReady"] = () => true;

  preloadLatexRenderer: LatexRenderer["preloadLatexRenderer"] = async () => {};

  renderLatexToString: LatexRenderer["renderLatexToString"] = (
    latex,
    options,
  ) => {
    const cacheKey = this.getCacheKey(latex, options);
    const cachedHtml = this.htmlCache.get(cacheKey);

    if (cachedHtml != null) {
      return cachedHtml;
    }

    this.requestLatexRender(latex, options, cacheKey);
    return null;
  };

  subscribeToLatexRenderer: LatexRenderer["subscribeToLatexRenderer"] = (
    subscriber,
  ) => {
    this.subscribers.add(subscriber);

    return () => {
      this.subscribers.delete(subscriber);
    };
  };

  private getCacheKey(
    latex: string,
    options: Parameters<LatexRenderer["renderLatexToString"]>[1],
  ): string {
    return JSON.stringify([latex, options]);
  }

  private notifySubscribers(): void {
    for (const subscriber of this.subscribers) {
      subscriber();
    }
  }

  private requestLatexRender(
    latex: string,
    options: Parameters<LatexRenderer["renderLatexToString"]>[1],
    cacheKey: string,
  ): void {
    if (
      this.pendingRequests.get(cacheKey)?.aborted === false ||
      !this.deps.offscreenService.isAvailable()
    ) {
      return;
    }

    const requestId = `latex-${Date.now()}-${this.requestCounter++}`;
    // Replaces a request that a cleanup stopped.
    const request = new LatestRequest(this.signal);
    const signal = request.start();
    this.pendingRequests.set(cacheKey, signal);
    const { logger } = this.deps;

    void runTask({
      name: "renderLatex",
      signal,
      deps: { services: { logger } },
      task: () =>
        this.renderLatexEffect({
          request: {
            type: MEMEX_LATEX_RENDER_REQUEST,
            requestId,
            latex,
            options,
          },
          cacheKey,
          signal,
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              // Removes the abort listener of this request from the Logic signal.
              request.cancel();
              if (this.pendingRequests.get(cacheKey) === signal) {
                this.pendingRequests.delete(cacheKey);
              }
            }),
          ),
        ),
    });
  }

  private renderLatexEffect({
    request,
    cacheKey,
    signal,
  }: {
    request: LatexRenderRequestMessage;
    cacheKey: string;
    signal: AbortSignal;
  }): Effect.Effect<void> {
    const { logger, offscreenService } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: () => offscreenService.renderLatex(request),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      if (response?.type === "MEMEX_LATEX_RENDER_RESPONSE") {
        this.htmlCache.set(cacheKey, response.html);
        yield* Effect.try({
          try: () => this.notifySubscribers(),
          catch: (error) => error,
        });
      } else if (response?.type === "MEMEX_LATEX_RENDER_ERROR") {
        logger.warn("Offscreen LaTeX render failed", {
          error: response.error,
        });
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          logger.warn("Failed to render LaTeX in offscreen document", {
            error,
          });
        }),
      ),
    );
  }
}
