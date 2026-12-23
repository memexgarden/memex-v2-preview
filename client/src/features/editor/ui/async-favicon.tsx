import { type FC } from "react";
import { flexCenter } from "./node-class-names";
import { useResolvedImageCandidateWithBgModules } from "@/features/core/live/ui/ui-capabilities";
import { getFaviconByUrl } from "@/features/core/utils/favicon";
import { useMemexEditorRuntime } from "./reference-pill-entities";

export const AsyncFavicon: FC<{
  url?: string | null;
}> = ({ url }) => {
  const { bgModules, services } = useMemexEditorRuntime();
  const faviconUrl = getFaviconByUrl(url, services.runtimeConfig);
  const { resolvedSrc, status } = useResolvedImageCandidateWithBgModules(
    faviconUrl,
    bgModules,
  );
  if (!url) {
    return (
      <div className={`memex-reference-favicon size-4 shrink-0 ${flexCenter}`}>
        <>
          <span>🔗</span>
        </>
      </div>
    );
  }
  // The favicon keeps its slot empty while it loads: the notes list already
  // shows the one loading state.
  if (status === "loading") {
    return (
      <div
        className={`memex-reference-favicon size-4 shrink-0 ${flexCenter}`}
      />
    );
  }
  if (resolvedSrc) {
    return (
      <img
        src={resolvedSrc}
        alt={""}
        className={"memex-reference-favicon size-4 mr-1 shrink-0"}
      />
    );
  }
  return (
    <div className={`memex-reference-favicon size-4 shrink-0 ${flexCenter}`}>
      <>
        <span>🔗</span>
      </>
    </div>
  );
};
