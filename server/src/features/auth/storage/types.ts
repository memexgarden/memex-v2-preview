import type { Effect } from "effect";
import type {
  TablesInsert,
  Tables,
} from "@app/common/features/core/database/database.types";

export interface AuthStorageInterface {
  uploadSignupAvatar(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Effect.Effect<void, unknown>;
  createDefaultTagPickerStructure(params: {
    tags: TablesInsert<"user_tags">[];
    folders: TablesInsert<"user_folders">[];
  }): Effect.Effect<void, unknown>;
  getUserInitializationProfile(
    userId: string,
  ): Effect.Effect<AuthUserInitializationProfile | null, unknown>;
}

export type AuthUserInitializationProfile = Pick<
  Tables<"user_profiles">,
  "email" | "entitlements" | "picture" | "featurebase_jwt_token"
>;
