import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog/confirmation-dialog-plugin";
import type {
  AdminUpdateCredentials,
  AdminUpdateServiceInterface,
  InstanceSetupFeatures,
} from "../../services/types";
import { getMemexWebRuntimeConfig } from "@/features/core/utils/api-url";
import {
  SIGN_UP_PROVIDERS,
  SIGN_UP_PROVIDER_IDS,
  type SignUpProvider,
} from "../sign-up-providers";
import type { SetupConnection } from "../provider-credentials-dialog";
import { attempt } from "../../utils/attempt";
import { verifyProviderCredentialsEffect } from "../verify-provider-credentials";

const SETUP_STEPS = [
  "ai-search",
  "content-types",
  "sign-up-providers",
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

const RESTART_POLL_MS = 1_500;
const RESTART_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * `checking` while it asks the instance, `setup` for the admin's instance
 * steps, `restarting` while the services apply them, `personal` for the
 * normal get-started flow.
 */
type SetupPhase = "checking" | "setup" | "restarting" | "personal";

type State = {
  phase: SetupPhase;
  step: SetupStep;
  publicOrigin: string;
  values: Record<string, string>;
  connection: SetupConnection | null;
  connectionClientId: string;
  connectionKey: string;
  copiedCallback: boolean;
  verifyingCredentials: boolean;
  verifiedCredentials: boolean;
  isMobile: boolean;
  submitting: boolean;
  saveFeaturesState: TaskState;
  saveFeaturesError: string | null;
  error: string | null;
};

type Inputs = { userId: string | null; hasAuthSession: boolean | null };

type Dependencies = {
  bgModules: Pick<ExtUIContextType["bgModules"], "auth" | "errorHandling">;
  adminUpdate: AdminUpdateServiceInterface;
  initialInputs: Inputs;
};

/** The instance whose setup API is used; null on hosted Memex, which has no instance setup. */
function getInstanceSetupOrigin(): string | null {
  const runtime = getMemexWebRuntimeConfig();
  return runtime && runtime.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN
    ? runtime.publicOrigin
    : null;
}

/**
 * The first steps of /get-started for the admin of a self-hosted instance
 * whose features are not set up yet. Everyone else goes straight to the
 * personal steps.
 */
export class InstanceSetupLogic extends Logic<
  Dependencies,
  State,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  private readonly service: AdminUpdateServiceInterface | null;
  private readonly setupOrigin: string;
  private readonly checkRequest = new LatestRequest(() => this.signal);
  private verification: AbortController | null = null;
  private checkedUserId: string | null = null;
  private isSaving = false;
  /** The instance accepted the setup, and this page did not see it come back yet. */
  private isRestarting = false;

  constructor(deps: Dependencies) {
    const setupOrigin = getInstanceSetupOrigin();
    const service = setupOrigin ? deps.adminUpdate : null;
    super({
      deps,
      plugins: { confirmation: () => new ConfirmationDialogPlugin({}) },
      initialState: {
        // Hosted Memex renders the personal steps at once.
        phase: service ? "checking" : "personal",
        step: "ai-search",
        publicOrigin: "",
        values: {},
        connection: null,
        connectionClientId: "",
        connectionKey: "",
        copiedCallback: false,
        verifyingCredentials: false,
        verifiedCredentials: false,
        isMobile: window.matchMedia("(width < 768px)").matches,
        submitting: false,
        saveFeaturesState: "pristine",
        saveFeaturesError: null,
        error: null,
      },
    });
    this.service = service;
    this.setupOrigin = setupOrigin ?? "";
  }

  protected async onInitialize() {
    const mobile = window.matchMedia("(width < 768px)");
    const syncViewport = () => this.setState({ isMobile: mobile.matches });
    mobile.addEventListener("change", syncViewport);
    this.registerCleanup(() => {
      mobile.removeEventListener("change", syncViewport);
      this.verification?.abort();
      this.checkedUserId = null;
    });
    // The page can show again after it stopped in the middle of one of these.
    this.setState({ verifyingCredentials: false, submitting: this.isSaving });
    if (this.isRestarting) void this.waitForInstance();
    else await this.check();
  }

  protected onInputsChange(previous: Inputs) {
    if (
      previous.userId !== this.currentInputs.userId ||
      previous.hasAuthSession !== this.currentInputs.hasAuthSession
    )
      void this.check();
  }

  private showError(error: unknown, action: string) {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: `self-hosted-setup-${action}`,
        errorClass: "yellow",
      },
    });
    this.setState({
      error: error instanceof Error ? error.message : String(error),
    });
  }

  private credentials(): Effect.Effect<AdminUpdateCredentials, unknown> {
    return attempt(() => this.deps.bgModules.auth.refreshIdToken()).pipe(
      Effect.map(({ accessToken }) => ({
        publicOrigin: this.setupOrigin,
        accessToken,
      })),
    );
  }

  /** Shows the instance steps only while setup is pending and this user is its admin. */
  private check(): Promise<void> {
    const service = this.service;
    const { userId, hasAuthSession } = this.currentInputs;
    if (!service || this.state.phase !== "checking") return Promise.resolve();
    if (hasAuthSession === false || !userId) {
      this.checkRequest.cancel();
      this.checkedUserId = null;
      // Signed out: the personal flow sends the person to sign in first.
      // Otherwise the session is still loading its user.
      if (hasAuthSession === false) this.setState({ phase: "personal" });
      return Promise.resolve();
    }
    if (this.checkedUserId === userId) return Promise.resolve();
    this.checkedUserId = userId;
    return runTask({
      task: () => this.checkEffect(service),
      signal: this.checkRequest.start(),
      deps: this.deps,
      name: "check",
    }).then(() => undefined);
  }

  private checkEffect(
    service: AdminUpdateServiceInterface,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const setup = yield* attempt((signal) =>
        service.setupState({ publicOrigin: this.setupOrigin, signal }),
      );
      if (!setup.instanceSetupPending) {
        this.setState({ phase: "personal" });
        return;
      }
      const credentials = yield* this.credentials();
      const status = yield* attempt((signal) =>
        service.status({ ...credentials, signal }),
      );
      this.setState(
        status
          ? { phase: "setup", publicOrigin: setup.publicOrigin, values: {} }
          : { phase: "personal" },
      );
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          this.checkedUserId = null;
          this.showError(error, "load");
        }),
      ),
    );
  }

  /** Loads the setup state again after a failed check. */
  retry = () => {
    this.setState({ error: null });
    void this.check();
  };

  setValue = (name: string, value: string) => {
    this.setState({ values: { ...this.state.values, [name]: value } });
  };

  previous = () => {
    if (this.state.submitting) return;
    const step = SETUP_STEPS[SETUP_STEPS.indexOf(this.state.step) - 1];
    if (step) this.setState({ step, error: null });
  };

  openConnection = (connection: SetupConnection) => {
    if (this.state.submitting) return;
    this.verification?.abort();
    const provider =
      connection === "social" ? null : SIGN_UP_PROVIDERS[connection];
    const { values } = this.state;
    this.setState({
      connection,
      connectionClientId: provider ? (values[provider.clientId] ?? "") : "",
      connectionKey: values[provider?.secret ?? "socialProviderKey"] ?? "",
      copiedCallback: false,
      verifyingCredentials: false,
      verifiedCredentials:
        !!provider && !!values[provider.clientId] && !!values[provider.secret],
      error: null,
    });
  };

  requestCloseConnection = async () => {
    const { connection, connectionClientId, connectionKey, values } =
      this.state;
    if (connection && connection !== "social") {
      const provider = SIGN_UP_PROVIDERS[connection];
      const hasDraft =
        connectionClientId !== (values[provider.clientId] ?? "") ||
        connectionKey !== (values[provider.secret] ?? "");
      if (hasDraft) {
        const discard = await this.plugins.confirmation.request({
          title: "Discard unverified credentials?",
          description: "Closing this dialog discards your changes.",
          confirmLabel: "Discard and close",
        });
        if (
          !discard ||
          this.signal.aborted ||
          this.state.connection !== connection
        )
          return;
      }
    }
    this.closeConnection();
  };

  private closeConnection = () => {
    this.verification?.abort();
    this.setState({
      connection: null,
      connectionClientId: "",
      connectionKey: "",
      error: null,
    });
  };

  verifyCredentials = () => {
    const { connection, verifyingCredentials, verifiedCredentials } =
      this.state;
    if (
      !connection ||
      connection === "social" ||
      verifyingCredentials ||
      verifiedCredentials
    )
      return;
    void this.verifyDraftCredentials(connection);
  };

  /** Opens the provider's sign-in with the draft credentials; the instance reports whether it completed. */
  private verifyDraftCredentials(provider: SignUpProvider): Promise<void> {
    const service = this.service;
    const clientId = this.state.connectionClientId.trim();
    const clientSecret = this.state.connectionKey.trim();
    if (!service || !clientId || !clientSecret) return Promise.resolve();
    const verification = new AbortController();
    const { signal } = verification;
    this.verification = verification;
    this.setState({
      verifyingCredentials: true,
      verifiedCredentials: false,
      error: null,
    });
    return runTask({
      task: () =>
        verifyProviderCredentialsEffect({
          service,
          getCredentials: () => this.credentials(),
          input: { provider, clientId, clientSecret },
          signal,
        }).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              const fields = SIGN_UP_PROVIDERS[provider];
              this.setState({
                values: {
                  ...this.state.values,
                  [fields.clientId]: clientId,
                  [fields.secret]: clientSecret,
                },
                connectionClientId: clientId,
                connectionKey: clientSecret,
                verifiedCredentials: true,
              });
            }),
          ),
          Effect.tapError((error) =>
            Effect.sync(() => this.showError(error, "verify-credentials")),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              if (this.verification !== verification) return;
              this.verification = null;
              this.setState({ verifyingCredentials: false });
            }),
          ),
        ),
      signal,
      deps: this.deps,
      name: "verifyCredentials",
    }).then(() => undefined);
  }

  setConnectionClientId = (connectionClientId: string) =>
    this.setState({ connectionClientId, verifiedCredentials: false });
  setConnectionKey = (connectionKey: string) =>
    this.setState({ connectionKey, verifiedCredentials: false });

  saveConnection = (event: { preventDefault(): void }) => {
    event.preventDefault();
    if (this.state.connection !== "social") {
      this.verifyCredentials();
      return;
    }
    this.updateConnection("", this.state.connectionKey.trim());
  };

  removeConnection = () => this.updateConnection("", "");

  private updateConnection(clientId: string, key: string) {
    const { connection, values } = this.state;
    if (!connection) return;
    const provider =
      connection === "social" ? null : SIGN_UP_PROVIDERS[connection];
    this.setState({
      values: {
        ...values,
        ...(provider ? { [provider.clientId]: clientId } : {}),
        [provider?.secret ?? "socialProviderKey"]: key,
      },
    });
    this.closeConnection();
  }

  copyCallback = async (callbackUrl: string) => {
    const connection = this.state.connection;
    try {
      await navigator.clipboard.writeText(callbackUrl);
      if (!this.signal.aborted && connection === this.state.connection) {
        this.setState({ copiedCallback: true });
      }
    } catch (error) {
      if (!this.signal.aborted && connection === this.state.connection) {
        this.showError(error, "copy-callback");
      }
    }
  };

  submit = (event: { preventDefault(): void }) => {
    event.preventDefault();
    if (this.state.phase !== "setup" || this.state.submitting) return;
    const step = SETUP_STEPS[SETUP_STEPS.indexOf(this.state.step) + 1];
    if (step) {
      this.setState({ step, error: null });
      return;
    }
    void this.saveFeatures();
  };

  private featureValues(): InstanceSetupFeatures {
    const { values } = this.state;
    const value = (name: string) => values[name]?.trim() || undefined;
    const socialProviderKey = value("socialProviderKey");
    return {
      openRouterApiKey: value("openRouterApiKey"),
      socialProviderMode: socialProviderKey ? "memex" : "disabled",
      ...(socialProviderKey ? { socialProviderKey } : {}),
      ...Object.fromEntries(
        SIGN_UP_PROVIDER_IDS.flatMap((id) => {
          const { clientId, secret } = SIGN_UP_PROVIDERS[id];
          const idValue = value(clientId);
          const secretValue = value(secret);
          return idValue && secretValue
            ? [
                [clientId, idValue],
                [secret, secretValue],
              ]
            : [];
        }),
      ),
    };
  }

  private saveFeatures(): Promise<void> {
    const service = this.service;
    if (!service) return Promise.resolve();
    const features = this.featureValues();
    this.isSaving = true;
    this.setState({ submitting: true, error: null });
    return this.executeTask("saveFeatures", () =>
      this.saveFeaturesEffect(service, features),
    );
  }

  /** Rule W: the admin submitted the setup, so the save finishes and reports a failure after the page closes. */
  private saveFeaturesEffect(
    service: AdminUpdateServiceInterface,
    features: InstanceSetupFeatures,
  ): Effect.Effect<void, unknown> {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const credentials = yield* this.credentials();
        yield* attempt(() =>
          service.saveSetupFeatures({ ...credentials, features }),
        );
        this.isRestarting = true;
        // A closed page starts the wait when it shows again.
        if (!this.signal.aborted) void this.waitForInstance();
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.showError(error, "save-features")),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.isSaving = false;
            this.setState({ submitting: false });
          }),
        ),
      ),
    );
  }

  private waitForInstance(): Promise<void> {
    const { service, signal } = this;
    if (!service) return Promise.resolve();
    this.setState({ phase: "restarting", submitting: false, error: null });
    return runTask({
      task: () => this.waitForInstanceEffect(service),
      signal,
      deps: this.deps,
      name: "waitForInstance",
    }).then(() => undefined);
  }

  /**
   * Polls the setup state until the restarted instance reports its setup
   * done. Requests fail while the services restart; only the last failure
   * is shown, once the wait times out.
   */
  private waitForInstanceEffect(
    service: AdminUpdateServiceInterface,
  ): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const deadline = Date.now() + RESTART_TIMEOUT_MS;
      let lastError: unknown = null;
      while (Date.now() < deadline) {
        const setup = yield* attempt((signal) =>
          service.setupState({ publicOrigin: this.setupOrigin, signal }),
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              lastError = error;
              return null;
            }),
          ),
        );
        if (setup && !setup.instanceSetupPending) {
          this.isRestarting = false;
          this.setState({ phase: "personal" });
          return;
        }
        yield* Effect.sleep(RESTART_POLL_MS);
      }
      this.showError(
        new Error(
          "Memex did not come back after applying the setup. Reload this page to check again.",
          { cause: lastError },
        ),
        "restart",
      );
    });
  }
}
