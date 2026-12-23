import { authenticationAction } from "./authentication-action";
import type { AuthOperationContext } from "./operation-context";

type AccountSecurityServices = Pick<
  AuthOperationContext,
  "auth" | "errorHandling"
>;

export function getTwoFactorStatus(services: AccountSecurityServices) {
  return authenticationAction(services, "Read two-factor settings", () =>
    services.auth.getTwoFactorStatus(),
  );
}

export function enableTwoFactor(
  services: AccountSecurityServices,
  password?: string,
) {
  return authenticationAction(
    services,
    "Enable two-factor authentication",
    () => services.auth.enableTwoFactor(password),
  );
}

export function verifyTwoFactorEnrollment(
  services: AccountSecurityServices,
  code: string,
) {
  return authenticationAction(services, "Verify two-factor enrollment", () =>
    services.auth.verifyTwoFactorEnrollment(code),
  );
}

export function disableTwoFactor(
  services: AccountSecurityServices,
  password?: string,
) {
  return authenticationAction(
    services,
    "Disable two-factor authentication",
    () => services.auth.disableTwoFactor(password),
  );
}

export function resetPasswordWithToken(
  services: AccountSecurityServices,
  token: string,
  password: string,
) {
  return authenticationAction(services, "Reset account password", () =>
    services.auth.resetPasswordWithToken(token, password),
  );
}

export async function updateAnonymousEmail(
  { auth }: Pick<AccountSecurityServices, "auth">,
  email: string,
) {
  const authUser = await auth.getCurrentUser();
  if (!authUser?.isAnonymous) {
    throw new Error("Current user is not anonymous");
  }
  await auth.updateEmail(email);
}
