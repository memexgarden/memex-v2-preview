export interface BookStorageInterface {
  findBookContentIdByAliasKeys(
    aliasKeys: readonly string[],
  ): Promise<string | null>;
  getBookContentEntity(
    contentEntityId: string,
  ): Promise<BookContentEntityRow | null>;
  findBookByExternalId(params: {
    externalId: string;
    excludeContentEntityId: string;
  }): Promise<BookContentEntityRow | null>;
  uploadBookCover(params: {
    storagePath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
  updateBookExternalId(params: {
    contentEntityId: string;
    externalId: string;
  }): Promise<void>;
  upsertBookIdentityAliases(
    aliases: readonly BookIdentityAliasInput[],
  ): Promise<void>;
}

export type BookContentEntityRow = {
  id: string;
  type: string;
  external_id: string | null;
  metadata: unknown;
};

export type BookIdentityAliasInput = {
  aliasKey: string;
  bookContentId: string;
  aliasSource: BookIdentityAliasSource;
  confidence?: BookIdentityAliasConfidence;
  metadata?: Record<string, unknown>;
};

export type BookIdentityAliasSource = "isbn" | "google_books" | "kindle";

export type BookIdentityAliasConfidence = "high" | "medium" | "low";
