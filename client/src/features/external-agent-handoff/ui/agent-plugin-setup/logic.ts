import { Effect, Schedule } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { Logic } from "@app/common/features/core/logic/logic";
import { configureGrokPlugin } from "./configure-grok-plugin";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  getAgentPluginInstallPrompt,
  getAgentPluginProvider,
} from "./agent-plugin-prompts";
import type { AiRuntimeSubscriptionCeremony } from "@/features/ai-runtime/services/types";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import { buildExternalAgentLaunchUrl } from "../../types";
import type {
  AgentPluginId,
  AgentPluginLaunchContext,
  ExternalAgentLaunchTarget,
} from "../../types";
import type {
  ConnectProviderSubscription,
  ProviderSubscriptionConnectionOperation,
} from "@/features/ai-runtime/logic/types";

const PLUGIN_CONNECTION_POLL_INTERVAL_MS = 1_500;
// The same limit as the status reads of a page save.
const SETTINGS_READ_MAX_RETRIES = 5;

type AgentPluginSetupStep =
  | "select-provider"
  | "oauth-code"
  | "oauth-waiting"
  | "choose-destination"
  | "plugin-waiting"
  | "complete";
type AgentPluginConnectionState = "idle" | "connecting" | "started" | "error";

interface AgentPluginSetupLogicDependencies {
  context: ExtUIContextType;
  source: "onboarding" | "dashboard-ask";
  initialAgentPlugin?: AgentPluginId;
  initialAgentConnectionEstablished?: boolean;
  useExternalAppSetupForGrok?: boolean;
  /** Finishes after the AI subscription sign-in, without the plugin steps. */
  subscriptionOnly?: boolean;
  onConnected?: (
    agentPlugin: AgentPluginId,
    launchContext?: AgentPluginLaunchContext,
  ) => void;
}

export interface AgentPluginSetupLogicState {
  codeState: TaskState;
  codeError: string | null;
  launchState: TaskState;
  launchError: string | null;
  loginState: TaskState;
  loginError: string | null;
  selectedAgentPlugin: AgentPluginId | null;
  step: AgentPluginSetupStep;
  connectionState: AgentPluginConnectionState;
  connectionError: string | null;
  subscriptionCeremony: AiRuntimeSubscriptionCeremony | null;
  claudeAuthorizationCode: string;
  claudeCodeSubmissionState: "idle" | "submitting" | "submitted";
  isSupportedContentOpen: boolean;
}

type CurrentUser = NonNullable<ExtUIContextType["globalState"]["user"]>;

export type AgentPluginSetupLogicIdentityDependencies = {
  connectProviderSubscription: ConnectProviderSubscription;
};
export type AgentPluginSetupLogicProps = AgentPluginSetupLogicDependencies;

export class AgentPluginSetupLogic extends Logic<
  AgentPluginSetupLogicIdentityDependencies & {
    initialInputs: AgentPluginSetupLogicProps;
  },
  AgentPluginSetupLogicState
> {
  private readonly auth = new LatestRequest(() => this.signal);
  private readonly install = new LatestRequest(() => this.signal);
  private authSignal = this.signal;
  private activeSubscriptionOperation: ProviderSubscriptionConnectionOperation | null =
    null;

  constructor(
    deps: AgentPluginSetupLogicIdentityDependencies & {
      initialInputs: AgentPluginSetupLogicProps;
    },
  ) {
    const props = deps.initialInputs;
    const selectedAgentPlugin = props.initialAgentPlugin ?? null;
    const connectionEstablished =
      selectedAgentPlugin != null &&
      props.initialAgentConnectionEstablished === true;
    super({
      deps,
      initialState: {
        codeState: "pristine",
        codeError: null,
        loginState: "pristine",
        loginError: null,
        launchState: "pristine",
        launchError: null,
        selectedAgentPlugin,
        step: connectionEstablished
          ? "choose-destination"
          : selectedAgentPlugin
            ? "oauth-code"
            : "select-provider",
        connectionState: connectionEstablished
          ? "started"
          : selectedAgentPlugin
            ? "connecting"
            : "idle",
        connectionError: null,
        subscriptionCeremony: null,
        claudeAuthorizationCode: "",
        claudeCodeSubmissionState: "idle",
        isSupportedContentOpen: false,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    let owner = this.currentUser?.id;
    this.registerCleanup(
      this.currentInputs.context.globalLogic.subscribe(() => {
        if (owner === this.currentUser?.id) return;
        owner = this.currentUser?.id;
        this.resetSelection();
      }),
    );
    if (
      this.currentInputs.initialAgentPlugin &&
      !this.currentInputs.initialAgentConnectionEstablished
    ) {
      this.beginOAuth(this.currentInputs.initialAgentPlugin);
    }
  }

  protected async onCleanup(): Promise<void> {
    this.cancelActiveOAuth();
    this.install.cancel();
  }

  private get currentUser(): CurrentUser | null {
    return this.currentInputs.context.globalState.user ?? null;
  }

  selectAgentPlugin = (selectedAgentPlugin: AgentPluginId): void => {
    this.beginOAuth(selectedAgentPlugin);
  };

  retryLogin = (): void => {
    const selectedAgentPlugin = this.state.selectedAgentPlugin;
    if (!selectedAgentPlugin) return;
    this.beginOAuth(selectedAgentPlugin);
  };

  private report(error: unknown, context: string): void {
    this.currentInputs.context.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }

  continueSubscriptionLogin = async (): Promise<void> => {
    const ceremony = this.state.subscriptionCeremony;
    if (
      !ceremony?.verificationUrl ||
      (!ceremony.userCode && ceremony.provider !== "claude") ||
      this.state.loginState === "running"
    )
      return;

    const signal = this.authSignal;
    // `window.open` uses the click's activation, so the copy must start first.
    const copied =
      ceremony.provider !== "claude" && ceremony.userCode
        ? copyTextToClipboard(
            this.currentInputs.context.services.clipboard,
            ceremony.userCode,
          )
        : Promise.resolve();
    // The task reports a failed copy, but it can stop before it waits for one.
    copied.catch(() => undefined);
    const loginWindow = window.open("about:blank", "_blank");
    if (loginWindow) loginWindow.opener = null;
    const url = ceremony.verificationUrl;
    await this.executeTask("login", () =>
      Effect.gen({ self: this }, function* () {
        yield* Effect.tryPromise({
          try: () => copied,
          catch: (error) => error,
        });
        if (signal.aborted || !loginWindow) return;
        loginWindow.location.replace(url);
        this.setState({
          step: "oauth-waiting",
          connectionState: "connecting",
          connectionError: null,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.report(error, "agent-plugin-setup-login")),
        ),
      ),
    );
    if (signal.aborted || this.state.loginState === "error" || !loginWindow) {
      loginWindow?.close();
      if (!signal.aborted)
        this.setState({
          connectionState: "error",
          connectionError: !loginWindow
            ? "Allow pop-ups for Memex, then press Continue again."
            : "The code could not be copied automatically. Copy the code above, then try again.",
        });
    }
  };

  setClaudeAuthorizationCode = (claudeAuthorizationCode: string): void => {
    this.setState({ claudeAuthorizationCode });
  };

  submitClaudeAuthorizationCode = async (): Promise<void> => {
    const ceremony = this.state.subscriptionCeremony;
    const code = this.state.claudeAuthorizationCode.trim();
    if (
      ceremony?.provider !== "claude" ||
      ceremony.status !== "waiting_for_user" ||
      !code ||
      this.state.claudeCodeSubmissionState !== "idle"
    ) {
      return;
    }

    const signal = this.authSignal;
    const operation = this.activeSubscriptionOperation;
    const { aiExecutions } = this.currentInputs.context.bgModules;
    this.setState({
      claudeCodeSubmissionState: "submitting",
      connectionError: null,
    });
    await this.executeTask("code", () =>
      Effect.tryPromise({
        try: () => aiExecutions.submitSubscriptionCode(ceremony.id, code),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.report(error, "agent-plugin-setup-submit-code");
            if (signal.aborted) operation?.cancel();
            else
              this.setState({
                claudeCodeSubmissionState: "idle",
                connectionError:
                  error instanceof Error ? error.message : String(error),
              });
          }),
        ),
        Effect.uninterruptible,
      ),
    );
    if (!signal.aborted && this.state.codeState === "success") {
      this.setState({
        claudeAuthorizationCode: "",
        claudeCodeSubmissionState: "submitted",
      });
    }
  };

  resetSelection = (): void => {
    this.cancelActiveOAuth();
    this.install.cancel();
    this.setState({
      selectedAgentPlugin: null,
      step: "select-provider",
      connectionState: "idle",
      connectionError: null,
      subscriptionCeremony: null,
      claudeAuthorizationCode: "",
      claudeCodeSubmissionState: "idle",
    });
  };

  returnToDestinationSelection = (): void => {
    this.auth.cancel();
    this.install.cancel();
    this.setState({
      launchState: "pristine",
      step: "choose-destination",
      connectionState: "idle",
      connectionError: null,
    });
  };

  connectWebApp = (): void => {
    this.startExternalPluginInstall("web");
  };

  connectDesktopApp = (): void => {
    this.startExternalPluginInstall("desktop");
  };

  skipPluginSetup = (): void => {
    const selectedAgentPlugin = this.state.selectedAgentPlugin;
    if (!selectedAgentPlugin) return;

    this.auth.cancel();
    this.install.cancel();
    this.finishSetup(selectedAgentPlugin);
  };

  openSupportedContent = (): void => {
    this.setState({ isSupportedContentOpen: true });
  };

  closeSupportedContent = (): void => {
    this.setState({ isSupportedContentOpen: false });
  };

  private beginOAuth(selectedAgentPlugin: AgentPluginId): void {
    this.cancelActiveOAuth();
    this.install.cancel();

    const signal = this.auth.start();
    this.authSignal = signal;
    this.setState({
      selectedAgentPlugin,
      step: "oauth-code",
      connectionState: "connecting",
      connectionError: null,
      subscriptionCeremony: null,
      claudeAuthorizationCode: "",
      claudeCodeSubmissionState: "idle",
    });
    void this.connectAgentPluginInBackground(selectedAgentPlugin, signal);
  }

  private cancelActiveOAuth(): void {
    this.auth.cancel();
    if (this.state.claudeCodeSubmissionState === "idle")
      this.activeSubscriptionOperation?.cancel();
    this.activeSubscriptionOperation = null;
    this.setState({
      codeState: "pristine",
      loginState: "pristine",
      launchState: "pristine",
    });
  }

  private startExternalPluginInstall(
    destination: ExternalAgentLaunchTarget["destination"],
  ): void {
    const selectedAgentPlugin = this.state.selectedAgentPlugin;
    const prompt = getAgentPluginInstallPrompt(selectedAgentPlugin);
    if (
      !selectedAgentPlugin ||
      !prompt ||
      this.state.step !== "choose-destination"
    )
      return;
    const target = {
      provider: getAgentPluginProvider(selectedAgentPlugin),
      destination,
    };
    const installUrl = buildExternalAgentLaunchUrl({ target, prompt });

    const appWindow =
      destination === "web" ? window.open("about:blank", "_blank") : null;
    if (destination === "web" && !appWindow) {
      this.setState({
        connectionState: "error",
        connectionError:
          "Allow pop-ups for Memex, then try opening the web app again.",
      });
      return;
    }
    if (appWindow) appWindow.opener = null;

    const signal = this.install.start();
    const settings = this.currentInputs.context.globalLogic.plugins.settings;
    this.setState({
      step: "plugin-waiting",
      connectionState: "connecting",
      connectionError: null,
    });

    void this.executeTask("launch", () =>
      Effect.tryPromise({
        try: () =>
          settings.updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
            externalAgentLaunchPreference: target,
          }),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.report(error, "agent-plugin-setup-failed")),
        ),
        Effect.uninterruptible,
      ),
    ).then(() => {
      if (signal.aborted || this.state.launchState !== "success") {
        appWindow?.close();
        if (!signal.aborted) this.installFailed(this.state.launchError);
        return;
      }
      void this.watchInstall({
        selectedAgentPlugin,
        signal,
        installUrl,
        target,
        appWindow,
      });
    });
  }

  private installFailed(connectionError: string | null): void {
    this.setState({
      step: "choose-destination",
      connectionState: "error",
      connectionError,
    });
  }

  private async watchInstall({
    selectedAgentPlugin,
    signal,
    installUrl,
    target,
    appWindow,
  }: {
    selectedAgentPlugin: AgentPluginId;
    signal: AbortSignal;
    installUrl: string;
    target: ExternalAgentLaunchTarget;
    appWindow: Window | null;
  }): Promise<void> {
    const outcome = await runTask({
      name: "watchAgentInstall",
      deps: this.deps,
      signal,
      task: () =>
        Effect.gen({ self: this }, function* () {
          if (appWindow) appWindow.location.replace(installUrl);
          else window.location.assign(installUrl);
          while (!signal.aborted) {
            const settings = yield* Effect.tryPromise({
              try: () =>
                this.currentInputs.context.bgModules.settings.refreshSettings(
                  { afterPending: true },
                  { signal },
                ),
              catch: (error) => error,
            }).pipe(
              Effect.retry({
                times: SETTINGS_READ_MAX_RETRIES,
                schedule: Schedule.exponential("1 second"),
              }),
            );
            if (signal.aborted) return;
            if (settings.mcpConnected?.[target.provider]) {
              this.finishSetup(selectedAgentPlugin, {
                target,
                window: appWindow,
              });
              return;
            }
            yield* Effect.sleep(PLUGIN_CONNECTION_POLL_INTERVAL_MS);
          }
        }),
    });
    if (signal.aborted) return;
    this.install.cancel();
    if (outcome.kind === "error" || outcome.kind === "defect") {
      appWindow?.close();
      this.report(outcome.error, "agent-plugin-setup-failed");
      this.installFailed(outcome.message);
    }
  }

  private async connectAgentPluginInBackground(
    selectedAgentPlugin: AgentPluginId,
    signal: AbortSignal,
  ): Promise<void> {
    const provider = getAgentPluginProvider(selectedAgentPlugin);
    const installPrompt = getAgentPluginInstallPrompt(selectedAgentPlugin);
    const user = this.currentUser;
    if (!provider || !installPrompt || !user) {
      if (signal.aborted) return;
      this.setState({
        connectionState: "error",
        connectionError: "This agent connection is not available yet.",
      });
      return;
    }

    const outcome = await runTask({
      name: "connectAgentPlugin",
      signal,
      deps: this.deps,
      task: () =>
        Effect.gen({ self: this }, function* () {
          const operation = this.deps.connectProviderSubscription({
            aiExecutions: this.currentInputs.context.bgModules.aiExecutions,
            provider,
            onCeremonyUpdate: (ceremony) => {
              if (signal.aborted) return;
              this.setState({ subscriptionCeremony: ceremony });
            },
          });
          this.activeSubscriptionOperation = operation;
          const connection = yield* Effect.tryPromise({
            try: () => operation.result,
            catch: (error) => error,
          });
          if (!connection || signal.aborted) return;
          this.activeSubscriptionOperation = null;

          if (this.currentInputs.subscriptionOnly) {
            this.finishSetup(selectedAgentPlugin);
            return;
          }

          if (
            selectedAgentPlugin === "grok" &&
            !this.currentInputs.useExternalAppSetupForGrok
          ) {
            this.setState({
              step: "plugin-waiting",
              connectionState: "connecting",
              connectionError: null,
            });
            yield* configureGrokPlugin({
              aiExecutions: this.currentInputs.context.bgModules.aiExecutions,
              userId: user.id,
              source: this.currentInputs.source,
              signal,
            });
            if (signal.aborted) return;
            this.finishSetup(selectedAgentPlugin);
            return;
          }

          this.setState({
            step: "choose-destination",
            connectionState: "started",
            connectionError: null,
          });
        }),
    });
    if (signal.aborted) return;
    if (outcome.kind === "error" || outcome.kind === "defect") {
      this.report(outcome.error, "agent-plugin-setup-connect-subscription");
      this.activeSubscriptionOperation = null;
      this.setState({
        step:
          this.state.step === "oauth-waiting" ? "oauth-waiting" : "oauth-code",
        connectionState: "error",
        connectionError: outcome.message,
      });
    }
  }

  private finishSetup(
    selectedAgentPlugin: AgentPluginId,
    launchContext?: AgentPluginLaunchContext,
  ): void {
    this.setState({
      step: "complete",
      connectionState: "started",
      connectionError: null,
    });
    this.currentInputs.onConnected?.(selectedAgentPlugin, launchContext);
  }
}
