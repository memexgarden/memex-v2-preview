import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { relaySessionToOpenerEffect } from "@/features/auth/ui/hosted-oauth-popup";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { hasMemexExtensionInjection } from "@/features/core/utils/has-extension-injection";
import type { UserDoc } from "@app/common/features/users/types";
import { getNativeHostEnvironment } from "@/features/core/utils/host-environment";
import { getNewUserOnboardingUrl } from "@/features/auth/utils/new-user-onboarding-url";
import {
  resolvePostAuthTarget,
  resolvePostAuthUser,
} from "@/features/auth/utils/post-auth-routing";
import { runReportedTask } from "../run-reported-task";
import type { Props } from "./index";

interface WebAppLogicInputs extends Props {
  currentUser: UserDoc | null;
  authMode: string | null;
  requestId: string | null;
  shouldHandleAuthRelay: boolean;
  browserWindow: Window;
}

export type WebAppLogicDependencies = Pick<
  WebAppLogicInputs,
  "browserWindow" | "services" | "globalLogic" | "bgModules" | "storage"
>;
export type WebAppLogicProps = Omit<
  WebAppLogicInputs,
  keyof WebAppLogicDependencies
>;

export interface WebAppLogicState {
  completeAuthState: TaskState;
  completeAuthError: string | null;
}

export class WebAppLogic extends Logic<
  WebAppLogicDependencies & { initialInputs: WebAppLogicProps },
  WebAppLogicState
> {
  constructor(
    deps: WebAppLogicDependencies & { initialInputs: WebAppLogicProps },
  ) {
    super({
      deps,
      initialState: {
        completeAuthState: "pristine",
        completeAuthError: null,
      },
    });
  }

  private ready = false;
  private readonly authRelay = new LatestRequest(() => this.signal);

  protected onInputsChange(previous: WebAppLogicProps): void {
    const inputs = this.currentInputs;
    if (
      previous.currentUser !== inputs.currentUser ||
      previous.authMode !== inputs.authMode ||
      previous.shouldHandleAuthRelay !== inputs.shouldHandleAuthRelay ||
      previous.requestId !== inputs.requestId
    ) {
      this.applyAuthRelay();
    }
  }

  /** Sends the session of the present account to the page that opened this one. */
  private applyAuthRelay(): void {
    if (!this.ready || this.signal.aborted) return;
    this.authRelay.cancel();
    const { authMode, currentUser, requestId, shouldHandleAuthRelay } =
      this.currentInputs;
    if (
      !shouldHandleAuthRelay ||
      !currentUser ||
      authMode !== "auth" ||
      !requestId
    ) {
      return;
    }

    const { bgModules, browserWindow } = this.deps;
    void runReportedTask({
      name: "relayAuthSession",
      signal: this.authRelay.start(),
      deps: this.deps,
      errorHandling: bgModules.errorHandling,
      work: relaySessionToOpenerEffect({
        auth: bgModules.auth,
        browserWindow,
        requestId,
      }),
    });
  }

  protected async onInitialize(): Promise<void> {
    this.ready = true;
    this.applyAuthRelay();
  }

  completeAuth = async (params?: { isNewUser?: boolean }): Promise<void> => {
    const signal = this.signal;
    await this.executeTask("completeAuth", async () => {
      try {
        const currentUser = await resolvePostAuthUser({
          auth: this.deps.bgModules.auth,
          expectOnboardingPath: params?.isNewUser === true,
        });
        if (signal.aborted) return;

        if (this.currentInputs.authMode !== "auth") {
          this.deps.browserWindow.location.replace(
            resolvePostAuthTarget({
              user: currentUser,
              requestedTarget: getCurrentDashboardPostAuthTarget(
                this.deps.browserWindow.location,
              ),
              onboardingTarget: getNewUserOnboardingUrl(
                this.deps.browserWindow.location.search,
              ),
              onboardingRuntime: {
                platform:
                  getNativeHostEnvironment(this.deps.browserWindow)
                    ?.presentation === "touch"
                    ? "mobile"
                    : "desktop",
                extensionInstalled: hasMemexExtensionInjection(),
              },
              dashboardTarget: "/dashboard",
              isNewUser: params?.isNewUser,
            }),
          );
          return;
        }

        if (currentUser) {
          this.deps.globalLogic.acceptAuthenticatedUser(currentUser);
        }
        this.deps.globalLogic.markAuthReady();
      } catch (error) {
        console.error("Failed to complete auth transition", error);
        throw error;
      }
    });
  };
}

function getCurrentDashboardPostAuthTarget(location: Location): string {
  if (!location.pathname.startsWith("/dashboard")) {
    return "/dashboard";
  }

  return `${location.pathname}${location.search}${location.hash}`;
}
