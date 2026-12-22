import type {
  XDeveloperCredentials,
  XDeveloperCredentialStatus,
} from "@app/common/features/twitter/x-developer-credentials";

export interface TwitterContentEntityRow {
  id: string;
  type: string;
  metadata: unknown;
  external_id: string | null;
  user_id: string | null;
}

export interface TwitterProfileContentEntityRow {
  id: string;
  type: string;
  metadata: unknown;
}

export interface TwitterStorageInterface {
  getTweetContentEntity(
    entityId: string,
  ): Promise<TwitterContentEntityRow | null>;
  getTweetMetadata(entityId: string): Promise<unknown | null>;
  getTwitterProfileContentEntity(
    entityId: string,
  ): Promise<TwitterProfileContentEntityRow | null>;
  getRecentTwitterMentionReplyTweetIds(
    limit: number,
  ): Promise<Array<string | null>>;
  hasImageAsset(objectPath: string): Promise<boolean>;
  uploadImageAsset(params: {
    objectPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
}

export interface XDeveloperCredentialStorageInterface {
  saveCredentials(params: {
    userId: string;
    credentials: XDeveloperCredentials;
  }): Promise<XDeveloperCredentialStatus>;
  getCredentialsForDispatch(userId: string): Promise<{
    status: XDeveloperCredentialStatus;
    credentials: XDeveloperCredentials | null;
  }>;
  getCredentialStatus(userId: string): Promise<XDeveloperCredentialStatus>;
  removeCredentials(userId: string): Promise<void>;
}
