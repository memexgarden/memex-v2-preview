import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { getPreservedMobileViewerSearch } from "@/features/core/utils/open-in-viewer";
import {
  buildSharedExternalUrlPath,
  buildSharedReadPath,
} from "@app/common/features/core/utils/content/shared-link-url";
import type { ToolPageDependencies } from "../tool-page-dependencies";
import {
  runInToolSession,
  type ToolSession,
} from "../../utils/open-tool-session";
import { normalizeWebsiteToolUrl } from "../../utils/website-tool-url";

function buildWebsiteToolViewerUrl(input: {
  url: string;
  search?: string;
}): string {
  const preservedSearch = getPreservedMobileViewerSearch(input.search ?? "");
  const params = new URLSearchParams(preservedSearch);
  const path = buildSharedExternalUrlPath({ url: input.url, mode: "notes" });
  const queryString = params.toString().replace(/\+/g, "%20");
  return `${path}${queryString ? `?${queryString}` : ""}`;
}

export interface WebsiteToolLandingLogicDependencies extends Pick<
  ToolPageDependencies,
  "loadWebPlatform"
> {
  window: Window;
}

export interface WebsiteToolLandingLogicState {
  value: string;
  error: string | null;
  sessionState: TaskState;
  sessionError: string | null;
  isAutoOpening: boolean;
}

export class WebsiteToolLandingLogic extends Logic<
  { initialInputs: WebsiteToolLandingLogicDependencies },
  WebsiteToolLandingLogicState
> {
  private redirectedUrl: string | null = null;

  constructor(deps: { initialInputs: WebsiteToolLandingLogicDependencies }) {
    super({
      deps,

      initialState: {
        value: "",
        error: null,
        isAutoOpening: false,
        sessionState: "pristine",
        sessionError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const autoOpenUrl = normalizeWebsiteToolUrl(
      new URLSearchParams(this.currentInputs.window.location.search).get(
        "openUrl",
      ) ?? "",
    );
    this.setState({ isAutoOpening: autoOpenUrl != null });

    await this.executeTask("session", () =>
      // The page of the link is saved also when this page closes first.
      Effect.uninterruptible(this.openSessionEffect(autoOpenUrl)),
    );
  }

  private openSessionEffect(
    autoOpenUrl: string | null,
  ): Effect.Effect<void, Error> {
    const openLink = Effect.fnUntraced(
      { self: this },
      function* ({ bgModules: { pageInteractions }, userId }: ToolSession) {
        if (!autoOpenUrl) {
          return;
        }

        const savedEntity = yield* Effect.tryPromise({
          try: () =>
            pageInteractions.saveContentEntity({
              data: { url: autoOpenUrl, title: autoOpenUrl },
              ...(userId !== undefined && { expectedUserId: userId }),
            }),
          catch: (error) => error,
        });
        if (this.signal.aborted) return;
        const libraryEntryId = yield* Effect.tryPromise({
          try: () =>
            pageInteractions.getCurrentUserLibraryEntryIdForContentId({
              contentEntityId: savedEntity.id,
            }),
          catch: (error) => error,
        });
        if (!this.signal.aborted) {
          yield* Effect.try({
            try: () => {
              this.currentInputs.window.location.href = buildSharedReadPath({
                contentId: libraryEntryId ?? savedEntity.id,
              });
            },
            catch: (error) => error,
          });
        }
      },
    );
    return runInToolSession({
      loadWebPlatform: this.currentInputs.loadWebPlatform,
      failureContext: "Failed to open a link in the website tool",
      work: openLink,
    }).pipe(
      Effect.mapError((error) => {
        console.warn(
          "Failed to initialize anonymous website tool session",
          error,
        );
        if (!this.signal.aborted && autoOpenUrl) {
          this.setState({
            isAutoOpening: false,
            error: "Unable to initialize the reader. Please try again.",
          });
        }
        return new Error("Unable to initialize the reader. Please try again.");
      }),
    );
  }

  setValue = (value: string): void => {
    this.setState({ value, ...(this.state.error ? { error: null } : {}) });
  };

  submit = (): void => {
    const normalizedUrl = normalizeWebsiteToolUrl(this.state.value);
    if (!normalizedUrl) {
      this.setState({ error: "Paste a valid public website URL." });
      return;
    }
    this.openViewer(normalizedUrl);
  };

  private openViewer(url: string): void {
    if (this.redirectedUrl === url) {
      return;
    }
    this.redirectedUrl = url;
    this.setState({ error: null });
    this.currentInputs.window.location.href = buildWebsiteToolViewerUrl({
      url,
      search: this.currentInputs.window.location.search,
    });
  }
}
