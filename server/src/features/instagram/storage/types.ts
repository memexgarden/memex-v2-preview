export interface InstagramStorageInterface {
  getContentEntity(entityId: string): Promise<InstagramContentRow | null>;
  uploadImageAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
}

export interface InstagramContentRow {
  id: string;
  type: string;
  external_id: string | null;
  metadata: unknown;
  user_id?: string | null;
}
