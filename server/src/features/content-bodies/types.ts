import type {
  ContentBodyHydrationOptions,
  ContentBodyRef,
} from "@app/common/features/content-bodies/types";
import type { ContentBodiesLogic } from "./logic/content-bodies-logic";

export type ContentBodiesWorkflow = Pick<
  ContentBodiesLogic,
  "offloadMetadataBodies"
>;

/** Stored page bodies. Another feature selects the methods that it uses. */
export interface ContentBodyStorageInterface {
  readBody(ref: ContentBodyRef, signal?: AbortSignal): Promise<string>;
  removeBodies(paths: string[]): Promise<void>;
  offloadMetadataBodies<T extends object>(
    contentEntityId: string,
    metadata: T,
  ): Promise<T>;
  hydrateBodies<T extends object>(
    target: T,
    options: ContentBodyHydrationOptions,
    signal?: AbortSignal,
  ): Promise<T>;
  hydrateManyBodies<T extends object>(
    targets: T[],
    options: ContentBodyHydrationOptions,
    signal?: AbortSignal,
  ): Promise<T[]>;
}
