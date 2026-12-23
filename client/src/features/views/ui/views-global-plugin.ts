import { Effect, Result } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { createReader } from "@/features/core/logic/global-reader";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type {
  ListViewsOutput,
  ViewListItem,
} from "@app/common/features/views/types";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import { collectViewExpressionTagIds } from "@app/common/features/views/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ViewsGlobalLogicPluginState, ViewsReader } from "../types";

export type { ViewsGlobalLogicPluginState } from "../types";

type ViewsPluginEvent = Extract<ExtUIEvent, { type: "showError" }>;

export interface ViewsGlobalLogicPluginDependencies {
  getTagsState(): Readonly<{ tagEntities: Record<string, TagEntity> }>;
  cacheTagEntities(tagEntities: TagEntity[]): void;
  loadLibraryResourcesIntoGlobalCache(options?: {
    force?: boolean;
  }): Promise<LibraryResourceSnapshot>;
  events: {
    emitDetached(event: ViewsPluginEvent): void;
  };
}

export class ViewsGlobalPlugin extends LogicPlugin<
  ViewsGlobalLogicPluginDependencies,
  ViewsGlobalLogicPluginState
> {
  private loadViewsPromise: Promise<ListViewsOutput> | null = null;

  applyViewerBridgeSnapshot(
    update: Partial<ViewsGlobalLogicPluginState>,
  ): void {
    this.setState(update);
  }

  constructor(deps: ViewsGlobalLogicPluginDependencies) {
    super({
      deps,
      initialState: {
        loadState: "pristine",
        loadError: null,
        views: [],
      },
    });
  }

  setCachedLibraryViews(
    views: ViewListItem[],
    loadState: TaskState,
    loadError: string | null = null,
  ): void {
    if (loadState === "pristine") this.loadViewsPromise = null;
    this.setState({ views, loadState, loadError });
  }

  setCachedViews = (views: ViewListItem[]): void => {
    this.setState({
      loadState: "success",
      loadError: null,
      views,
    });
  };

  private isExpectedLoggedOutLoadError(error: unknown): boolean {
    if (!(error instanceof Error)) {
      return false;
    }

    return (
      error.message.includes("User is not authenticated") ||
      error.message.includes("Authentication required") ||
      error.message.includes("User ID is required")
    );
  }

  private getReferencedTagEntities(views: ViewListItem[]): TagEntity[] {
    const tagEntities = this.deps.getTagsState().tagEntities;
    const tagIds = new Set(
      views.flatMap((view) =>
        collectViewExpressionTagIds(view.scope.expression),
      ),
    );

    return [...tagIds]
      .map((tagId) => tagEntities[tagId])
      .filter((tag): tag is TagEntity => tag != null);
  }

  private cacheReferencedTags(tagEntities: TagEntity[]): void {
    if (tagEntities.length === 0) {
      return;
    }

    this.deps.cacheTagEntities(tagEntities);
  }

  loadViewsIntoCache = async (
    options: { force?: boolean } = {},
  ): Promise<ListViewsOutput> => {
    if (!options.force) {
      if (this.state.loadState === "success") {
        return {
          views: this.state.views,
          tagEntities: this.getReferencedTagEntities(this.state.views),
        };
      }

      if (this.loadViewsPromise) {
        return this.loadViewsPromise;
      }
    }

    const signal = this.signal;
    // A reload keeps loaded views in `success` until the new ones
    // replace them.
    if (this.state.loadState !== "success") {
      this.setState({ loadState: "running", loadError: null });
    }

    const loadPromise: Promise<ListViewsOutput> = runCacheRead(
      Effect.gen({ self: this }, function* () {
        const result = yield* Effect.result(
          cacheRead(() =>
            this.deps.loadLibraryResourcesIntoGlobalCache(options),
          ),
        );
        if (this.loadViewsPromise !== loadPromise) {
          return yield* Effect.fail(
            Result.isFailure(result)
              ? result.failure
              : new DOMException("Library changed", "AbortError"),
          );
        }
        if (Result.isSuccess(result)) {
          const resources = result.success;
          const output = {
            views: resources.views,
            tagEntities: resources.tags,
          };
          if (signal.aborted) return output;
          this.cacheReferencedTags(output.tagEntities);

          this.setState({
            loadState: "success",
            loadError: null,
            views: output.views,
          });

          return output;
        }
        const error = result.failure;
        if (error instanceof Error && error.name === "AbortError")
          return yield* Effect.fail(error);
        if (this.isExpectedLoggedOutLoadError(error)) {
          // Without a user there are no views.
          const emptyOutput = { views: [], tagEntities: [] };
          if (signal.aborted) return emptyOutput;
          this.setState({
            loadState: "success",
            loadError: null,
            views: [],
          });
          return emptyOutput;
        }

        // The library owner has already reported its own failure.
        if (this.state.loadState === "error") return yield* Effect.fail(error);
        this.setState({
          loadState: "error",
          loadError: error instanceof Error ? error.message : String(error),
        });
        if (!signal.aborted) {
          this.deps.events.emitDetached({
            type: "showError",
            errorCategory: "yellow",
            message: "Error loading views: " + (error as Error).message,
          });
        }
        return yield* Effect.fail(error);
      }),
    );

    this.loadViewsPromise = loadPromise;

    try {
      return await loadPromise;
    } finally {
      if (this.loadViewsPromise === loadPromise) {
        this.loadViewsPromise = null;
      }
    }
  };

  readonly reader: ViewsReader = createReader(this, {
    loadViewsIntoCache: this.loadViewsIntoCache,
    setCachedViews: this.setCachedViews,
  });
}
