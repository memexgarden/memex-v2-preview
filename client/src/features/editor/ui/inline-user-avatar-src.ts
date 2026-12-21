import type { PublicUserProfile } from "@app/common/features/users/cloud-functions/types";

export function getSafeInlineUserAvatarSrc(
  profile: PublicUserProfile | undefined,
  attrAvatarSrc: unknown,
): string | undefined {
  const avatarSrc =
    typeof attrAvatarSrc === "string"
      ? attrAvatarSrc
      : typeof (
            profile as unknown as
              | {
                  avatarSrc?: unknown;
                }
              | undefined
          )?.avatarSrc === "string"
        ? (
            profile as unknown as {
              avatarSrc: string;
            }
          ).avatarSrc
        : typeof (
              profile as unknown as
                | {
                    avatarUrl?: unknown;
                  }
                | undefined
            )?.avatarUrl === "string"
          ? (
              profile as unknown as {
                avatarUrl: string;
              }
            ).avatarUrl
          : undefined;
  return avatarSrc?.startsWith("data:") || avatarSrc?.startsWith("blob:")
    ? avatarSrc
    : undefined;
}
