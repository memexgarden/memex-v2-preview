import type { Effect } from "effect";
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
  readBody(ref: ContentBodyRef): Promise<string>;
  readBodyEffect(ref: ContentBodyRef): Effect.Effect<string, unknown>;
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
  hydrateBodiesEffect<T extends object>(
    target: T,
    options: ContentBodyHydrationOptions,
  ): Effect.Effect<T, unknown>;
  hydrateManyBodies<T extends object>(
    targets: T[],
    options: ContentBodyHydrationOptions,
  ): Effect.Effect<T[], unknown>;
}
