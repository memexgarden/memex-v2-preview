import { Cause, Effect, Exit, Fiber } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { getPublishableKey } from "@/features/core/utils/api-url";
import { cacheRead } from "@/features/core/utils/cache-read";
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
  ): Effect.Effect<void, unknown>;
}

/** Reads who signed in, then closes that session also for a wrong provider. */
const verifyProvider = Effect.fnUntraced(function* (
  provider: SignUpProvider,
  accessToken: string,
): Effect.fn.Return<void, unknown> {
  const headers = {
    "x-memex-key": getPublishableKey(),
    authorization: `Bearer ${accessToken}`,
  };
  const authApi = MEMEX_PUBLIC_ENDPOINT_PATHS.authApi;
  const user = yield* cacheRead(async (signal) => {
    const response = await fetch(`${authApi}/user`, {
      headers,
      signal,
      credentials: "omit",
    });
    if (!response.ok)
      throw new Error("The instance could not verify the sign-in result.");
    return (await response.json()) as { app_metadata?: { provider?: string } };
  });
  const logout = yield* Effect.exit(
    cacheRead(async (signal) => {
      const response = await fetch(`${authApi}/logout?scope=local`, {
        method: "POST",
        headers,
        signal,
        credentials: "omit",
      });
      if (!response.ok)
        throw new Error("The verification session could not be closed.");
    }),
  );
  const signedInWith = user.app_metadata?.provider;
  if (
    signedInWith !== provider &&
    !(provider === "twitter" && signedInWith === "x")
  ) {
    return yield* Effect.fail(
      new Error(
        "The sign-in completed with a different provider.",
        Exit.isFailure(logout) ? { cause: Cause.squash(logout.cause) } : {},
      ),
    );
  }
  yield* logout;
});

export const providerCheck: ProviderCheck = { verify: verifyProvider };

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

  /**
   * The check closes the session of the token. So it runs once and to its end:
   * a closed page does not stop it, and a page that shows again waits for it.
   */
  private check: Fiber.Fiber<void, Error> | null = null;

  private verifyEffect(): Effect.Effect<void, Error> {
    return Effect.gen({ self: this }, function* () {
      const { accessToken } = this.deps;
      if (!accessToken) {
        return yield* Effect.fail(
          new Error(
            "Sign-up did not complete. Check the client credentials and callback URL in your provider settings.",
          ),
        );
      }
      this.check ??= yield* Effect.forkDetach(this.checkOnce(accessToken));
      yield* Fiber.join(this.check);
    });
  }

  private checkOnce(accessToken: string): Effect.Effect<void, Error> {
    const { provider, service, errorHandling } = this.deps;
    return service.verify(provider, accessToken).pipe(
      Effect.mapError((error) =>
        error instanceof Error
          ? error
          : new Error("The sign-in check failed.", { cause: error }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed sign-in verification even after the page closes.
          errorHandling.captureError(error, {
            context: "self-hosted-setup-verify-sign-in",
            errorClass: "yellow",
          });
        }),
      ),
      Effect.uninterruptible,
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
