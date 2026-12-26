import type { Effect } from "effect";
import type {
  SharedLibraryEntryLinkListItem,
  SharedSearchLinkListItem,
  SharedSearchScopeDefinition,
} from "@app/common/features/sharing/types";

export function buildSharedNotesReferenceKey(params: {
  sharedResourceId: string;
  contentId: string;
}): string {
  return `shared:${params.sharedResourceId}:${params.contentId}`;
}

export function buildInvitePath(key: string): string {
  return `/invite?key=${encodeURIComponent(key)}`;
}

type ShareCreationState = "idle" | "running" | "success" | "error";

export interface SearchShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateLink: () => void;
  onCopyLink: () => void;
  title: string;
  description: string;
  onTitleChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  definition: SharedSearchScopeDefinition;
  canCreateLink: boolean;
  hasEquivalentPublicLink: boolean;
  shareUrl?: string;
  creationState: ShareCreationState;
  errorMessage?: string | null;
  existingLinks: SharedSearchLinkListItem[];
  existingLinksLoadState: "running" | "success" | "error";
  existingLinksError?: string | null;
  deletingSharedResourceId?: string | null;
  buildExistingLinkUrl: (link: SharedSearchLinkListItem) => string;
  onCopyExistingLink: (link: SharedSearchLinkListItem) => void;
  onDeleteExistingLink: (link: SharedSearchLinkListItem) => void;
  onUpdateExistingLink: (params: {
    link: SharedSearchLinkListItem;
    title?: string;
    description?: string;
    /** If the window that started the save still shows its failure. */
    isShownInline: () => boolean;
  }) => Effect.Effect<void, unknown>;
}

export interface ChatThreadShareDropdownContentProps {
  canCreateLink: boolean;
  shareUrl?: string;
  creationState: ShareCreationState;
  errorMessage?: string | null;
  existingLink?: SharedLibraryEntryLinkListItem | null;
  existingLinksLoadState: "running" | "success" | "error";
  existingLinksError?: string | null;
  buildExistingLinkUrl: (link: SharedLibraryEntryLinkListItem) => string;
  onCopyLink: () => void;
}
