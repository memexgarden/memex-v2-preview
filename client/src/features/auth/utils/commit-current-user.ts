import type { UserDoc } from "@app/common/features/users/types";
import type { AuthOperationContext } from "./operation-context";

/** Takes, stores and announces the record of a session that is there. */
export async function commitCurrentUser(
  { currentUser, events }: Pick<AuthOperationContext, "currentUser" | "events">,
  {
    user,
    authUserId = user?.id ?? null,
  }: { user: UserDoc | null; authUserId?: string | null },
): Promise<void> {
  currentUser.setUser(user);
  currentUser.setHydratedAuthUserId(authUserId);
  await currentUser.persist();
  events.emitDetached({
    type: "authStateChanged",
    user,
    hasAuthSession: true,
  });
}
