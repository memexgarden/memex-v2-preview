import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { UserProfileIdentity } from "@/features/core/ui/components/user-profile-identity";
import { ProfileCard } from "@/features/core/ui/components/profile-card/index";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useResolvedImageCandidate } from "@/features/image-support/ui/use-resolved-image-candidate";
import {
  getMemexUserAvatarUrl,
  MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from "@app/common/features/core/utils/settings/memex-user-avatar-url";
import type { ViewListItem } from "@app/common/features/views/types";

export function SharedTagOwnerAvatar(props: {
  view?: ViewListItem;
  userId: string;
}) {
  const context = useUIContext();
  const avatarUrl = getMemexUserAvatarUrl(
    props.userId,
    context.services.runtimeConfig,
  );
  const { resolvedSrc } = useResolvedImageCandidate(avatarUrl, {
    maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
  });
  const globalState = useLogicState(context.globalLogic);
  const publicUserProfilesById = globalState.publicUserProfilesById;
  const ownerProfile =
    props.view?.ownerProfile?.userId === props.userId
      ? props.view.ownerProfile
      : null;
  const profileCache = ownerProfile
    ? {
        ...publicUserProfilesById,
        [props.userId]: ownerProfile,
      }
    : publicUserProfilesById;
  const title = props.view
    ? `Shared through ${props.view.title}`
    : "Shared tag owner";

  return (
    <UserProfileIdentity
      userId={props.userId}
      cache={profileCache}
      requestProfile={(userId) =>
        context.globalLogic.loadPublicUserProfileById(userId)
      }
      fallbackName={ownerProfile?.name ?? "Shared tag owner"}
      avatarSrc={resolvedSrc}
      useDefaultAvatarSrc={false}
      componentsToShow={["avatar"]}
      enablePopup={true}
      renderProfileCard={(profile) => (
        <ProfileCard
          {...profile}
          SourceIcon={context.uiCapabilities.icons.SourceIcon}
        />
      )}
      title={title}
      data-feature-part={"SharedTagOwnerIdentity"}
      className="flex-none"
    />
  );
}
