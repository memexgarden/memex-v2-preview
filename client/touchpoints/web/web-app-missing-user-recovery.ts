import type { UserDoc } from "@app/common/features/users/types";
import { resolvePostAuthUser } from "@/features/auth/utils/post-auth-routing";
import type { WebAppInnerLogicInputs } from "./web-app-inner-logic";

const MISSING_DASHBOARD_USER_RECOVERY_ATTEMPTS = 20;
const MISSING_DASHBOARD_USER_RECOVERY_DELAY_MS = 500;

/**
 * Waits for the profile of a signed-in user and completes the sign-in with it.
 * Signs out when the profile does not appear. Stops when `isCurrent` is false.
 */
export async function recoverMissingUserProfile({
  auth,
  globalLogic,
  isCurrent,
}: Pick<WebAppInnerLogicInputs, "auth" | "globalLogic"> & {
  isCurrent: () => boolean;
}): Promise<void> {
  let currentAuthUserExists = true;
  for (
    let attempt = 0;
    attempt < MISSING_DASHBOARD_USER_RECOVERY_ATTEMPTS;
    attempt += 1
  ) {
    const currentUser = await resolvePostAuthUser({ auth });
    if (!isCurrent()) {
      return;
    }
    if (currentUser) {
      globalLogic.completeWebsiteAuthentication(
        currentUser as UserDoc,
        currentUser.entitlements ?? null,
      );
      return;
    }
    if (typeof auth.getCurrentAuthUser !== "function") {
      return;
    }
    const currentAuthUser = await auth.getCurrentAuthUser();
    if (!isCurrent()) {
      return;
    }
    currentAuthUserExists = currentAuthUser != null;
    if (!currentAuthUserExists) {
      break;
    }
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, MISSING_DASHBOARD_USER_RECOVERY_DELAY_MS);
    });
    if (!isCurrent()) {
      return;
    }
  }
  if (currentAuthUserExists) {
    console.error(
      "Authenticated dashboard session has no user profile after recovery attempts; signing out to avoid indefinite boot loader",
    );
  }
  if (typeof auth.signOut === "function") {
    await auth.signOut();
  }
  if (isCurrent()) {
    globalLogic.clearWebsiteAuthentication();
  }
}
