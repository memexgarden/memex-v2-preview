import type {
  SharedResourceAccessMode,
  SharedResourceType,
  SharedSearchScopeDefinition,
} from "@app/common/features/sharing/types";
import type { SharedResourceRow } from "./sharing-helpers";

export function assertSupportedSharedResource(
  sharedResource: SharedResourceRow,
): asserts sharedResource is SharedResourceRow & {
  resource_type: SharedResourceType;
  access_mode: SharedResourceAccessMode;
} {
  if (
    sharedResource.resource_type !== "search_scope" &&
    sharedResource.resource_type !== "library_entry" &&
    sharedResource.resource_type !== "view"
  ) {
    throw new Error("Unsupported shared resource type");
  }
  if (
    sharedResource.access_mode !== "granted" &&
    sharedResource.access_mode !== "public_link" &&
    sharedResource.access_mode !== "public_link_contribute"
  ) {
    throw new Error("Unsupported shared resource access mode");
  }
}

export function assertSharedSearchResource(
  sharedResource: SharedResourceRow,
): asserts sharedResource is SharedResourceRow & {
  resource_type: "search_scope";
  access_mode: SharedResourceAccessMode;
  metadata: SharedSearchScopeDefinition;
} {
  if (sharedResource.resource_type !== "search_scope") {
    throw new Error("Unsupported shared resource type");
  }
}

export function assertSharedLibraryEntryResource(
  sharedResource: SharedResourceRow,
): asserts sharedResource is SharedResourceRow & {
  resource_type: "library_entry";
  access_mode: SharedResourceAccessMode;
  resource_id: string;
} {
  if (sharedResource.resource_type !== "library_entry") {
    throw new Error("Unsupported shared resource type");
  }

  if (typeof sharedResource.resource_id !== "string") {
    throw new Error("Shared library entry is missing its resource anchor");
  }
}

export function assertSharedViewResource(
  sharedResource: SharedResourceRow,
): asserts sharedResource is SharedResourceRow & {
  resource_type: "view";
  access_mode: SharedResourceAccessMode;
  view_id: string;
} {
  if (sharedResource.resource_type !== "view") {
    throw new Error("Unsupported shared resource type");
  }

  if (typeof sharedResource.view_id !== "string") {
    throw new Error("Shared view is missing its resource anchor");
  }
}
