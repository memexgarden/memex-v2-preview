export interface TiktokStorageInterface {
  getContentEntity(entityId: string): Promise<TiktokContentEntityRow | null>;
  uploadImageAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
}

export interface TiktokContentEntityRow {
  id: string;
  type: string;
  external_id: string | null;
  metadata: unknown;
  user_id?: string | null;
}
