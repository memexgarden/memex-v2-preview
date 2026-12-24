import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { getPublishableKey } from "@/features/core/utils/api-url";
import { useLogic } from "@/features/core/logic/use-logic";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { Spinner } from "@/features/core/ui/coss/spinner";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import {
  StepLayout,
  renderAnimatedQuestionTitle,
} from "@/features/core/ui/components/step-layout";
import { mountSetupPage, type SetupPageApp } from "./mount";
import { SIGN_UP_PROVIDERS, type SignUpProvider } from "../sign-up-providers";

interface ProviderCheck {
  verify(
    provider: SignUpProvider,
    accessToken: string,
    signal: AbortSignal,
  ): Promise<void>;
}

const providerCheck: ProviderCheck = {
  async verify(provider, accessToken, signal) {
    const headers = {
      "x-memex-key": getPublishableKey(),
      authorization: `Bearer ${accessToken}`,
    };
    const authApi = MEMEX_PUBLIC_ENDPOINT_PATHS.authApi;
    const options = { headers, signal, credentials: "omit" as const };
    const response = await fetch(`${authApi}/user`, options);
    if (!response.ok)
      throw new Error("The instance could not verify the sign-in result.");
    const user = (await response.json()) as {
      app_metadata?: { provider?: string };
    };
    if (signal.aborted) return;
    const logout = await fetch(`${authApi}/logout?scope=local`, {
      ...options,
      method: "POST",
    });
    if (!logout.ok)
      throw new Error("The verification session could not be closed.");
    const signedInWith = user.app_metadata?.provider;
    if (
      signedInWith !== provider &&
      !(provider === "twitter" && signedInWith === "x")
    ) {
      throw new Error("The sign-in completed with a different provider.");
    }
  },
};

type CheckDependencies = {
  accessToken: string | null;
  provider: SignUpProvider;
  service: ProviderCheck;
  errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
};

export class VerifySignInLogic extends Logic<
  CheckDependencies,
  { verifyState: TaskState; verifyError: string | null }
> {
  constructor(deps: CheckDependencies) {
    super({
      deps,
      initialState: { verifyState: "pristine", verifyError: null },
    });
  }

  protected onInitialize() {
    return this.executeTask("verify", () => this.verifyEffect());
  }

  private verifyEffect(): Effect.Effect<void, Error> {
    const { signal } = this;
    const { accessToken, provider, service, errorHandling } = this.deps;
    if (!accessToken) {
      return Effect.fail(
        new Error(
          "Sign-up did not complete. Check the client credentials and callback URL in your provider settings.",
        ),
      );
    }
    return Effect.tryPromise({
      try: () => service.verify(provider, accessToken, signal),
      catch: (error) =>
        error instanceof Error
          ? error
          : new Error("The sign-in check failed.", { cause: error }),
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          errorHandling.captureError(error, {
            context: "self-hosted-setup-verify-sign-in",
            errorClass: "yellow",
          });
        }),
      ),
    );
  }
}

function VerifySignInPage({
  provider,
  accessToken,
  errorHandling,
}: Omit<CheckDependencies, "service">) {
  const { state } = useLogic({
    LogicClass: VerifySignInLogic,
    deps: { provider, accessToken, service: providerCheck, errorHandling },
  });
  const label = SIGN_UP_PROVIDERS[provider].label;
  const isChecking =
    state.verifyState === "pristine" || state.verifyState === "running";
  const title = isChecking
    ? "Checking sign-up"
    : state.verifyError
      ? "Sign-up check failed"
      : `${label} sign-up verified`;
  return (
    <StepLayout prompt={renderAnimatedQuestionTitle(title)}>
      {isChecking ? (
        <Spinner aria-label="Checking sign-up" />
      ) : state.verifyError ? (
        <Alert variant="error" role="alert">
          <AlertDescription>{state.verifyError}</AlertDescription>
        </Alert>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">
          You can close this tab and continue setup.
        </p>
      )}
    </StepLayout>
  );
}

export function renderVerifySignIn({
  provider,
  app,
  errorHandling,
}: {
  provider: SignUpProvider;
  app: SetupPageApp;
  errorHandling: CheckDependencies["errorHandling"];
}) {
  const url = new URL(window.location.href);
  const accessToken = new URLSearchParams(url.hash.slice(1)).get(
    "access_token",
  );
  url.hash = "";
  window.history.replaceState(window.history.state, "", url.href);
  mountSetupPage(
    app,
    <VerifySignInPage
      provider={provider}
      accessToken={accessToken}
      errorHandling={errorHandling}
    />,
  );
}
