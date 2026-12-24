import type { Effect } from "effect";

export type UsersRemoteImage = {
  bytes: ArrayBuffer;
  mimeType: string;
};

export interface UsersServiceInterface {
  unlinkAuthIdentity(params: {
    apiUrl: string;
    identityId: string;
    accessToken: string;
    apiKey: string;
  }): Effect.Effect<void, unknown>;
  fetchRemoteXAvatarImage(
    profileImageUrl: string,
  ): Effect.Effect<UsersRemoteImage, unknown>;
  fetchRemoteXBannerImage(
    bannerUrl: string,
  ): Effect.Effect<UsersRemoteImage, unknown>;
}
