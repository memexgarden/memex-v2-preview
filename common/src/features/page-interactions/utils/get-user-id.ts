import { assertAuthenticatedUserId } from "@app/common/storage/auth-assertion";

export function getUserId(options: { user_id: string }): string {
  return assertAuthenticatedUserId(options.user_id);
}
