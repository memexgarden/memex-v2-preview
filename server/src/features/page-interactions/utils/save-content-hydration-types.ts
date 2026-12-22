import type {
  ContentEntity,
  SaveContentInputInternal,
  SaveContentOutput,
} from "./save-content-entity-shared";

/** Saves a content item that another content item refers to. */
export type SaveReferencedContent = (
  payload: SaveContentInputInternal,
) => Promise<SaveContentOutput>;

/** What a type specific fetch changes in the save. */
export type SaveContentHydration = {
  entityData: Partial<ContentEntity>;
  contentType?: string;
  /** Replaces the saved references as the fetched content of the reply. */
  fetchedEntities?: ContentEntity[];
  /** Metadata that the stored content takes over after the save. */
  metadataToRefresh?: Partial<ContentEntity>;
  /** The quoted post saves alongside this one; the reply includes it. */
  pendingQuotedTweetSave?: Promise<SaveContentOutput> | null;
};

/** The input of a type specific fetch. It returns null when it changes nothing. */
export type SaveContentHydrationInput = {
  payload: SaveContentInputInternal;
  contentType: string;
  entityData: Partial<ContentEntity>;
  externalId: SaveContentInputInternal["data"]["external_id"];
  existingEntity: ContentEntity | null;
  authUserId: string;
  /** Saves a quoted post or another content item through the save flow. */
  saveReferencedContent: SaveReferencedContent;
};
