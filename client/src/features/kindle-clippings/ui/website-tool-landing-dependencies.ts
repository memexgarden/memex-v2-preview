import type { KindleClippingBookMetadata } from "@app/common/features/kindle-clippings/types";
import type { KindleImportBackgroundRemoteInterface } from "@/features/kindle-import/logic/types";
import type { KindleClippingsToolBackgroundRemoteInterface } from "../logic/types";
import {
  createKindleClippingBookEnricher,
  createKindleClippingsToolLandingLogicDependencies,
  type KindleClippingsToolLandingLogicDependencies,
} from "./kindle-clippings-tool-landing-logic";

export function createWebsiteKindleClippingsToolLandingLogicDependencies(dependencies: {
  kindleImport: Pick<
    KindleImportBackgroundRemoteInterface,
    "enrichClippingBookMetadata"
  >;
  persistence: KindleClippingsToolBackgroundRemoteInterface;
  browserFile: Parameters<
    typeof createKindleClippingsToolLandingLogicDependencies
  >[0]["browserFile"];
}): KindleClippingsToolLandingLogicDependencies {
  const { kindleImport, ...landingDependencies } = dependencies;
  return {
    ...createKindleClippingsToolLandingLogicDependencies(landingDependencies),
    enrichBooks: createKindleClippingBookEnricher(
      async (books): Promise<KindleClippingBookMetadata[]> =>
        (
          await kindleImport.enrichClippingBookMetadata({
            books,
          })
        ).books,
    ),
  };
}
