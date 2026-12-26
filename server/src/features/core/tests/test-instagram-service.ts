import type { Effect } from "effect";
import { attempt } from "../utils/attempt";
import type { InstagramServiceInterface } from "../../instagram/types";
import {
  ONE_PIXEL_GIF_DATA_URL,
  ONE_PIXEL_PNG_BYTES,
} from "./test-service-images";

export type TestInstagramServiceOptions = {
  payloadsByUrl?: Record<string, unknown>;
  profilePayloadsByUsername?: Record<string, unknown>;
  fetchContent?: (url: string) => Promise<unknown>;
  fetchProfile?: (username: string) => Promise<unknown>;
  remoteAssetsByUrl?: Record<
    string,
    { bytes: Uint8Array; contentType: string }
  >;
  fetchRemoteAsset?: (
    sourceUrl: string,
  ) => Promise<{ bytes: Uint8Array; contentType: string }>;
};

function buildDefaultInstagramPayload(url: string): unknown {
  const parsed = new URL(url);
  const parts = parsed.pathname.split("/").filter(Boolean);
  const handle = parts.length === 1 ? parts[0] : "test-instagram-author";

  if (parts.length === 1) {
    return {
      media: [
        {
          url: ONE_PIXEL_GIF_DATA_URL,
          thumb: ONE_PIXEL_GIF_DATA_URL,
          is_video: false,
          caption: "",
        },
      ],
      owner: {
        username: handle,
        id: 123456,
        profile_picture: ONE_PIXEL_GIF_DATA_URL,
        follower_count: 10,
        following_count: 20,
        biography: "Test Instagram bio",
        full_name: "Test Instagram Profile",
        is_private: false,
        is_verified: false,
        bio_links: ["https://example.com"],
      },
    };
  }

  return {
    media: [
      {
        url: ONE_PIXEL_GIF_DATA_URL,
        thumb: ONE_PIXEL_GIF_DATA_URL,
        is_video: false,
        caption: "Test Instagram caption",
      },
    ],
    owner: {
      username: "test-instagram-author",
      id: 123456,
      profile_picture: ONE_PIXEL_GIF_DATA_URL,
      full_name: "Test Instagram Author",
    },
  };
}

export class TestInstagramService implements InstagramServiceInterface {
  private payloadsByUrl = new Map<string, unknown>();
  private profilePayloadsByUsername = new Map<string, unknown>();
  private remoteAssetsByUrl = new Map<
    string,
    { bytes: Uint8Array; contentType: string }
  >();

  constructor(private options: TestInstagramServiceOptions = {}) {
    for (const [url, payload] of Object.entries(options.payloadsByUrl ?? {})) {
      this.payloadsByUrl.set(url, payload);
    }
    for (const [username, payload] of Object.entries(
      options.profilePayloadsByUsername ?? {},
    )) {
      this.profilePayloadsByUsername.set(
        username.trim().replace(/^@+/, "").toLowerCase(),
        payload,
      );
    }
    for (const [sourceUrl, asset] of Object.entries(
      options.remoteAssetsByUrl ?? {},
    )) {
      this.remoteAssetsByUrl.set(sourceUrl, asset);
    }
  }

  fetchContent(url: string): Effect.Effect<unknown, unknown> {
    return attempt(() => this.readContent(url));
  }

  private async readContent(url: string): Promise<unknown> {
    if (this.options.fetchContent) {
      return this.options.fetchContent(url);
    }

    return this.payloadsByUrl.get(url) ?? buildDefaultInstagramPayload(url);
  }

  fetchProfile(username: string): Effect.Effect<unknown, unknown> {
    return attempt(() => this.readProfile(username));
  }

  private async readProfile(username: string): Promise<unknown> {
    if (this.options.fetchProfile) {
      return this.options.fetchProfile(username);
    }

    const normalizedUsername = username.trim().replace(/^@+/, "").toLowerCase();
    return (
      this.profilePayloadsByUsername.get(normalizedUsername) ?? {
        result: {
          id: "123456",
          username: normalizedUsername || "test-instagram-author",
          full_name: "Test Instagram Author",
          biography: "Test Instagram profile biography",
          is_private: false,
          profile_pic_url_hd: ONE_PIXEL_GIF_DATA_URL,
          edge_followed_by: {
            count: 1000,
          },
          edge_follow: {
            count: 100,
          },
        },
      }
    );
  }

  fetchRemoteAsset(
    sourceUrl: string,
  ): Effect.Effect<{ bytes: Uint8Array; contentType: string }, unknown> {
    return attempt(() => this.readRemoteAsset(sourceUrl));
  }

  private async readRemoteAsset(
    sourceUrl: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    if (this.options.fetchRemoteAsset) {
      return this.options.fetchRemoteAsset(sourceUrl);
    }

    const configuredAsset = this.remoteAssetsByUrl.get(sourceUrl);
    if (configuredAsset) {
      return configuredAsset;
    }

    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }
}
