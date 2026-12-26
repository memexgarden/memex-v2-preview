import { expect, vi } from "vitest";
import { it } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import {
  authUser,
  createAuthBackground,
  type AuthBackgroundTestOptions,
} from "@/features/auth/utils/test-auth-background";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  OnboardingBackgroundLogic,
  type Deps as OnboardingDeps,
} from "@/features/onboarding/logic/onboarding-background-logic";
import {
  WebAppInnerLogic,
  type WebAppInnerLogicInputs,
} from "../web-app-inner-logic";

export const completedPath = {
  ...createInitialOnboardingPath(),
  status: "completed" as const,
};

/** The real web app, global, auth and onboarding Logic; the fakes are outside services. */
export async function openPage(
  inputs: Partial<WebAppInnerLogicInputs> = {},
  prepare?: (background: ReturnType<typeof createAuthBackground>) => unknown,
  backgroundOptions: AuthBackgroundTestOptions = {},
) {
  const user = buildTestUser({
    onboardingPath: createInitialOnboardingPath(),
  });
  const background = createAuthBackground({
    signedInAs: authUser(user.id),
    users: [user],
    ...backgroundOptions,
  });
  background.server.functionResults["complete-onboarding"] = {
    path: completedPath,
  };
  // The app reads the account, and so caches it, before this page starts.
  await background.logic.getCurrentUser();
  await prepare?.(background);
  const onboarding = new OnboardingBackgroundLogic({
    ...background.deps,
    skipExtensionSetup: true,
    updateCachedCurrentUserOnboardingPath: (
      ...args: Parameters<
        OnboardingDeps["updateCachedCurrentUserOnboardingPath"]
      >
    ) => background.logic.updateCachedCurrentUserOnboardingPath(...args),
  } as unknown as OnboardingDeps);
  const { globalLogic, services, bgModules, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: user,
      modules: {
        auth: background.logic,
        onboarding,
        errorHandling: { events: new EventEmitter(), remoteInterface: {} },
      } as unknown as CoreBackgroundModules,
    });
  const initialInputs: WebAppInnerLogicInputs = {
    auth: bgModules.auth,
    bgModules,
    globalLogic,
    hasAuthSession: true,
    loadState: "success",
    user: globalLogic.state.user,
    pathname: "/dashboard",
    search: "",
    twitterBotDashboardTid: null,
    twitterBotDashboardViewer: globalLogic.state.twitterBotDashboardViewer,
    navigate: () => {},
    renderBeforeLoad: false,
    hasAccountLeft: false,
    ...inputs,
  };
  const { logic } = await setupLogicTest(
    { skipInitialization: true },
    () => new WebAppInnerLogic({ initialInputs }),
  );
  return {
    logic,
    initialInputs,
    background,
    globalLogic,
    services,
    capturedErrors,
  };
}

export const waitForCall = (trace: string[], name: string) =>
  vi.waitFor(() =>
    expect(trace.some((entry) => entry.startsWith(name))).toBe(true),
  );
/** Gives work that still runs after the page closes the time to finish. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
export const reportsOf = (page: Awaited<ReturnType<typeof openPage>>) =>
  page.capturedErrors.map((event) =>
    event.type === "captureError"
      ? [(event.error as Error).message, event.options?.context]
      : event,
  );
