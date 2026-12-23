import { lazy, type FC, type ReactNode } from "react";
import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { lazyNotesList } from "@/features/core/live/ui/lazy-app-ui-modules";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { NoteCardRouteLogic } from "./note-card-route-logic";

const NotesList = lazy(() =>
  lazyNotesList.load().then((m) => ({
    default: m.NotesList,
  })),
);

export const NoteCardRouteContent: FC<{
  context: OptionsContextType;
  noteId: string;
  publicToken?: string;
  loadingFallback: ReactNode;
}> = ({ context, noteId, publicToken, loadingFallback }) => {
  const pageInteractions = context.bgModules.pageInteractions;
  const globalLogic = context.globalLogic;
  const { state: noteCardRouteState } = useLogic({
    LogicClass: NoteCardRouteLogic,
    deps: {
      noteId,
      publicToken,
      pageInteractions,
      errorHandling: context.bgModules.errorHandling,
    },
    inputs: {
      cacheEntities: (entities) =>
        globalLogic.addContentEntitiesToCache(entities),
    },
  });
  const { loadState, isUnavailable } = noteCardRouteState;
  if (loadState === "pristine" || loadState === "running") {
    return loadingFallback;
  }
  if (loadState === "error") {
    return (
      <MessagePanel
        title="Could not load this note"
        subtitle="Reload the page to try again."
      />
    );
  }
  if (isUnavailable) {
    return (
      <div
        role={"status"}
        className={cn("", "p-4 text-sm text-muted-foreground")}
      >
        This note is unavailable or private.
      </div>
    );
  }
  return (
    <NotesList
      contentEntityId={noteId}
      displayContext={"sidebar"}
      sourceContext={{
        publicNoteId: noteId,
        publicToken,
      }}
      renderMode={"single-note-card"}
    />
  );
};
