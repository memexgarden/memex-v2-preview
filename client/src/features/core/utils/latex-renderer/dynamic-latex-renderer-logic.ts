import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type {
  DynamicLatexServiceInterface,
  LatexRenderer,
  LatexRendererSubscriber,
} from "./types";

interface DynamicLatexRendererLogicDependencies {
  service: DynamicLatexServiceInterface;
}

interface DynamicLatexRendererLogicState {
  preloadState: TaskState;
  preloadError: string | null;
}

export class DynamicLatexRendererLogic
  extends Logic<
    DynamicLatexRendererLogicDependencies,
    DynamicLatexRendererLogicState
  >
  implements LatexRenderer
{
  private readonly htmlCache = new Map<string, string>();
  private readonly subscribers = new Set<LatexRendererSubscriber>();
  private loadPromise: Promise<void> | null = null;

  constructor(deps: DynamicLatexRendererLogicDependencies) {
    super({
      deps,
      initialState: { preloadState: "pristine", preloadError: null },
    });
  }

  isLatexRendererReady: LatexRenderer["isLatexRendererReady"] = () =>
    this.deps.service.isReady();

  preloadLatexRenderer: LatexRenderer["preloadLatexRenderer"] = () => {
    if (this.deps.service.isReady()) {
      return Promise.resolve();
    }
    this.loadPromise ??= this.loadRenderer().finally(() => {
      this.loadPromise = null;
    });
    return this.loadPromise;
  };

  private async loadRenderer(): Promise<void> {
    await this.executeTask("preload", () =>
      Effect.tryPromise({
        try: () => this.deps.service.preload(),
        catch: (error) => error,
      }).pipe(
        Effect.andThen(
          Effect.try({
            try: () => this.notifySubscribers(),
            catch: (error) => error,
          }),
        ),
      ),
    );
    if (this.state.preloadState === "error") {
      throw new Error(
        this.state.preloadError ?? "Failed to load LaTeX renderer",
      );
    }
  }

  renderLatexToString: LatexRenderer["renderLatexToString"] = (
    latex,
    options,
  ) => {
    const cacheKey = JSON.stringify([latex, options]);
    const cachedHtml = this.htmlCache.get(cacheKey);
    if (cachedHtml != null) {
      return cachedHtml;
    }

    const html = this.deps.service.renderLatexToString(latex, options);
    if (html != null) {
      this.htmlCache.set(cacheKey, html);
    }
    return html;
  };

  subscribeToLatexRenderer: LatexRenderer["subscribeToLatexRenderer"] = (
    subscriber,
  ) => {
    this.subscribers.add(subscriber);

    return () => {
      this.subscribers.delete(subscriber);
    };
  };

  private notifySubscribers(): void {
    for (const subscriber of this.subscribers) {
      subscriber();
    }
  }
}
