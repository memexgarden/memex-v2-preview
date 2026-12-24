import { Effect } from "effect";
import { normalizeBannerMimeType } from "../utils/user-image-mime-type";
import type { UsersServiceInterface, UsersRemoteImage } from "./types";

const attempt = <A>(
  run: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class UsersService implements UsersServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  unlinkAuthIdentity(params: {
    apiUrl: string;
    identityId: string;
    accessToken: string;
    apiKey: string;
  }): Effect.Effect<void, unknown> {
    return attempt(async (signal) => {
      const response = await this.deps.fetch(
        `${params.apiUrl}/api/v1/auth/user/identities/${encodeURIComponent(
          params.identityId,
        )}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${params.accessToken}`,
            "x-memex-key": params.apiKey,
          },
          signal,
        },
      );

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `Failed to unlink X identity ${params.identityId} (status ${response.status}): ${errorText}`,
        );
      }
    });
  }

  fetchRemoteXAvatarImage(
    profileImageUrl: string,
  ): Effect.Effect<UsersRemoteImage, unknown> {
    return attempt(async (signal) => {
      const response = await this.deps.fetch(profileImageUrl, { signal });
      if (!response.ok) {
        throw new Error(`Failed to fetch X avatar image: ${response.status}`);
      }

      return {
        bytes: await response.arrayBuffer(),
        mimeType:
          response.headers.get("content-type")?.split(";")[0]?.trim() ??
          "image/jpeg",
      };
    });
  }

  fetchRemoteXBannerImage(
    bannerUrl: string,
  ): Effect.Effect<UsersRemoteImage, unknown> {
    return attempt(async (signal) => {
      const response = await this.deps.fetch(bannerUrl, {
        headers: {
          Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
        },
        signal,
      });
      if (!response.ok) {
        throw new Error(`Failed to fetch X banner image: ${response.status}`);
      }

      return {
        bytes: await response.arrayBuffer(),
        mimeType: normalizeBannerMimeType(response.headers.get("content-type")),
      };
    });
  }
}
