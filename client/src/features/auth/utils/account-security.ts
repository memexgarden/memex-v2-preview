import { Effect } from "effect";
import { authenticationAction } from "./authentication-action";
import type { AuthOperationContext } from "./operation-context";

type AccountSecurityServices = Pick<
  AuthOperationContext,
  "auth" | "errorHandling"
>;
type Auth = AccountSecurityServices["auth"];

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

export function getTwoFactorStatus(
  services: AccountSecurityServices,
  params: Parameters<Auth["getTwoFactorStatus"]>[0],
) {
  return authenticationAction(
    services,
    "Read two-factor settings",
    call(() => services.auth.getTwoFactorStatus(params)),
  );
}

export function enableTwoFactor(
  services: AccountSecurityServices,
  params: Parameters<Auth["enableTwoFactor"]>[0],
) {
  return authenticationAction(
    services,
    "Enable two-factor authentication",
    call(() => services.auth.enableTwoFactor(params)),
  );
}

export function verifyTwoFactorEnrollment(
  services: AccountSecurityServices,
  params: Parameters<Auth["verifyTwoFactorEnrollment"]>[0],
) {
  return authenticationAction(
    services,
    "Verify two-factor enrollment",
    call(() => services.auth.verifyTwoFactorEnrollment(params)),
  );
}

export function disableTwoFactor(
  services: AccountSecurityServices,
  params: Parameters<Auth["disableTwoFactor"]>[0],
) {
  return authenticationAction(
    services,
    "Disable two-factor authentication",
    call(() => services.auth.disableTwoFactor(params)),
  );
}

export function resetPasswordWithToken(
  services: AccountSecurityServices,
  token: string,
  password: string,
) {
  return authenticationAction(
    services,
    "Reset account password",
    call(() => services.auth.resetPasswordWithToken(token, password)),
  );
}
