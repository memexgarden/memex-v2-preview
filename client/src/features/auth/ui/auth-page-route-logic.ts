import type { NavigateFunction } from "react-router-dom";
import { Cause, Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { AuthSuccessPayload } from "./logic-types";
import { isDemoUserId } from "@app/common/features/demo-mode/types";
import {
  SIGN_IN_LINK_INVALID_CODE,
  SIGN_IN_LINK_MODE,
  SIGN_IN_LINK_TOKEN_PARAM,
} from "@app/common/features/auth/utils/sign-in-link";
import type { SignInLinkServiceInterface } from "../services/types";
import { completeAccountSetup } from "../utils/complete-account-setup";
import { exchangeSignInLink } from "../utils/exchange-sign-in-link";
import type { LandingDemoConversionRecord } from "../utils/landing-demo-conversion";
import { InstanceAuthRequestError } from "../utils/instance-api";

export type AuthPageRouteLogicInputs = {
  auth: OptionsContextType["bgModules"]["auth"];
  globalLogic: Pick<
    OptionsContextType["globalLogic"],
    | "clearWebsiteAuthentication"
    | "completeWebsiteAuthentication"
    | "markAuthReady"
  >;
  navigate: NavigateFunction;
  search: string;
  postAuthTarget: string;
  onboardingPath: string;
  dashboardPostAuthTarget: string;
  previewTwitterHandle: string | null;
  isAuthRelay: boolean;
  isOAuthAuthorizeFlow: boolean;
  isObsidianBrowserAuthFlow: boolean;
  isLandingDemoSignupConversion: boolean;
};

type AuthPageRouteLogicState = {
  completeAuthState: TaskState;
  completeAuthError: string | null;
  isNavigatingAfterAuth: boolean;
  signInLinkState: TaskState;
  signInLinkError: string | null;
  /** The page opened with a one-time sign-in link that is not exchanged yet. */
  isSigningInWithLink: boolean;
};

/** The sign-in steps that belong to other features of the web app. */
export type AuthPageRouteHandoffs = {
  /** The link that returns the session to the Obsidian app. */
  buildObsidianCallbackUrl(params: {
    accessToken: string;
    refreshToken: string;
    search: string;
  }): string;
  landingDemoConversion: LandingDemoConversionRecord;
  /** Runs before the navigation to `target`. */
  prepareNavigation(target: string): void;
};

type AuthPageRouteLogicDeps = {
  bgModules: Pick<OptionsContextType["bgModules"], "errorHandling">;
  services: { signInLink: SignInLinkServiceInterface };
  handoffs: AuthPageRouteHandoffs;
  initialInputs: AuthPageRouteLogicInputs;
};

const SIGN_IN_LINK_FAILED_MESSAGE =
  "This sign-in link could not be used. Sign in again below.";

function readSignInLinkToken(): string | null {
  if (typeof window === "undefined") return null;
  const { search, hash } = window.location;
  if (new URLSearchParams(search).get("mode") !== SIGN_IN_LINK_MODE) {
    return null;
  }
  return (
    new URLSearchParams(hash.slice(1)).get(SIGN_IN_LINK_TOKEN_PARAM) || null
  );
}

function isAbsoluteNavigationTarget(path: string): boolean {
  return /^https?:\/\//.test(path);
}

export function isCompletingAuth(state: AuthPageRouteLogicState): boolean {
  return (
    state.completeAuthState === "running" ||
    state.isNavigatingAfterAuth ||
    state.isSigningInWithLink
  );
}

/**
 * Completes sign-in on the auth route: claims a previewed twitter account,
 * resolves the user and the post-auth target, then navigates. Also clears a
 * persisted demo session while the page is idle.
 */
export class AuthPageRouteLogic extends Logic<
  AuthPageRouteLogicDeps,
  AuthPageRouteLogicState
> {
  private isReady = false;
  private demoSessionRunId = 0;

  constructor(deps: AuthPageRouteLogicDeps) {
    super({
      deps,
      initialState: {
        completeAuthState: "pristine",
        completeAuthError: null,
        isNavigatingAfterAuth: false,
        signInLinkState: "pristine",
        signInLinkError: null,
        isSigningInWithLink: readSignInLinkToken() !== null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.isReady = true;
    const signInLinkToken = readSignInLinkToken();
    if (signInLinkToken) {
      // The token is a credential: it leaves the address bar and the
      // browser history before it is used.
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
      void this.signInWithLink(signInLinkToken);
      return;
    }
    this.clearPersistedDemoAuthSession();
  }

  /** Exchanges a one-time sign-in link for a session, then completes sign-in like any other. */
  private signInWithLink(token: string): Promise<void> {
    const { signal } = this;
    const { auth } = this.currentInputs;
    const { signInLink } = this.deps.services;
    return this.executeTask("signInLink", () =>
      Effect.gen({ self: this }, function* () {
        const { isNewUser } = yield* exchangeSignInLink({
          auth,
          signInLink,
          token,
        });
        if (signal.aborted) return;
        yield* Effect.tryPromise({
          try: () => this.handleAuthSuccess({ isNewUser }),
          catch: (error) => error,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.reportSignInLinkFailure(error, signal)),
        ),
        Effect.ensuring(
          Effect.sync(() => this.setState({ isSigningInWithLink: false })),
        ),
        Effect.uninterruptible,
      ),
    );
  }

  private reportSignInLinkFailure(error: unknown, signal: AbortSignal): void {
    const isInvalidLink =
      error instanceof InstanceAuthRequestError &&
      error.code === SIGN_IN_LINK_INVALID_CODE;
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Sign in with a one-time sign-in link",
        errorClass: isInvalidLink ? "yellow" : "red",
      },
    });
    // The auth page shows error_description from its URL.
    if (signal.aborted) return;
    const message = isInvalidLink ? error.message : SIGN_IN_LINK_FAILED_MESSAGE;
    this.currentInputs.navigate(
      `/auth?error_description=${encodeURIComponent(message)}`,
      { replace: true },
    );
  }

  protected onInputsChange(previous: AuthPageRouteLogicInputs): void {
    if (!this.isReady) {
      return;
    }
    const inputs = this.currentInputs;
    if (
      previous.auth !== inputs.auth ||
      previous.globalLogic !== inputs.globalLogic
    ) {
      this.clearPersistedDemoAuthSession();
    }
  }

  handleAuthSuccess = async (params?: AuthSuccessPayload): Promise<void> => {
    const { signal } = this;
    // The writes of a sign-in keep the inputs of the page that accepted it.
    const inputs = this.currentInputs;
    // Completing auth stops a running demo-session check.
    this.demoSessionRunId += 1;
    // The form can finish a sign-in after this page closed. A closed Logic
    // starts no Effect task, so the task gets the running Promise.
    await this.executeTask("completeAuth", () =>
      Effect.runPromise(
        this.completeAuthentication({ inputs, params, signal }),
      ),
    );
    if (!signal.aborted && !isCompletingAuth(this.state)) {
      this.clearPersistedDemoAuthSession();
    }
  };

  private markAuthNavigation(): void {
    this.setState({ isNavigatingAfterAuth: true });
  }

  /**
   * Rule W: the account writes of a sign-in and their failure report finish
   * also when the page closes. Only an open page changes the session state of
   * the website and navigates.
   */
  private completeAuthentication({
    inputs,
    params,
    signal,
  }: {
    inputs: AuthPageRouteLogicInputs;
    params?: AuthSuccessPayload;
    signal: AbortSignal;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (inputs.isObsidianBrowserAuthFlow) {
        const session = yield* Effect.tryPromise({
          try: () => inputs.auth.refreshIdToken(),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        this.openObsidian(session, inputs.search);
        return;
      }
      const { user, target } = yield* completeAccountSetup({
        inputs,
        params,
        landingDemoConversion: this.deps.handoffs.landingDemoConversion,
      });
      if (signal.aborted) return;
      this.openSignedInPage({ inputs, user, target });
    }).pipe(
      // The cause also has what a step throws, such as a refused navigation.
      Effect.tapCause((cause) =>
        Effect.sync(() => this.reportCompletionFailure(Cause.squash(cause))),
      ),
      Effect.uninterruptible,
    );
  }

  private reportCompletionFailure(error: unknown): void {
    this.setState({ isNavigatingAfterAuth: false });
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "Complete sign-in", errorClass: "red" },
    });
  }

  private openObsidian(
    session: { accessToken: string; refreshToken: string },
    search: string,
  ): void {
    this.markAuthNavigation();
    window.location.assign(
      this.deps.handoffs.buildObsidianCallbackUrl({
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        search,
      }),
    );
  }

  private openSignedInPage({
    inputs,
    user,
    target,
  }: {
    inputs: AuthPageRouteLogicInputs;
    user: UserDoc;
    target: string;
  }): void {
    const { globalLogic, navigate, isAuthRelay, isOAuthAuthorizeFlow } = inputs;
    globalLogic.completeWebsiteAuthentication(user, user.entitlements ?? null);
    if (isAuthRelay || isOAuthAuthorizeFlow) {
      globalLogic.markAuthReady();
      return;
    }
    if (typeof window !== "undefined" && isAbsoluteNavigationTarget(target)) {
      this.markAuthNavigation();
      window.location.assign(target);
      return;
    }
    this.deps.handoffs.prepareNavigation(target);
    this.markAuthNavigation();
    navigate(target, { replace: true });
  }

  /** Signs out a persisted demo user, unless sign-in is being completed. */
  private clearPersistedDemoAuthSession(): void {
    this.demoSessionRunId += 1;
    const runId = this.demoSessionRunId;
    const { signal } = this;
    const { auth, globalLogic } = this.currentInputs;
    if (
      isCompletingAuth(this.state) ||
      typeof auth.getCurrentAuthUser !== "function" ||
      typeof auth.signOut !== "function"
    ) {
      return;
    }
    let isSigningOut = false;
    void Effect.runPromiseExit(
      Effect.gen({ self: this }, function* () {
        const currentAuthUser = yield* Effect.tryPromise({
          try: () => auth.getCurrentAuthUser(),
          catch: (error) => error,
        });
        if (signal.aborted || runId !== this.demoSessionRunId) return;
        if (!isDemoUserId(currentAuthUser?.uid)) return;
        isSigningOut = true;
        yield* Effect.tryPromise({
          try: () => auth.signOut(),
          catch: (error) => error,
        });
        if (signal.aborted || runId !== this.demoSessionRunId) return;
        globalLogic.clearWebsiteAuthentication();
      }).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            // A sign-out is a write, so its failure is reported also when the page closes.
            if (signal.aborted && !isSigningOut) return;
            this.reportDemoSessionFailure(Cause.squash(cause));
          }),
        ),
      ),
    );
  }

  private reportDemoSessionFailure(error: unknown): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "Clear demo sign-in", errorClass: "yellow" },
    });
  }
}
