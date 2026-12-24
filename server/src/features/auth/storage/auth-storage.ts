import { Effect } from "effect";
import type { TablesInsert } from "@app/common/features/core/database/database.types";
import type { BackendDatabaseClient } from "../../core/database/database";
import { attempt } from "../../core/utils/attempt";
import type {
  AuthUserInitializationProfile,
  AuthStorageInterface,
} from "./types";

export class AuthStorage implements AuthStorageInterface {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      uploadObject: (params: {
        bucket: string;
        path: string;
        body: Uint8Array;
        contentType: string;
        upsert: boolean;
      }) => Promise<{ error: Error | null }>;
    },
  ) {}

  uploadSignupAvatar(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { error } = yield* attempt(() =>
        this.deps.uploadObject({
          bucket: "images",
          path: params.assetPath,
          body: params.bytes,
          contentType: params.contentType,
          upsert: true,
        }),
      );
      if (error) return yield* Effect.fail(error);
    });
  }

  createDefaultTagPickerStructure(params: {
    tags: TablesInsert<"user_tags">[];
    folders: TablesInsert<"user_folders">[];
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { error: tagsError } = yield* attempt(() =>
        this.deps.db.from("user_tags").insert(params.tags),
      );
      if (tagsError) return yield* Effect.fail(tagsError);

      const { error: foldersError } = yield* attempt(() =>
        this.deps.db.from("user_folders").insert(params.folders),
      );
      if (foldersError) return yield* Effect.fail(foldersError);
    });
  }

  getUserInitializationProfile(
    userId: string,
  ): Effect.Effect<AuthUserInitializationProfile | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* attempt(() =>
        this.deps.db
          .from("user_profiles")
          .select("email,entitlements,picture,featurebase_jwt_token")
          .eq("id", userId)
          .maybeSingle(),
      );
      if (error) return yield* Effect.fail(error);
      return data;
    });
  }
}
