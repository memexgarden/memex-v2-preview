import type { Content } from "@tiptap/react";
import type { NotesListSourceContext, NotesSidebarSection } from "../types";
import { type ExternalReferenceSearchRequest } from "../../editor/ui";
import type { NamedEntityAssociation } from "@app/common/features/named-entities/types";
import { type SearchLogicDependencies } from "@/ui-scripts/ui-capabilities";
import type { DashboardViewType } from "@/features/dashboard/utils/get-dashboard-view-state";
import type { NamedEntityFeedbackSubmitter } from "./named-entity-associations-panel";
export interface Props {
  title?: string;
  contentEntityId: string;
  headerVariant?: "default" | "sidebar";
  displayContext?: SearchLogicDependencies["displayContext"];
  dashboardViewType?: DashboardViewType;
  initialEditNoteId?: string;
  forceLoadRequestKey?: number;
  initialEditRequestKey?: number;
  initialNewNoteContent?: Content;
  initialNewNoteContentRequestKey?: number;
  canNavigateBack?: boolean;
  initialSidebarSection?: NotesSidebarSection;
  onNavigateBack?: () => void;
  sourceContext?: NotesListSourceContext;
  onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void;
  onOpenNestedNotes?: (
    contentEntityId: string,
    sourceContext?: NotesListSourceContext,
  ) => void;
  onReferenceSearchStateChange?: (
    request: ExternalReferenceSearchRequest | null,
  ) => void;
  namedEntityAssociations?: NamedEntityAssociation[];
  onSubmitNamedEntityFeedback?: NamedEntityFeedbackSubmitter;
  renderMode?: "default" | "single-note-card";
}

export interface NotesSidebarSurfaceProps {
  title?: string;
  contentEntityId: string;
  initialEditNoteId?: string;
  forceLoadRequestKey?: number;
  initialEditRequestKey?: number;
  initialNewNoteContent?: Content;
  initialNewNoteContentRequestKey?: number;
  canNavigateBack?: boolean;
  initialSidebarSection?: NotesSidebarSection;
  dashboardViewType?: DashboardViewType;
  onNavigateBack?: () => void;
  sourceContext?: NotesListSourceContext;
  onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void;
  onOpenNestedNotes?: (
    contentEntityId: string,
    sourceContext?: NotesListSourceContext,
  ) => void;
  onReferenceSearchStateChange?: (
    request: ExternalReferenceSearchRequest | null,
  ) => void;
}
