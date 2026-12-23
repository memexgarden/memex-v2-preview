import type {
  LibraryResourceSnapshot,
  ListLibraryResourcesInput,
  SetViewPublicInput,
  SetViewPublicOutput,
} from "@app/common/features/library-resources/types";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";

export type LibraryResourcesBackgroundEvent = {
  type: "libraryResourcesNoop";
};

export interface LibraryResourcesBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<LibraryResourcesBackgroundEvent> {
  listResources(
    input: ListLibraryResourcesInput,
  ): Promise<LibraryResourceSnapshot>;
  setViewPublic(input: SetViewPublicInput): Promise<SetViewPublicOutput>;
}

export interface LibraryResourcesBackgroundState {}
