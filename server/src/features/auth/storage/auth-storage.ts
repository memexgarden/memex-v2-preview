import type { Tables, TablesInsert } from "@app/common/storage/database.types";
import type { BackendDatabaseClient } from "../../core/database/database";

export type AuthUserInitializationProfile = Pick<
  Tables<"user_profiles">,
  "email" | "entitlements" | "picture" | "featurebase_jwt_token"
>;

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

  async uploadSignupAvatar(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void> {
    const { error } = await this.deps.uploadObject({
      bucket: "images",
      path: params.assetPath,
      body: params.bytes,
      contentType: params.contentType,
      upsert: true,
    });

    if (error) {
      throw error;
    }
  }

  async createDefaultTagPickerStructure(params: {
    tags: TablesInsert<"user_tags">[];
    folders: TablesInsert<"user_folders">[];
  }): Promise<void> {
    const { error: tagsError } = await this.deps.db
      .from("user_tags")
      .insert(params.tags);
    if (tagsError) {
      throw tagsError;
    }

    const { error: foldersError } = await this.deps.db
      .from("user_folders")
      .insert(params.folders);
    if (foldersError) {
      throw foldersError;
    }
  }

  async getUserInitializationProfile(
    userId: string,
  ): Promise<AuthUserInitializationProfile | null> {
    const { data, error } = await this.deps.db
      .from("user_profiles")
      .select("email,entitlements,picture,featurebase_jwt_token")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      throw error;
    }
    return data;
  }
}
