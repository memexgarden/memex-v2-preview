import type { PublicUserProfile } from "@app/common/features/users/cloud-functions/types";
import {
  DEFAULT_USER_PROFILE_SOCIAL_LINKS,
  type UserProfileSocialLinks,
} from "@app/common/features/users/types";

const SOCIAL_LINK_KEYS = [
  "website",
  "facebook",
  "reddit",
  "tiktok",
  "instagram",
  "substack",
  "youtube",
] as const;
export type EditableSocialLinkKey = (typeof SOCIAL_LINK_KEYS)[number];
export type ProfileEditSnapshot = {
  displayName: string;
  bio: string;
  memexHandle: string;
  twitterHandle: string;
  socialLinks: UserProfileSocialLinks;
  savedOtherSocialLinkCount: number;
};
export type ProfileEditSource = {
  id?: string | null;
  name?: string | null;
  bio?: string | null;
  memexHandle?: string | null;
  twitterHandle?: string | null;
  socialLinks?: UserProfileSocialLinks;
};

export function getEditableSocialLinks(
  user: Pick<ProfileEditSource, "socialLinks"> | null,
): UserProfileSocialLinks {
  return {
    ...DEFAULT_USER_PROFILE_SOCIAL_LINKS,
    ...user?.socialLinks,
    other:
      user?.socialLinks?.other && user.socialLinks.other.length > 0
        ? [...user.socialLinks.other]
        : [""],
  };
}

export function getSavedOtherSocialLinkCount(
  user: Pick<ProfileEditSource, "socialLinks"> | null,
): number {
  return user?.socialLinks?.other?.length ?? 0;
}

export function getProfileEditSnapshotValues(
  snapshot: ProfileEditSnapshot,
): Omit<ProfileEditSnapshot, "savedOtherSocialLinkCount"> {
  return {
    displayName: snapshot.displayName,
    bio: snapshot.bio,
    memexHandle: snapshot.memexHandle,
    twitterHandle: snapshot.twitterHandle,
    socialLinks: {
      ...snapshot.socialLinks,
      other: [...snapshot.socialLinks.other],
    },
  };
}

export function mapPublicProfileToEditSource(
  profile: PublicUserProfile,
): ProfileEditSource {
  return {
    id: profile.userId,
    name: profile.name,
    bio: profile.bio,
    memexHandle: profile.socials.memex,
    twitterHandle: profile.socials.x_com,
    socialLinks: {
      website: profile.socials.website,
      facebook: profile.socials.facebook,
      reddit: profile.socials.reddit,
      tiktok: profile.socials.tiktok,
      instagram: profile.socials.instagram,
      substack: profile.socials.substack,
      youtube: profile.socials.youtube,
      other: profile.socials.other,
    },
  };
}
