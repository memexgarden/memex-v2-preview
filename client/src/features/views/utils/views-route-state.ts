import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ViewListItem } from "@app/common/features/views/types";
import type { SharedResourceAccessMode } from "@app/common/features/sharing/types";
import type { RuleExpression } from "@/features/core/ui/components/rules-designer/expression";
import type { GlobalUIReader } from "@/features/global-ui-state/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { ViewsReader, ViewsRouteOpenRequest } from "../types";

export interface ViewsRouteState {
  loadState: TaskState;
  loadError: string | null;
  deleteViewState: TaskState;
  deleteViewError: string | null;
  deleteSharedViewLinkState: TaskState;
  deleteSharedViewLinkError: string | null;
  sharingIdentityState: TaskState;
  sharingIdentityError: string | null;
  copySharedLinkState: TaskState;
  copySharedLinkError: string | null;
  views: ViewListItem[];
  isCreateModalOpen: boolean;
  createState: TaskState;
  createError: string | null;
  createInitialSnapshot: string | null;
  titleDraft: string;
  descriptionDraft: string;
  faviconDraft: string;
  rulesExpression: RuleExpression | null;
  /** The parse error of the rule text field, which blocks saving. */
  rulesTextError: string | null;
  editingViewId: string | null;
  deletingViewId: string | null;
  isShareModalOpen: boolean;
  sharingViewId: string | null;
  shareAccessMode: Extract<
    SharedResourceAccessMode,
    "public_link" | "public_link_contribute"
  >;
  shareUrl?: string;
  shareCreationState: TaskState;
  shareCreationError: string | null;
  isSharingViewPublic: boolean;
  sharePublicAccessState: TaskState;
  sharePublicAccessError: string | null;
  deletingSharedViewLinkId: string | null;
  copiedSharedViewLinkId: string | null;
  isShareDisplayNameGateOpen: boolean;
  faviconPickerTarget: HTMLElement | null;
}

export type ViewsRouteDependencies = Pick<
  ExtUIContextType,
  "services" | "bgModules" | "storage"
> & {
  globalReader: Pick<
    GlobalUIReader,
    "state" | "cachePublicUserProfiles" | "cachePublicUserProfile"
  > &
    Partial<Pick<GlobalUIReader, "hydrateCurrentUserPublicProfile">>;
  viewsReader: ViewsReader;
  events: Pick<ExtUIContextType["events"], "emitDetached">;
};

export interface ViewsRouteInputs {
  openRequest?: ViewsRouteOpenRequest | null;
  onOpenRequestHandled?: (request: ViewsRouteOpenRequest) => void;
}

/** The state of a views route before its first load. */
export function getInitialViewsRouteState(): ViewsRouteState {
  return {
    loadState: "pristine",
    loadError: null,
    deleteViewState: "pristine",
    deleteViewError: null,
    deleteSharedViewLinkState: "pristine",
    deleteSharedViewLinkError: null,
    sharingIdentityState: "pristine",
    sharingIdentityError: null,
    copySharedLinkState: "pristine",
    copySharedLinkError: null,
    views: [],
    isCreateModalOpen: false,
    createState: "pristine",
    createError: null,
    createInitialSnapshot: null,
    titleDraft: "",
    descriptionDraft: "",
    faviconDraft: "",
    rulesExpression: null,
    rulesTextError: null,
    editingViewId: null,
    deletingViewId: null,
    isShareModalOpen: false,
    sharingViewId: null,
    shareAccessMode: "public_link",
    shareUrl: undefined,
    shareCreationState: "pristine",
    shareCreationError: null,
    isSharingViewPublic: false,
    sharePublicAccessState: "pristine",
    sharePublicAccessError: null,
    deletingSharedViewLinkId: null,
    copiedSharedViewLinkId: null,
    isShareDisplayNameGateOpen: false,
    faviconPickerTarget: null,
  };
}
