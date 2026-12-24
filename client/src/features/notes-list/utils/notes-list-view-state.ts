import type { TaskState } from "@app/common/features/core/logic/logic";
import type { NamedEntityAssociation } from "@app/common/features/named-entities/types";
import type {
  SharedLibraryEntryLinkListItem,
  SharedLibraryEntryLinkPermission,
  SharedResourceGrantListItem,
} from "@app/common/features/sharing/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ExternalReferenceSearchRequest } from "@/features/editor/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { NotesSidebarSection } from "../types";

type NamedEntityAssociationsSearch = Pick<
  ExtUIContextType["bgModules"]["search"],
  "enrichSearchResultsRelatedContent"
>;
type NamedEntityAssociationsResult = Parameters<
  ExtUIContextType["bgModules"]["search"]["enrichSearchResultsRelatedContent"]
>[0]["results"][number];

export interface NotesShareInputs {
  /** The notes can be shared while their section shows. */
  canShareNotes: boolean;
  globalContentEntityId: string | null | undefined;
  resolvedContentEntity: ContentEntity | undefined;
  refreshSharedNoteSourcesForCurrentContent: () => Promise<unknown>;
  updateSharedNoteSourceTitle: (
    sharedResourceId: string,
    title: string | undefined,
  ) => void;
}

export interface NotesListViewLogicProps {
  initialNewNoteContentPresent: boolean;
  initialSidebarSection?: NotesSidebarSection;
  dashboardViewType?: string;
  browserWindow: Window | null;
  contentEntityId: string;
  initialNewNoteContent?: unknown;
  initialNewNoteContentRequestKey?: number;
  resolvedContentEntityId: string;
  resolvedContentEntity?: NamedEntityAssociationsResult;
  canUseNamedEntityIndexing: boolean;
  providedNamedEntityAssociations?: unknown;
  namedEntityAssociationsSearch: NamedEntityAssociationsSearch;
  hasAuthSession?: boolean | null;
  currentUserId?: string;
  currentUserName?: string | null;
  currentUserPublicProfileLoadState?: string;
  currentUserPublicProfileName?: string | null;
  onReferenceSearchStateChange?: (
    request: ExternalReferenceSearchRequest | null,
  ) => void;
  shouldShowNamedEntitiesOption: boolean;
  share: NotesShareInputs;
}

export interface NotesListViewLogicState {
  shareState: "idle" | "running" | "success" | "error";
  shareError: string | null;
  isShareDropdownOpen: boolean;
  shareLink: SharedLibraryEntryLinkListItem | null;
  shareGrants: SharedResourceGrantListItem[];
  isShareInviteCopied: boolean;
  isShareInviteRoleMenuOpen: boolean;
  shareInviteRoleButtonElement: HTMLButtonElement | null;
  sourceDropdownButtonElement: HTMLButtonElement | null;
  exportButtonElement: HTMLButtonElement | null;
  shareButtonElement: HTMLButtonElement | null;
  isSharePermissionSaving: boolean;
  isShareDisplayNameGateOpen: boolean;
  sharePermission: SharedLibraryEntryLinkPermission;
  shareTitleInput: string;
  isShareTitleSaving: boolean;
  removingGrantUserId: string | null;
  isAnonymousDisplayNameGateOpen: boolean;
  hasNewNoteComposerActivated: boolean;
  isNewNoteEditorInitialDisplayReady: boolean;
  expandedNewlySavedNoteIds: string[];
  referenceSearchRequest: ExternalReferenceSearchRequest | null;
  selectedSidebarSection: NotesSidebarSection;
  loadedNamedEntityAssociationsByContentId: Record<
    string,
    NamedEntityAssociation[]
  >;
  /** Named entities load only when the Entities tab opens. */
  namedEntityAssociationsLoadState: TaskState;
  namedEntityAssociationsLoadError: string | null;
  notesRenderModelReadyKey: string | null;
  lastRevealedNotesSourceLoadIntentKey: string | null;
  useCompactHeaderActions: boolean;
}

/** The share state of an account that did not open the share dropdown yet. */
export const initialNotesShareState = {
  shareState: "idle",
  shareError: null,
  isShareDropdownOpen: false,
  shareLink: null,
  shareGrants: [],
  isShareInviteCopied: false,
  isShareInviteRoleMenuOpen: false,
  isSharePermissionSaving: false,
  isShareDisplayNameGateOpen: false,
  sharePermission: "read",
  shareTitleInput: "",
  isShareTitleSaving: false,
  removingGrantUserId: null,
} satisfies Partial<NotesListViewLogicState>;

/** The state of a new notes list view for its first inputs. */
export function getInitialNotesListViewState(params: {
  inputs: Pick<
    NotesListViewLogicProps,
    | "initialNewNoteContentPresent"
    | "initialSidebarSection"
    | "dashboardViewType"
  >;
  /** Whether commands wait for the new-note editor, such as an Ask AI insert. */
  hasPendingNewNoteEditorCommands: boolean;
}): NotesListViewLogicState {
  const { inputs, hasPendingNewNoteEditorCommands } = params;
  return {
    ...initialNotesShareState,
    shareInviteRoleButtonElement: null,
    sourceDropdownButtonElement: null,
    exportButtonElement: null,
    shareButtonElement: null,
    isAnonymousDisplayNameGateOpen: false,
    hasNewNoteComposerActivated:
      inputs.initialNewNoteContentPresent || hasPendingNewNoteEditorCommands,
    isNewNoteEditorInitialDisplayReady: !hasPendingNewNoteEditorCommands,
    expandedNewlySavedNoteIds: [],
    referenceSearchRequest: null,
    selectedSidebarSection: inputs.initialSidebarSection ?? "notes",
    loadedNamedEntityAssociationsByContentId: {},
    namedEntityAssociationsLoadState: "pristine",
    namedEntityAssociationsLoadError: null,
    notesRenderModelReadyKey: null,
    lastRevealedNotesSourceLoadIntentKey: null,
    useCompactHeaderActions: inputs.dashboardViewType === "mobilePhone",
  };
}
