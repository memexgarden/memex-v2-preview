import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";
import type { KindleClippingsToolLandingLogicDependencies } from "./kindle-clippings-tool-landing-logic";

export function createKindleClippingsToolLandingLogicDependencies({
  browserFile,
  ...dependencies
}: Partial<
  Pick<
    KindleClippingsToolLandingLogicDependencies,
    "persistence" | "persistImportState"
  >
> & {
  browserFile: Pick<
    BrowserFileServiceInterface,
    "createObjectUrl" | "triggerDownload" | "revokeObjectUrl"
  >;
}): KindleClippingsToolLandingLogicDependencies {
  return {
    ...dependencies,
    downloadText: ({ text, filename, contentType }) => {
      const objectUrl = browserFile.createObjectUrl(
        new Blob([text], { type: contentType }),
      );
      browserFile.triggerDownload({ objectUrl, filename, detached: true });
      browserFile.revokeObjectUrl(objectUrl);
    },
  };
}
