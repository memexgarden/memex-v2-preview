import type { ComponentProps } from "react";
import { ConnectInstanceConsent as ConnectInstanceConsentPage } from "@/features/auth/ui/connect-instance-consent";
import { AddCreditsView } from "@/features/entitlements/ui/add-credits";

export function ConnectInstanceConsent(
  props: Omit<
    ComponentProps<typeof ConnectInstanceConsentPage>,
    "AddCreditsView"
  >,
) {
  return (
    <ConnectInstanceConsentPage {...props} AddCreditsView={AddCreditsView} />
  );
}
