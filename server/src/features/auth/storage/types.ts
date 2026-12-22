import type {
  TablesInsert,
  Tables,
} from "@app/common/features/core/database/database.types";

export interface AuthStorageInterface {
  uploadSignupAvatar(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
  createDefaultTagPickerStructure(params: {
    tags: TablesInsert<"user_tags">[];
    folders: TablesInsert<"user_folders">[];
  }): Promise<void>;
  getUserInitializationProfile(
    userId: string,
  ): Promise<AuthUserInitializationProfile | null>;
}

export type AuthUserInitializationProfile = Pick<
  Tables<"user_profiles">,
  "email" | "entitlements" | "picture" | "featurebase_jwt_token"
>;
