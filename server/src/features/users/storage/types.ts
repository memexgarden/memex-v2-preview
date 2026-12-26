import type { Effect } from "effect";

export interface UsersStorageInterface {
  hasUserImageAsset(path: string): Effect.Effect<boolean, unknown>;
  moveUserImageAsset(
    fromPath: string,
    toPath: string,
  ): Effect.Effect<void, unknown>;
  uploadUserImageAsset(params: {
    path: string;
    bytes: ArrayBuffer | Uint8Array;
    contentType: string;
  }): Effect.Effect<void, unknown>;
}
