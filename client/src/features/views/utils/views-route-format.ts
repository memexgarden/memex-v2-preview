import type {
  ListViewsOutput,
  ViewListItem,
} from "@app/common/features/views/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { buildSharedViewPath } from "@app/common/features/core/utils/content/shared-link-url";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";

export function normalizeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong";
}

/** The profiles of the owners and users of the listed Views, once each. */
export function getListViewPublicProfiles(
  output: ListViewsOutput,
): PublicUserProfile[] {
  const profilesByUserId = new Map<string, PublicUserProfile>();

  for (const view of output.views) {
    if (view.ownerProfile) {
      profilesByUserId.set(view.ownerProfile.userId, view.ownerProfile);
    }
    for (const grant of view.sharing?.grants ?? []) {
      if (grant.profile) {
        profilesByUserId.set(grant.profile.userId, grant.profile);
      }
    }
    for (const link of view.sharing?.links ?? []) {
      for (const grant of link.grants) {
        if (grant.profile) {
          profilesByUserId.set(grant.profile.userId, grant.profile);
        }
      }
    }
  }

  return [...profilesByUserId.values()];
}

/** The invite link of a View, or a general invite link without a View. */
export function buildViewInviteUrl(
  token: string,
  view: ViewListItem | null,
): string {
  const viewId = view?.id;
  return getMemexUrl(
    viewId
      ? buildSharedViewPath({ viewId, inviteToken: token })
      : `/invite?key=${encodeURIComponent(token)}`,
  );
}
