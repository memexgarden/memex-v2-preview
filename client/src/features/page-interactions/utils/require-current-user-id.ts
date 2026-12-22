import { AccountChangedError } from "@/features/auth/utils/require-current-account";
import type { PageInteractionsBackgroundDeps } from "./operation-context";

export async function requireCurrentUserId(
  deps: PageInteractionsBackgroundDeps,
  expectedUserId?: string,
): Promise<string> {
  const userId = (await deps.services.auth.getCurrentUser())?.uid;
  if (expectedUserId !== undefined && userId !== expectedUserId) {
    throw new AccountChangedError();
  }
  if (!userId) {
    throw new Error("User ID is required");
  }
  return userId;
}
