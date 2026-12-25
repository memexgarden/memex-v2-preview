import type {
  createKindleClippingBookEnricher,
  createKindleClippingsToolLandingLogicDependencies,
  getBookMetadataForStorage,
  KindleClippingsToolLandingLogic,
} from "./ui/kindle-clippings-tool-landing-logic";

export type { LastManualImport } from "./storage/types";

/** The Kindle clippings tool logic, which only the import overlay uses. */
export type KindleClippingsToolModule = {
  createLandingLogicDependencies: typeof createKindleClippingsToolLandingLogicDependencies;
  LandingLogic: typeof KindleClippingsToolLandingLogic;
  createBookEnricher: typeof createKindleClippingBookEnricher;
  getBookMetadataForStorage: typeof getBookMetadataForStorage;
};
