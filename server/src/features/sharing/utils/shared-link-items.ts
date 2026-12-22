import { isPersistedContentEntityType } from "@app/common/features/page-interactions/types";
import type {
  ListSharedLibraryEntryLinksInput,
  SharedLibraryEntryLinkListItem,
} from "@app/common/features/sharing/types";
import type { SharedResourceRow } from "./sharing-helpers";

type ShareableContentEntity = {
  id: string;
  content_type: string;
};

export function toLibraryLinkItem(params: {
  sharedResource: SharedResourceRow;
  libraryEntryId: string;
  contentEntity: {
    id: string;
    content_type: string;
  };
}): SharedLibraryEntryLinkListItem {
  const contentType = params.contentEntity.content_type;
  if (!isPersistedContentEntityType(contentType)) {
    throw new Error("Content entity type is not shareable");
  }

  if (!params.sharedResource.public_token) {
    throw new Error("The shared viewer link was not returned");
  }

  return {
    sharedResourceId: params.sharedResource.id,
    accessMode: params.sharedResource.access_mode,
    title: params.sharedResource.title ?? undefined,
    description: params.sharedResource.description ?? undefined,
    libraryEntryId: params.libraryEntryId,
    contentId: params.contentEntity.id,
    contentType,
    createdAt: params.sharedResource.created_at,
    publicToken: params.sharedResource.public_token,
  };
}

export function toListedLibraryLinkItem(params: {
  input: ListSharedLibraryEntryLinksInput;
  resource: SharedResourceRow;
  libraryEntryId: string;
  contentEntity: ShareableContentEntity;
}): SharedLibraryEntryLinkListItem | null {
  if (
    typeof params.resource.public_token !== "string" ||
    typeof params.resource.resource_id !== "string"
  ) {
    return null;
  }

  const contentType = params.contentEntity.content_type;
  if (!isPersistedContentEntityType(contentType)) {
    return null;
  }
  if (
    params.input.contentType != null &&
    params.input.contentType !== contentType
  ) {
    return null;
  }
  if (
    params.input.accessMode != null &&
    params.input.accessMode !== params.resource.access_mode
  ) {
    return null;
  }

  return {
    sharedResourceId: params.resource.id,
    accessMode: params.resource.access_mode,
    title: params.resource.title ?? undefined,
    description: params.resource.description ?? undefined,
    libraryEntryId: params.libraryEntryId,
    contentId: params.contentEntity.id,
    contentType,
    createdAt: params.resource.created_at,
    publicToken: params.resource.public_token,
  };
}
