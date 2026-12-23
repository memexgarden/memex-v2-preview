export interface LinkedInStorageInterface {
  getContentEntity(entityId: string): Promise<LinkedInContentRow | null>;
}

export interface LinkedInContentRow {
  id: string;
  type: string;
  metadata: unknown;
}
