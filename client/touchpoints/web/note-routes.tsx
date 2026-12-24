import type { FC } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { NoteCardRouteContent } from "@/features/notes-list/ui/note-card-route-content";
import { AppSurfaceRoute } from "./app-surface-route";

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
              loadingFallback={<FullPageLoadingFallback />}
            />
          </div>
        </main>
      )}
    />
  );
};
