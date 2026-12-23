import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { YoutubeToolMode } from "../../types";
import type { ToolPageDependencies } from "../tool-page-dependencies";
import { openToolSession } from "../../utils/open-tool-session";
import {
  buildYoutubeToolViewerUrl,
  normalizeYoutubeToolUrl,
} from "../../utils/youtube-tool-url";

export interface YoutubeToolLandingLogicDependencies extends Pick<
  ToolPageDependencies,
  "loadWebPlatform"
> {
  mode: YoutubeToolMode;
  window: Window;
}

export interface YoutubeToolLandingLogicState {
  value: string;
  error: string | null;
  sessionState: TaskState;
  sessionError: string | null;
}

export class YoutubeToolLandingLogic extends Logic<
  { initialInputs: YoutubeToolLandingLogicDependencies },
  YoutubeToolLandingLogicState
> {
  private redirectedUrl: string | null = null;

  constructor(deps: { initialInputs: YoutubeToolLandingLogicDependencies }) {
    super({
      deps,

      initialState: {
        value: "",
        error: null,
        sessionState: "pristine",
        sessionError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    await this.executeTask("session", () =>
      // The anonymous user is made also when the page closes first.
      Effect.uninterruptible(
        openToolSession(this.currentInputs.loadWebPlatform),
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            console.warn("Failed to initialize anonymous tool session", error),
          ),
        ),
        Effect.asVoid,
      ),
    );
  }

  setValue = (value: string): void => {
    this.setState({ value, ...(this.state.error ? { error: null } : {}) });
    const normalizedUrl = normalizeYoutubeToolUrl(value);
    if (normalizedUrl) {
      this.openViewer(normalizedUrl);
    }
  };

  submit = (): void => {
    const normalizedUrl = normalizeYoutubeToolUrl(this.state.value);
    if (!normalizedUrl) {
      this.setState({ error: "Paste a valid YouTube video URL." });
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
    this.currentInputs.window.location.href = buildYoutubeToolViewerUrl({
      url,
      mode: this.currentInputs.mode,
      search: this.currentInputs.window.location.search,
    });
  }
}
