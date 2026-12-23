export type NotesSourceSelection =
  | {
      type: "my";
    }
  | {
      type: "sharedResource";
      sharedResourceId: string;
    };

export interface NotesListSourceContext {
  publicNoteId?: string;
  publicToken?: string;
  sharedResourceId?: string;
  authorUserIds?: string[];
}

export type NotesSidebarSection = "notes" | "namedEntities";

export type AnnotationRelatedAnnotationsFilter = "replies" | "quotes";

export const DEFAULT_NOTES_EDITOR_ID = "notes-list-new";

export type {
  Props as NotesListProps,
  NotesSidebarSurfaceProps,
} from "./ui/notes-list-props";
