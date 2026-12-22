import { buildSharedSearchInput } from "./shared-search-definition";
import {
  ensurePublicSharedGrantForToken,
  isContentIdWithinSharedLibraryEntryReadScope,
  resolvePublicSharedAccessContext,
} from "./sharing-utils";

export interface SharingAccessWorkflow {
  buildSharedSearchInput: typeof buildSharedSearchInput;
  ensurePublicSharedGrantForToken: typeof ensurePublicSharedGrantForToken;
  isContentIdWithinSharedLibraryEntryReadScope: typeof isContentIdWithinSharedLibraryEntryReadScope;
  resolvePublicSharedAccessContext: typeof resolvePublicSharedAccessContext;
}

export function createSharingAccessWorkflow(): SharingAccessWorkflow {
  return {
    buildSharedSearchInput,
    ensurePublicSharedGrantForToken,
    isContentIdWithinSharedLibraryEntryReadScope,
    resolvePublicSharedAccessContext,
  };
}
