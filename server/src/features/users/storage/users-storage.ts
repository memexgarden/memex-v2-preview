import { Effect } from "effect";
import type { UsersStorageInterface } from "./types";

/** The object store of the user images. */
export interface UserImageObjectStore {
  downloadObject: (params: {
    bucket: string;
    path: string;
  }) => Promise<{ data: unknown; error: (Error & { code?: string }) | null }>;
  moveObject: (params: {
    bucket: string;
    fromPath: string;
    toPath: string;
  }) => Promise<{ error: Error | null }>;
  uploadObject: (params: {
    bucket: string;
    path: string;
    body: ArrayBuffer | Uint8Array;
    contentType: string;
    upsert: boolean;
  }) => Promise<{ error: Error | null }>;
}

/** The object store reports a failure in its answer and cannot be cancelled. */
const attempt = <Answer extends { error: (Error & { code?: string }) | null }>(
  run: () => Promise<Answer>,
  isExpected: (error: Error & { code?: string }) => boolean = () => false,
): Effect.Effect<Answer, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error }).pipe(
    Effect.flatMap((answer) =>
      answer.error && !isExpected(answer.error)
        ? Effect.fail(answer.error)
        : Effect.succeed(answer),
    ),
  );

export class UsersStorage implements UsersStorageInterface {
  constructor(private readonly deps: UserImageObjectStore) {}

  hasUserImageAsset(path: string): Effect.Effect<boolean, unknown> {
    return attempt(
      () => this.deps.downloadObject({ bucket: "images", path }),
      (error) => error.code === "NoSuchKey",
    ).pipe(Effect.map(({ data }) => data != null));
  }

  moveUserImageAsset(
    fromPath: string,
    toPath: string,
  ): Effect.Effect<void, unknown> {
    return attempt(() =>
      this.deps.moveObject({ bucket: "images", fromPath, toPath }),
    ).pipe(Effect.asVoid);
  }

  uploadUserImageAsset(params: {
    path: string;
    bytes: ArrayBuffer | Uint8Array;
    contentType: string;
  }): Effect.Effect<void, unknown> {
    return attempt(() =>
      this.deps.uploadObject({
        bucket: "images",
        path: params.path,
        body: params.bytes,
        contentType: params.contentType,
        upsert: true,
      }),
    ).pipe(Effect.asVoid);
  }
}
