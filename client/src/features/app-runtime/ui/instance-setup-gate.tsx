import type { ReactNode } from "react";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { SetupContentTypes } from "@/features/entitlements/ui/setup-content-types";
import { InstanceSetupGate as InstanceSetupGatePage } from "@/features/self-hosting/ui/self-hosted-setup";

export function InstanceSetupGate({ children }: { children: ReactNode }) {
  return (
    <InstanceSetupGatePage
      loadingFallback={<FullPageLoadingFallback />}
      contentTypes={<SetupContentTypes />}
    >
      {children}
    </InstanceSetupGatePage>
  );
}
