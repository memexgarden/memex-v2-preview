import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import {
  getMcpSetupProvider,
  type McpSetupProviderId,
} from "../../../utils/mcp-setup-providers";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { getClientPublicEndpoints } from "@/features/core/utils/api-url";

export interface McpSetupStepLogicDependencies {
  bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling" | "settings">;
  /** The account that opened this step. Another account gets its own Logic. */
  initialInputs: { userId: string | undefined };
}

export type McpSetupTab = "prompt" | "details";

export interface McpSetupStepLogicState {
  tab: McpSetupTab;
  providerId: McpSetupProviderId | null;
  apiKey: string | null;
  apiKeyState: TaskState;
  apiKeyError: string | null;
}

export class McpSetupStepLogic extends Logic<
  McpSetupStepLogicDependencies,
  McpSetupStepLogicState
> {
  constructor(deps: McpSetupStepLogicDependencies) {
    super({
      deps,
      initialState: {
        tab: "prompt",
        providerId: null,
        apiKey: null,
        apiKeyState: "pristine",
        apiKeyError: null,
      },
    });
  }

  /** The runtime config is set before the page renders and does not change. */
  readonly mcpUrl = getClientPublicEndpoints().mcpUrl;

  setTab = (tab: McpSetupTab): void => {
    this.setState({ tab });
  };

  /** The text to paste into an agent: the MCP URL, and the key only for providers that send it. */
  getAgentPrompt(state: Readonly<McpSetupStepLogicState>): string {
    const intro =
      "Connect to Memex, my personal knowledge base, through its MCP server.";
    const urlLine = `MCP URL: ${this.mcpUrl}`;
    const provider =
      state.providerId != null ? getMcpSetupProvider(state.providerId) : null;
    if (provider?.authMode !== "apiKey") {
      return [
        intro,
        "",
        urlLine,
        "",
        "Sign in to Memex via OAuth when the client asks you to authenticate.",
      ].join("\n");
    }
    return [
      intro,
      "",
      urlLine,
      `API key: ${state.apiKey ?? "<your Memex API key>"}`,
      "",
      "Send the API key in the X-Api-Key header of every request.",
    ].join("\n");
  }

  selectProvider = (providerId: McpSetupProviderId): void => {
    this.setState({ providerId });
    // Only providers that send the key need it; the others sign in with OAuth.
    if (
      getMcpSetupProvider(providerId).authMode === "apiKey" &&
      this.state.apiKeyState === "pristine"
    ) {
      void this.loadApiKey();
    }
  };

  goBack = (): void => {
    this.setState({ providerId: null });
  };

  retryLoadApiKey = (): void => {
    void this.loadApiKey();
  };

  private loadApiKey(): Promise<void> {
    return this.executeTask("apiKey", () => this.apiKeyEffect());
  }

  private apiKeyEffect(): Effect.Effect<void, unknown> {
    const { signal } = this;
    const { settings } = this.deps.bgModules;
    const { userId } = this.currentInputs;
    return Effect.gen({ self: this }, function* () {
      const stored = yield* Effect.tryPromise({
        try: () => settings.getMcpApiKey(),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (!signal.aborted) this.reportKeyError(error);
          }),
        ),
      );
      if (signal.aborted) return;
      // Generating rotates the key, so only do it when the user has none yet.
      const apiKey = stored.apiKey ?? (yield* this.newApiKeyEffect(userId));
      if (signal.aborted) return;
      this.setState({ apiKey });
    });
  }

  /** The new key replaces the stored one, so it and its failure report finish also after the page closes. */
  private newApiKeyEffect(
    userId: string | undefined,
  ): Effect.Effect<string, unknown> {
    const { settings } = this.deps.bgModules;
    return Effect.uninterruptible(
      Effect.tryPromise({
        try: () =>
          settings.generateMcpApiKey(
            userId ? { expectedUserId: userId } : undefined,
          ),
        catch: (error) => error,
      }).pipe(
        Effect.map(({ apiKey }) => apiKey),
        Effect.tapError((error) =>
          Effect.sync(() => this.reportKeyError(error)),
        ),
      ),
    );
  }

  private reportKeyError(error: unknown): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "onboarding-mcp-api-key", errorClass: "yellow" },
    });
  }
}
