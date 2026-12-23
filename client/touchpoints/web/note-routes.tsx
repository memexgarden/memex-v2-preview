import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import { lazy, type FC } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { lazyNotesList } from "@/features/core/live/ui/lazy-app-ui-modules";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { useLogic } from "@/features/core/logic/use-logic";
import { NoteCardRouteLogic } from "./website-entry-logic";
import { AppSurfaceRoute } from "./app-surface-route";

const NotesList = lazy(() =>
  lazyNotesList.load().then((m) => ({
    default: m.NotesList,
  })),
);
const NoteCardRouteContent: FC<{
  context: OptionsContextType;
  noteId: string;
  publicToken?: string;
}> = ({ context, noteId, publicToken }) => {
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
    return <FullPageLoadingFallback />;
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
export const NoteRoute: FC = () => {
  const { noteId } = useParams<{
    noteId: string;
  }>();
  const location = useLocation();
  const normalizedNoteId = noteId?.trim();
  if (!normalizedNoteId) {
    return <Navigate to={"/dashboard"} replace={true} />;
  }
  const searchParams = new URLSearchParams(location.search);
  const key = searchParams.get("key")?.trim();
  const isEmbedded = (() => {
    if (typeof window === "undefined") {
      return false;
    }
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  if (searchParams.get("view") === "reader" || !isEmbedded) {
    return (
      <Navigate
        to={buildSharedReadPath({
          contentId: normalizedNoteId,
          inviteToken: key || undefined,
        })}
        replace={true}
      />
    );
  }
  return (
    <AppSurfaceRoute
      title={"Memex Note"}
      setupOptions={{
        deferAuthBootstrap: true,
        skipAuthBootGate: true,
      }}
      render={({ context }) => (
        <main
          className={cn(
            "",
            "flex h-dvh min-h-0 w-full overflow-x-hidden overflow-y-auto overscroll-contain",
          )}
        >
          <div className={cn("", "min-h-dvh min-w-0 w-full")}>
            <NoteCardRouteContent
              context={context}
              noteId={normalizedNoteId}
              publicToken={key || undefined}
            />
          </div>
        </main>
      )}
    />
  );
};
