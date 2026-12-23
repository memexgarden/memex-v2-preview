import { isPersistedContentEntityType } from "@app/common/features/page-interactions/types";
import type { SharedLibraryEntryContentType } from "@app/common/features/sharing/types";

export function normalizeSharedLibraryEntryContentType(
  contentType: string,
): SharedLibraryEntryContentType {
  if (isPersistedContentEntityType(contentType)) {
    return contentType;
  }

  throw new Error("Unsupported shared library entry content type");
}
