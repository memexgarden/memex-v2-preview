import { lazy, Suspense } from "react";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { getMemexWebRuntimeConfig } from "@/features/core/utils/api-url";
import GetStartedPage from "@/features/onboarding/ui/get-started";
import type { GetStartedPageDeps } from "@/features/onboarding/ui/get-started/get-started-types";

const InstanceSetupGate = lazy(() =>
  import("./instance-setup-gate").then((module) => ({
    default: module.InstanceSetupGate,
  })),
);
const runtime = getMemexWebRuntimeConfig();
const isSelfHostedInstance =
  runtime != null && runtime.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN;

/** A self-hosted instance's admin sets up the instance first; then everyone gets the personal steps. */
export default function GetStartedRoute(deps: GetStartedPageDeps) {
  const loadingFallback = <FullPageLoadingFallback />;
  const personalSteps = (
    <GetStartedPage {...deps} loadingFallback={loadingFallback} />
  );
  if (!isSelfHostedInstance) return personalSteps;
  return (
    <Suspense fallback={loadingFallback}>
      <InstanceSetupGate>{personalSteps}</InstanceSetupGate>
    </Suspense>
  );
}
