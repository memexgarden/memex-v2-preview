import { assertAuthenticatedUserId } from "@app/common/features/core/database/auth-assertion";

export function getUserId(options: { user_id: string }): string {
  return assertAuthenticatedUserId(options.user_id);
}
