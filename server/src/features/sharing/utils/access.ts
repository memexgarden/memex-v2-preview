import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { buildSharedSearchInput } from "./shared-search-definition";
import {
  ensurePublicSharedGrantForToken,
  isContentIdWithinSharedLibraryEntryReadScope,
  resolvePublicSharedAccessContext,
} from "./sharing-utils";
import type { SharingAccessWorkflow } from "../types";

/** The Promise contract of the access checks for the content and search operations. */
export function createSharingAccessWorkflow(): SharingAccessWorkflow {
  return {
    buildSharedSearchInput,
    ensurePublicSharedGrantForToken: (params) =>
      runBoundaryEffect(ensurePublicSharedGrantForToken(params)),
    isContentIdWithinSharedLibraryEntryReadScope: (params) =>
      runBoundaryEffect(isContentIdWithinSharedLibraryEntryReadScope(params)),
    resolvePublicSharedAccessContext: (params) =>
      runBoundaryEffect(resolvePublicSharedAccessContext(params)),
  };
}
