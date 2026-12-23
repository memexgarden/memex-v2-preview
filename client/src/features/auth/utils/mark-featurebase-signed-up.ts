import type { UserDoc } from "@app/common/features/users/types";
import type { AuthOperationContext } from "./operation-context";
import { readUserDoc } from "./read-user-doc";

/** The mark on the server counts, also when this device cannot store it. */
export async function markCurrentUserFeaturebaseSignedUp(
  context: Pick<
    AuthOperationContext,
    "auth" | "userStorage" | "currentUser" | "events"
  >,
): Promise<UserDoc | null> {
  const { auth, userStorage, currentUser, events } = context;
  const authUser = await auth.getCurrentUser();
  if (!authUser) {
    throw new Error("Unauthorized");
  }
  await userStorage.updateUser(authUser.uid, {
    featurebaseSignedUp: true,
  });
  const user = await readUserDoc(context, authUser);
  if (!user) {
    return null;
  }
  currentUser.setUser(user);
  await currentUser.persist().catch(() => undefined);
  events.emitDetached({
    type: "authStateChanged",
    user,
    hasAuthSession: true,
  });
  return user;
}
