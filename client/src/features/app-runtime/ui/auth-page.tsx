import type { ComponentProps } from "react";
import { createSubscriptionLogins } from "@/features/core/live/create-subscription-logins";
import AuthPage from "@/features/auth/ui/auth-page";

const subscriptionLogins = createSubscriptionLogins();

/** Loads the login Services with the page, so other UI does not carry them. */
export default function AppAuthPage(
  props: Omit<ComponentProps<typeof AuthPage>, "subscriptionLogins">,
) {
  return <AuthPage {...props} subscriptionLogins={subscriptionLogins} />;
}
