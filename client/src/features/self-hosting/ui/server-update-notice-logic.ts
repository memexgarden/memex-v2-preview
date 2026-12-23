import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  MEMEX_SERVER_UPDATE_NOTICE_MESSAGE,
  type MemexServerUpdateNoticeMessage,
  type MemexServerUpdateNoticeResponse,
} from "../utils/extension/server-update-messages";

type Dependencies = {
  bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">;
};

export interface ServerUpdateNoticeLogicState {
  /** The active self-hosted server needs an update for this extension. */
  required: boolean;
  /** The signed-in user is an instance admin and may start the update. */
  isAdmin: boolean;
  /** The extension has a session; false asks the user to sign in. */
  signedIn: boolean;
  openSettingsState: TaskState;
  openSettingsError: string | null;
}

async function sendNoticeMessage(
  message: MemexServerUpdateNoticeMessage,
): Promise<MemexServerUpdateNoticeResponse & { ok: true }> {
  const response = (await chrome.runtime.sendMessage(
    message,
  )) as MemexServerUpdateNoticeResponse | null;
  if (!response?.ok) {
    throw new Error(response?.error ?? "The Memex extension did not respond");
  }
  return response;
}

/**
 * Tells the in-page UI that the server needs an update. The page can reach
 * this UI, so its button only opens the extension's settings page, where the
 * admin confirms the update.
 */
export class ServerUpdateNoticeLogic extends Logic<
  Dependencies,
  ServerUpdateNoticeLogicState
> {
  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: {
        required: false,
        isAdmin: false,
        signedIn: false,
        openSettingsState: "pristine",
        openSettingsError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    // Only the extension has a background that follows the server.
    if (typeof chrome === "undefined" || !chrome.runtime?.id) return;
    const signal = this.signal;
    await runTask({
      task: () => this.loadStatusEffect(signal),
      signal,
      deps: this.deps,
      name: "loadStatus",
    });
  }

  private loadStatusEffect(signal: AbortSignal): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: () =>
          sendNoticeMessage({
            type: MEMEX_SERVER_UPDATE_NOTICE_MESSAGE,
            action: "status",
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      this.setState({
        required: response.required === true,
        isAdmin: response.isAdmin === true,
        signedIn: response.signedIn === true,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.captureError(error, "self-hosting:server-update-notice");
        }),
      ),
    );
  }

  openSettings = (): Promise<void> =>
    this.executeTask("openSettings", () => this.openSettingsEffect());

  private openSettingsEffect(): Effect.Effect<void, unknown> {
    // The page can close while the settings open, and a failure is still reported.
    return Effect.uninterruptible(
      Effect.tryPromise({
        try: () =>
          sendNoticeMessage({
            type: MEMEX_SERVER_UPDATE_NOTICE_MESSAGE,
            action: "open-settings",
          }),
        catch: (error) => error,
      }).pipe(
        Effect.asVoid,
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.captureError(
              error,
              "self-hosting:server-update-open-settings",
            ),
          ),
        ),
      ),
    );
  }

  private captureError(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }
}
