import { buildSharedSearchInput } from "./shared-search-definition";
import {
  ensurePublicSharedGrantForToken,
  isContentIdWithinSharedLibraryEntryReadScope,
  resolvePublicSharedAccessContext,
} from "./sharing-utils";
import type { SharingAccessWorkflow } from "../types";

export function createSharingAccessWorkflow(): SharingAccessWorkflow {
  return {
    buildSharedSearchInput,
    ensurePublicSharedGrantForToken,
    isContentIdWithinSharedLibraryEntryReadScope,
    resolvePublicSharedAccessContext,
  };
}
