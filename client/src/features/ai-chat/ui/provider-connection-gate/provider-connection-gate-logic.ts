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
import { reportChatError } from "../ai-chat-error-report";
import { consumeAsyncIterableEffect } from "../chat-stream-lifecycle";
import {
  PROVIDER_LABELS,
  formatProviderConnectionError,
  type ConnectionProvider,
} from "./provider-connection-errors";

type ConnectionMethod = "api_key" | "subscription";
interface ProviderConnectionGateLogicDependencies extends Pick<
  AIChatDependencies,
  "bgModules" | "services"
> {
  globalLogic: {
    state: Pick<AIChatDependencies["globalLogic"]["state"], "user">;
  };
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
  "services" | "bgModules" | "globalLogic"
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
      const cancellation = this.cancelPendingSubscriptions(attempted);
      if (this.signal.aborted) {
        // The close itself cancels the sign-in, but a closed Logic starts no task.
        await Effect.runPromise(Effect.ignore(cancellation));
        return;
      }
      await this.executeTask("cancelSubscription", () => cancellation);
    }
  }

  private cancelPendingSubscriptions(
    attempted: Set<string>,
  ): Effect.Effect<void, Error> {
    return Effect.gen({ self: this }, function* () {
      for (const id of this.pendingSubscriptionCancellations) {
        if (attempted.has(id)) continue;
        attempted.add(id);
        // A gate that opens again meanwhile does not cancel this one twice.
        this.pendingSubscriptionCancellations.delete(id);
        yield* Effect.tryPromise({
          try: () => this.deps.bgModules.aiExecutions.cancelSubscription(id),
          catch: (error) => error,
        }).pipe(
          Effect.match({
            onSuccess: () => {},
            onFailure: (error) => {
              this.pendingSubscriptionCancellations.add(id);
              reportChatError({ deps: this.deps }, error, {
                context: "provider-connection-gate:cancel-subscription",
                errorClass: "yellow",
              });
            },
          }),
        );
      }
      if (this.pendingSubscriptionCancellations.size > 0) {
        yield* Effect.fail(
          new Error("Could not cancel the previous subscription sign-in."),
        );
      }
    }).pipe(Effect.uninterruptible);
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
        yield* Effect.tryPromise({
          try: () => this.currentInputs.onConnected(openRouterKeyStatus),
          catch: (error) => error,
        });
        if (signal.aborted || attemptId !== this.connectionAttemptId) return;
        // Until here a failure asks the user to try again with this key.
        if (this.state.apiKeyDrafts[provider].trim() === apiKey) {
          this.setApiKeyDraft(provider, "");
        }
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
    const account = { expectedUserId: this.deps.globalLogic.state.user?.id };
    if (provider === "openrouter") {
      return Effect.tryPromise({
        try: () => settings.saveOpenRouterApiKey(apiKey, account),
        catch: (error) => error,
      }).pipe(Effect.map(({ aiChat }) => aiChat.config.openRouterApiKeyStatus));
    }
    return Effect.tryPromise({
      try: () =>
        aiExecutions.createApiKeyConnection({ provider, apiKey }, account),
      catch: (error) => error,
    }).pipe(Effect.as(undefined));
  }

  /** Reports an unexpected error, and gives the message for the user. */
  private reportConnectionError({
    provider,
    error,
    context,
    fallback = `Could not connect ${PROVIDER_LABELS[provider]} right now. Please try again.`,
  }: {
    provider: ConnectionProvider;
    error: unknown;
    context: string;
    fallback?: string;
  }): string {
    const { message, shouldCapture } = formatProviderConnectionError(
      provider,
      error,
      fallback,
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

  openSubscriptionSignIn = (provider: AiRuntimeProvider): Promise<void> =>
    Effect.runPromise(this.openSubscriptionSignInEffect(provider));

  // The copy and the new tab start before the first wait, within the click.
  private openSubscriptionSignInEffect(
    provider: AiRuntimeProvider,
  ): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const ceremony = this.state.ceremonies[provider];
      const verificationUrl = ceremony?.verificationUrl;
      if (!ceremony || !verificationUrl) return;

      const attemptId = this.connectionAttemptId;
      this.setState({ error: null });
      const copying =
        ceremony.provider !== "claude" && ceremony.userCode
          ? copyTextToClipboard(
              this.deps.services.clipboard,
              ceremony.userCode,
              { allowPermissionPrompt: true },
            )
          : Promise.resolve();
      const loginWindow = window.open("about:blank", "_blank");
      if (loginWindow) loginWindow.opener = null;
      const isCopied = yield* Effect.tryPromise(() => copying).pipe(
        Effect.isSuccess,
      );
      if (attemptId !== this.connectionAttemptId) {
        loginWindow?.close();
        return;
      }
      if (loginWindow && isCopied) {
        loginWindow.location.replace(verificationUrl);
        this.setState({ isSubscriptionSignInOpen: true });
        return;
      }
      loginWindow?.close();
      this.setState({
        error: loginWindow
          ? "The code could not be copied automatically. Copy the code above, then try again."
          : "Allow pop-ups for Memex, then press Continue again.",
      });
    });
  }

  setAuthorizationCode = (authorizationCode: string): void => {
    this.setState({ authorizationCode });
  };

  submitAuthorizationCode = (): Promise<void> =>
    Effect.runPromise(this.submitAuthorizationCodeEffect());

  // The submitted code and its failure report also finish after the gate closes.
  private submitAuthorizationCodeEffect(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const provider = this.state.selectedProvider;
      const ceremony = this.state.ceremonies[provider];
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
      yield* Effect.tryPromise({
        try: () =>
          this.deps.bgModules.aiExecutions.submitSubscriptionCode(
            ceremony.id,
            code,
          ),
        catch: (error) => error,
      }).pipe(
        Effect.match({
          onSuccess: () => {
            if (attemptId !== this.connectionAttemptId) return;
            this.setState({
              authorizationCode: "",
              codeSubmissionState: "submitted",
            });
          },
          onFailure: (error) => {
            const message = this.reportConnectionError({
              provider,
              error,
              context: "provider-connection-gate:submit-authorization-code",
              fallback:
                "Could not verify the authorization code right now. Check the code and try again.",
            });
            if (attemptId !== this.connectionAttemptId) return;
            this.setState({ codeSubmissionState: "idle", error: message });
          },
        }),
      );
    });
  }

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
    let latestCeremony = ceremony;
    return consumeAsyncIterableEffect({
      iterable: this.deps.bgModules.aiExecutions.streamSubscription(
        ceremony.id,
        { timeoutMs: 0, signal },
      ),
      signal,
      onItem: (update) => {
        latestCeremony = update;
        this.setState({
          ceremonies: { ...this.state.ceremonies, [provider]: update },
        });
      },
    }).pipe(
      Effect.map((outcome) =>
        outcome === "completed" ? latestCeremony : null,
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
