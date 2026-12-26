import type { FC } from "react";
import {
  useWebsitePricing,
  WebsitePricing,
} from "@/features/entitlements/ui/website-pricing";
import {
  notifyFeaturebaseSupportChatUnavailable,
  prepareLandingSupportChat,
  toggleFeaturebaseSupportChat,
} from "@/features/help/utils/open-featurebase-chat";
import { LandingPage } from "@/features/landing-page/ui";

const supportChat = {
  prepare: prepareLandingSupportChat,
  toggle: toggleFeaturebaseSupportChat,
  notifyUnavailable: notifyFeaturebaseSupportChatUnavailable,
};

export const LandingPageRoute: FC = () => {
  const pricingLogic = useWebsitePricing(supportChat);
  return (
    <LandingPage
      pricing={<WebsitePricing pricingLogic={pricingLogic} />}
      onContactClick={pricingLogic.handleHelpClick}
    />
  );
};
