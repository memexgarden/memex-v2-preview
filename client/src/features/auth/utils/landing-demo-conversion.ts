import type { UserDoc } from "@app/common/features/users/types";
import type { AuthBackgroundRemoteInterface } from "../logic/types";

/** The user id that the landing demo keeps from its start until the sign-up. */
export interface LandingDemoConversionRecord {
  getExpectedUserId(search: string): string | null;
  clear(): void;
}

/**
 * Starts onboarding for a demo user that signed up. Returns null when the
 * signed-in user is not that demo user. The conversion belongs to the sign-in
 * of the user, so it takes no signal and finishes also when the page closes.
 */
export async function convertLandingDemoUser({
  auth,
  record,
  search,
}: {
  auth: Pick<
    AuthBackgroundRemoteInterface,
    "getCurrentAuthUser" | "startLandingDemoConversionOnboarding"
  >;
  record: LandingDemoConversionRecord;
  search: string;
}): Promise<UserDoc | null> {
  const expectedUserId = record.getExpectedUserId(search);
  const currentAuthUser = await auth.getCurrentAuthUser();
  if (
    !expectedUserId ||
    currentAuthUser?.uid !== expectedUserId ||
    currentAuthUser.isAnonymous
  ) {
    return null;
  }
  const user = await auth.startLandingDemoConversionOnboarding({
    expectedUserId,
  });
  record.clear();
  return user;
}
