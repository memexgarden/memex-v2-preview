import { type SyntheticEvent } from "react";
import { UserProfileIdentity } from "@/features/core/ui/components/user-profile-identity";
import { ProfileCard } from "@/features/core/ui/components/profile-card/index";
import {
  getMemexUserAvatarUrl,
  MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from "@app/common/features/core/utils/settings/memex-user-avatar-url";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { AvatarGroup, AvatarGroupCount } from "@/features/core/ui/coss/avatar";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import { useResolvedImageCandidate } from "@/features/image-support/ui/use-resolved-image-candidate";
import { getSharedSourceParticipantName } from "../utils/notes-list-display-model";
function hideBrokenAvatar(event: SyntheticEvent<HTMLImageElement>) {
  event.currentTarget.hidden = true;
}

function showLoadedAvatar(event: SyntheticEvent<HTMLImageElement>) {
  event.currentTarget.hidden = false;
}

function useMemexUserAvatarSrc(userId: string): string | undefined {
  const context = useUIContext();
  const { resolvedSrc } = useResolvedImageCandidate(
    getMemexUserAvatarUrl(userId, context.services.runtimeConfig),
    {
      maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
    },
  );

  return resolvedSrc;
}

export const ShareGrantCachedAvatar = ({ userId }: { userId: string }) => {
  const avatarSrc = useMemexUserAvatarSrc(userId);
  if (!avatarSrc) {
    return null;
  }

  return (
    <img
      data-feature-part="ShareGrantAvatar"
      className="size-7 object-cover absolute inset-0"
      src={avatarSrc}
      alt=""
      onLoad={showLoadedAvatar}
      onError={hideBrokenAvatar}
    />
  );
};

export const NoteAuthorCachedIdentity = (props: {
  userId: string;
  cache: Record<string, PublicUserProfile>;
  fallbackName: string;
  requestProfile: (userId: string) => Promise<PublicUserProfile | null>;
}) => {
  const avatarSrc = useMemexUserAvatarSrc(props.userId);
  const { SourceIcon } = useUICapabilities().icons;

  return (
    <UserProfileIdentity
      data-feature-part="NoteAuthorIdentity"
      className="inline-flex items-center justify-center self-start w-fit max-w-full mt-3 ml-3"
      userId={props.userId}
      cache={props.cache}
      fallbackName={props.fallbackName}
      avatarSrc={avatarSrc}
      useDefaultAvatarSrc={false}
      avatarFallbackTestId="note-author-avatar-fallback"
      componentsToShow={["avatar", "displayName"]}
      enablePopup
      renderProfileCard={(profile) => (
        <ProfileCard {...profile} SourceIcon={SourceIcon} />
      )}
      requestProfile={props.requestProfile}
      placement="bottom-start"
    />
  );
};

export const CachedUserProfileAvatar = (props: {
  userId: string;
  cache: Record<string, PublicUserProfile>;
  fallbackName: string;
  requestProfile: (userId: string) => Promise<PublicUserProfile | null>;
  title?: string;
  testId?: string;
  avatarFallbackTestId?: string;
}) => {
  const avatarSrc = useMemexUserAvatarSrc(props.userId);
  const { SourceIcon } = useUICapabilities().icons;

  return (
    <UserProfileIdentity
      data-feature-part="SourceDropdownAvatarIdentity"
      className="flex-none"
      userId={props.userId}
      cache={props.cache}
      fallbackName={props.fallbackName}
      avatarSrc={avatarSrc}
      useDefaultAvatarSrc={false}
      avatarFallbackTestId={props.avatarFallbackTestId}
      componentsToShow={["avatar"]}
      enablePopup
      renderProfileCard={(profile) => (
        <ProfileCard {...profile} SourceIcon={SourceIcon} />
      )}
      requestProfile={props.requestProfile}
      placement="bottom-start"
      title={props.title}
      data-testid={props.testId}
    />
  );
};

export const SourceParticipantAvatars = ({
  source,
  publicUserProfilesById,
  requestProfile,
}: {
  source: SharedNoteSourceListItem;
  publicUserProfilesById: Record<string, PublicUserProfile>;
  requestProfile: (userId: string) => Promise<PublicUserProfile | null>;
}) => {
  const participants = source.participants.slice(0, 3);
  const extraCount = Math.max(
    0,
    source.participants.length - participants.length,
  );

  return (
    <AvatarGroup data-feature-part="SourceAvatarStack" className="flex-none">
      {participants.map((participant) => {
        const cachedParticipant =
          publicUserProfilesById[participant.userId] ?? participant.profile;
        const displayName = cachedParticipant?.name ?? undefined;
        const participantCache = cachedParticipant
          ? {
              ...publicUserProfilesById,
              [participant.userId]: cachedParticipant,
            }
          : publicUserProfilesById;

        return (
          <UserProfileIdentity
            data-feature-part="SourceParticipantIdentity"
            className="inline-flex flex-none"
            key={participant.userId}
            userId={participant.userId}
            cache={participantCache}
            fallbackName={displayName ?? participant.name}
            componentsToShow={["avatar"]}
            useDefaultAvatarSrc={false}
            requestProfile={requestProfile}
            title={displayName ?? participant.name ?? undefined}
            data-testid={`notes-source-participant-avatar-${participant.userId}`}
          />
        );
      })}
      {extraCount > 0 && (
        <AvatarGroupCount
          data-feature-part="SourceParticipantExtra"
          aria-label={`${extraCount} more participants`}
        >
          +{extraCount}
        </AvatarGroupCount>
      )}
    </AvatarGroup>
  );
};
