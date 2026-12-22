export interface FacebookStorageInterface {
  getContentEntity(entityId: string): Promise<FacebookContentRow | null>;
  uploadImageAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
}

export interface FacebookContentRow {
  id: string;
  type: string;
  metadata: unknown;
  user_id?: string | null;
}
