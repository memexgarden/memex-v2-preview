import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import {
  aiRuntimeProviderSupportsSubscription,
  type AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import type { OpenRouterApiKeyStatus } from "@app/common/features/ai-chat/types";
import type { AiRuntimeSubscriptionCeremony } from "@/features/ai-runtime/services/types";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { AIChatDependencies } from "../ai-chat-logic-types";

type ConnectionMethod = "api_key" | "subscription";
export type ConnectionProvider = AiRuntimeProvider | "openrouter";

const PROVIDER_LABELS: Record<ConnectionProvider, string> = {
  codex: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
  muse: "Muse Code",
  kimi: "Kimi",
  qwen: "Qwen",
  openrouter: "OpenRouter",
};

function isReachabilityError(message: string): boolean {
  return /could not reach memex|failed to fetch|network request failed|network connection|internet connection/i.test(
    message,
  );
}

function isRejectedApiKeyError(error: unknown, message: string): boolean {
  const errorCode =
    error && typeof error === "object" && "errorCode" in error
      ? (error as { errorCode?: unknown }).errorCode
      : undefined;
  return (
    errorCode === "provider_key_invalid" ||
    /rejected the (?:supplied|provided) (?:api )?key/i.test(message)
  );
}

function formatProviderConnectionError(
  provider: ConnectionProvider,
  error: unknown,
  fallback: string,
): { message: string; shouldCapture: boolean } {
  const label = PROVIDER_LABELS[provider];
  const rawMessage = error instanceof Error ? error.message : String(error);

  if (isRejectedApiKeyError(error, rawMessage)) {
    return {
      message: `${label} rejected this API key. Check the key and try again.`,
      shouldCapture: false,
    };
  }

  if (isReachabilityError(rawMessage)) {
    return {
      message:
        "Could not reach Memex. Check your internet connection and try again.",
      shouldCapture: false,
    };
  }

  return {
    message: fallback,
    shouldCapture: true,
  };
}

interface ProviderConnectionGateLogicDependencies extends Pick<
  AIChatDependencies,
  "bgModules" | "services"
> {
  defaultProvider?: AiRuntimeProvider;
  onConnected: (
    openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
  ) => Promise<void>;
}

export interface ProviderConnectionGateLogicState {
  selectedProvider: AiRuntimeProvider;
  providerMenuTarget: HTMLElement | null;
  expandedProvider: ConnectionProvider | null;
  connectionMethod: ConnectionMethod | null;
  apiKeyDrafts: Record<ConnectionProvider, string>;
  ceremonies: Partial<Record<AiRuntimeProvider, AiRuntimeSubscriptionCeremony>>;
  connectionState: TaskState;
  cancelSubscriptionState: TaskState;
  cancelSubscriptionError: string | null;
  isSubscriptionSignInOpen: boolean;
  authorizationCode: string;
  codeSubmissionState: "idle" | "submitting" | "submitted";
  error: string | null;
}

export type ProviderConnectionGateLogicIdentityDependencies = Pick<
  ProviderConnectionGateLogicDependencies,
  "services" | "bgModules"
>;
export type ProviderConnectionGateLogicProps = Omit<
  ProviderConnectionGateLogicDependencies,
  keyof ProviderConnectionGateLogicIdentityDependencies
>;

export class ProviderConnectionGateLogic extends Logic<
  ProviderConnectionGateLogicIdentityDependencies & {
    initialInputs: ProviderConnectionGateLogicProps;
  },
  ProviderConnectionGateLogicState
> {
  private connectionAttemptId = 0;
  private readonly signInUpdates = new LatestRequest(() => this.signal);
  private activeCeremonyId: string | null = null;
  private readonly pendingSubscriptionCancellations = new Set<string>();

  constructor(
    deps: ProviderConnectionGateLogicIdentityDependencies & {
      initialInputs: ProviderConnectionGateLogicProps;
    },
  ) {
    const props = deps.initialInputs;
    const { defaultProvider } = props;
    const selectedProvider =
      defaultProvider && aiRuntimeProviderSupportsSubscription(defaultProvider)
        ? defaultProvider
        : "codex";
    // A provider without a subscription has one way to connect, so its key
    // field is open from the start.
    const keyProvider =
      defaultProvider && !aiRuntimeProviderSupportsSubscription(defaultProvider)
        ? defaultProvider
        : null;
    super({
      deps,
      initialState: {
        selectedProvider,
        providerMenuTarget: null,
        expandedProvider: keyProvider,
        connectionMethod: keyProvider ? "api_key" : null,
        apiKeyDrafts: {
          codex: "",
          claude: "",
          grok: "",
          muse: "",
          kimi: "",
          qwen: "",
          openrouter: "",
        },
        ceremonies: {},
        connectionState: "pristine",
        cancelSubscriptionState: "pristine",
        cancelSubscriptionError: null,
        isSubscriptionSignInOpen: false,
        authorizationCode: "",
        codeSubmissionState: "idle",
        error: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (
      this.state.connectionMethod === "api_key" &&
      this.state.connectionState === "running"
    ) {
      this.setState({ connectionState: "pristine" });
    }
  }

  protected async onCleanup(): Promise<void> {
    this.connectionAttemptId += 1;
    await this.cancelActiveSubscription();
  }

  private startConnectionAttempt(): number {
    this.signInUpdates.cancel();
    this.connectionAttemptId += 1;
    return this.connectionAttemptId;
  }

  private async cancelActiveSubscription(): Promise<void> {
    if (this.activeCeremonyId) {
      this.pendingSubscriptionCancellations.add(this.activeCeremonyId);
      this.activeCeremonyId = null;
    }
    const attempted = new Set<string>();
    while (
      this.state.cancelSubscriptionState !== "running" &&
      [...this.pendingSubscriptionCancellations].some(
        (id) => !attempted.has(id),
      )
    ) {
      await this.executeTask("cancelSubscription", async () => {
        for (const id of this.pendingSubscriptionCancellations) {
          if (attempted.has(id)) continue;
          attempted.add(id);
          try {
            await this.deps.bgModules.aiExecutions.cancelSubscription(id);
            this.pendingSubscriptionCancellations.delete(id);
          } catch (error) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the close itself cancels the sign-in, so a failed cancellation is reported also when the gate has closed.
            this.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "provider-connection-gate:cancel-subscription",
                errorClass: "yellow",
              },
            });
          }
        }
        if (this.pendingSubscriptionCancellations.size > 0) {
          throw new Error(
            "Could not cancel the previous subscription sign-in.",
          );
        }
      });
      if (this.signal.aborted) return;
    }
  }

  resetConnection = (): void => {
    this.startConnectionAttempt();
    this.setState({
      expandedProvider: null,
      connectionMethod: null,
      connectionState: "pristine",
      isSubscriptionSignInOpen: false,
      authorizationCode: "",
      codeSubmissionState: "idle",
      error: null,
    });
    void this.cancelActiveSubscription();
  };

  openProviderMenu = (target: HTMLElement): void => {
    this.setState({ providerMenuTarget: target });
  };

  closeProviderMenu = (): void => {
    this.setState({ providerMenuTarget: null });
  };

  /** Picking a provider in the menu starts its subscription link right away. */
  selectSubscriptionProvider = (provider: AiRuntimeProvider): void => {
    this.setState({ providerMenuTarget: null });
    this.chooseSubscription(provider);
  };

  chooseApiKey = (provider: ConnectionProvider): void => {
    this.resetConnection();
    this.setState({
      expandedProvider: provider,
      connectionMethod: "api_key",
      error: null,
    });
  };

  chooseSubscription = (provider: AiRuntimeProvider): void => {
    this.resetConnection();
    this.setState({
      selectedProvider: provider,
      expandedProvider: provider,
      connectionMethod: "subscription",
      ceremonies: { ...this.state.ceremonies, [provider]: undefined },
      error: null,
    });
    void this.connectSubscription(provider);
  };

  /** Ref of the key field of the provider that the gate opened for. */
  focusKeyField = (element: HTMLInputElement | null): void => {
    element?.focus();
  };

  setApiKeyDraft = (provider: ConnectionProvider, value: string): void => {
    this.setState({
      apiKeyDrafts: {
        ...this.state.apiKeyDrafts,
        [provider]: value,
      },
      error: null,
    });
  };

  handleApiKeyKeyDown(
    event: {
      stopPropagation: () => void;
      defaultPrevented: boolean;
      nativeEvent: { isComposing: boolean };
      key: string;
    },
    provider: ConnectionProvider,
  ): void {
    event.stopPropagation();
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Enter") void this.connectApiKey(provider);
  }

  connectApiKey = async (provider: ConnectionProvider): Promise<void> => {
    const apiKey = this.state.apiKeyDrafts[provider].trim();
    if (!apiKey) {
      this.setState({ error: "Enter an API key first." });
      return;
    }
    const attemptId = this.startConnectionAttempt();
    this.setState({
      expandedProvider: provider,
      connectionMethod: "api_key",
      connectionState: "running",
      error: null,
    });
    // A new attempt can start during another one, which executeTask refuses.
    await Effect.runPromise(
      this.connectApiKeyEffect({
        provider,
        apiKey,
        attemptId,
        signal: this.signal,
      }),
    );
  };

  // A submitted key and its failure report also finish after the gate closes.
  private connectApiKeyEffect({
    provider,
    apiKey,
    attemptId,
    signal,
  }: {
    provider: ConnectionProvider;
    apiKey: string;
    attemptId: number;
    signal: AbortSignal;
  }): Effect.Effect<void> {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const openRouterKeyStatus = yield* this.saveApiKey(provider, apiKey);
        if (signal.aborted || attemptId !== this.connectionAttemptId) return;
        if (this.state.apiKeyDrafts[provider].trim() === apiKey) {
          this.setApiKeyDraft(provider, "");
        }
        yield* Effect.tryPromise({
          try: () => this.currentInputs.onConnected(openRouterKeyStatus),
          catch: (error) => error,
        });
        if (signal.aborted || attemptId !== this.connectionAttemptId) return;
        this.setState({ connectionState: "success" });
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            const message = this.reportConnectionError({
              provider,
              error,
              context: "provider-connection-gate:connect-api-key",
            });
            if (signal.aborted || attemptId !== this.connectionAttemptId)
              return;
            this.setState({ connectionState: "error", error: message });
          }),
        ),
      ),
    );
  }

  /** Gives the new key status of OpenRouter, which only OpenRouter has. */
  private saveApiKey(
    provider: ConnectionProvider,
    apiKey: string,
  ): Effect.Effect<OpenRouterApiKeyStatus | null | undefined, unknown> {
    const { aiExecutions, settings } = this.deps.bgModules;
    return Effect.tryPromise({
      try: () =>
        provider === "openrouter"
          ? settings
              .saveOpenRouterApiKey(apiKey)
              .then(({ aiChat }) => aiChat.config.openRouterApiKeyStatus)
          : aiExecutions
              .createApiKeyConnection({ provider, apiKey })
              .then(() => undefined),
      catch: (error) => error,
    });
  }

  /** Reports an unexpected error, and gives the message for the user. */
  private reportConnectionError({
    provider,
    error,
    context,
  }: {
    provider: ConnectionProvider;
    error: unknown;
    context: string;
  }): string {
    const { message, shouldCapture } = formatProviderConnectionError(
      provider,
      error,
      `Could not connect ${PROVIDER_LABELS[provider]} right now. Please try again.`,
    );
    if (shouldCapture) {
      this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: { context, errorClass: "yellow" },
      });
    }
    return message;
  }

  openSubscriptionSignIn = async (
    provider: AiRuntimeProvider,
  ): Promise<void> => {
    const ceremony = this.state.ceremonies[provider];
    if (!ceremony?.verificationUrl) return;

    const attemptId = this.connectionAttemptId;
    this.setState({ error: null });
    const copyPromise =
      ceremony.provider !== "claude" && ceremony.userCode
        ? copyTextToClipboard(this.deps.services.clipboard, ceremony.userCode, {
            allowPermissionPrompt: true,
          })
        : Promise.resolve();
    const loginWindow = window.open("about:blank", "_blank");
    if (!loginWindow) {
      await copyPromise.catch(() => undefined);
      if (attemptId !== this.connectionAttemptId) return;
      this.setState({
        error: "Allow pop-ups for Memex, then press Continue again.",
      });
      return;
    }
    loginWindow.opener = null;
    try {
      await copyPromise;
      if (attemptId !== this.connectionAttemptId) {
        loginWindow.close();
        return;
      }
      loginWindow.location.replace(ceremony.verificationUrl);
      this.setState({ isSubscriptionSignInOpen: true });
    } catch {
      loginWindow.close();
      if (attemptId !== this.connectionAttemptId) return;
      this.setState({
        error:
          "The code could not be copied automatically. Copy the code above, then try again.",
      });
    }
  };

  setAuthorizationCode = (authorizationCode: string): void => {
    this.setState({ authorizationCode });
  };

  submitAuthorizationCode = async (): Promise<void> => {
    const ceremony = this.state.ceremonies[this.state.selectedProvider];
    const code = this.state.authorizationCode.trim();
    if (
      ceremony?.provider !== "claude" ||
      ceremony.status !== "waiting_for_user" ||
      !code ||
      this.state.codeSubmissionState !== "idle"
    ) {
      return;
    }
    const attemptId = this.connectionAttemptId;
    this.setState({ codeSubmissionState: "submitting", error: null });
    try {
      await this.deps.bgModules.aiExecutions.submitSubscriptionCode(
        ceremony.id,
        code,
      );
      if (attemptId !== this.connectionAttemptId) return;
      this.setState({
        authorizationCode: "",
        codeSubmissionState: "submitted",
      });
    } catch (error) {
      const formatted = formatProviderConnectionError(
        this.state.selectedProvider,
        error,
        "Could not verify the authorization code right now. Check the code and try again.",
      );
      if (formatted.shouldCapture) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user sent the code, so its failure is reported also when the gate has closed.
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "provider-connection-gate:submit-authorization-code",
            errorClass: "yellow",
          },
        });
      }
      if (attemptId !== this.connectionAttemptId) return;
      this.setState({
        codeSubmissionState: "idle",
        error: formatted.message,
      });
    }
  };

  /**
   * The server owns an accepted sign-in, so a sign-in that starts after the
   * gate closed or another attempt replaced it is cancelled. Gives null then.
   */
  private startCeremony(
    provider: AiRuntimeProvider,
    signal: AbortSignal,
  ): Effect.Effect<AiRuntimeSubscriptionCeremony | null, unknown> {
    const { aiExecutions } = this.deps.bgModules;
    return Effect.uninterruptible(
      Effect.gen(function* () {
        const ceremony = yield* Effect.tryPromise({
          try: () => aiExecutions.startSubscription({ provider }),
          catch: (error) => error,
        });
        if (!signal.aborted) return ceremony;
        yield* Effect.tryPromise({
          try: () => aiExecutions.cancelSubscription(ceremony.id),
          catch: (error) => error,
        });
        return null;
      }),
    );
  }

  /**
   * Shows each update of a sign-in, and returns the last one that it got, or
   * null after the gate closed or another attempt replaced the sign-in.
   */
  private followCeremony({
    provider,
    ceremony,
    signal,
  }: {
    provider: AiRuntimeProvider;
    ceremony: AiRuntimeSubscriptionCeremony;
    signal: AbortSignal;
  }): Effect.Effect<AiRuntimeSubscriptionCeremony | null, unknown> {
    return Effect.tryPromise({
      try: async () => {
        let latestCeremony = ceremony;
        const updates = this.deps.bgModules.aiExecutions.streamSubscription(
          ceremony.id,
          { timeoutMs: 0, signal },
        );
        for await (const update of updates) {
          if (signal.aborted) break;
          latestCeremony = update;
          this.setState({
            ceremonies: { ...this.state.ceremonies, [provider]: update },
          });
        }
        return signal.aborted ? null : latestCeremony;
      },
      catch: (error) => error,
    }).pipe(
      // An aborted stream can end with an error, which is not a failure.
      Effect.catch((error) =>
        signal.aborted ? Effect.succeed(null) : Effect.fail(error),
      ),
    );
  }

  private connectSubscription(provider: AiRuntimeProvider): Promise<void> {
    const signal = this.signInUpdates.start();
    this.setState({ connectionState: "running", error: null });
    return Effect.runPromise(this.connectSubscriptionEffect(provider, signal));
  }

  // The failure report also finishes after the gate closes. The signal ends
  // only the update stream.
  private connectSubscriptionEffect(
    provider: AiRuntimeProvider,
    signal: AbortSignal,
  ): Effect.Effect<void> {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const ceremony = yield* this.startCeremony(provider, signal);
        if (!ceremony) return;
        this.activeCeremonyId = ceremony.id;
        this.setState({
          ceremonies: { ...this.state.ceremonies, [provider]: ceremony },
        });

        const latestCeremony = yield* this.followCeremony({
          provider,
          ceremony,
          signal,
        });
        if (signal.aborted || !latestCeremony) return;
        if (latestCeremony.status !== "completed") {
          return yield* Effect.fail(
            new Error(
              latestCeremony.error ??
                `${provider} subscription login ended before it completed`,
            ),
          );
        }

        yield* Effect.tryPromise({
          try: () => this.currentInputs.onConnected(),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        this.setState({ connectionState: "success" });
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            const message = this.reportConnectionError({
              provider,
              error,
              context: "provider-connection-gate:connect-subscription",
            });
            if (signal.aborted) return;
            this.setState({ connectionState: "error", error: message });
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (!signal.aborted) this.activeCeremonyId = null;
          }),
        ),
      ),
    );
  }
}
