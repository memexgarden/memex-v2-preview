import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { Effect } from "effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { TagPickerRenderSnapshot } from "../ui/tree-model";
import type {
  TagPickerLogicDependencies,
  TagPickerLogicProps,
  TagPickerLogicState,
} from "../ui/tag-picker-logic-types";

interface TagPickerMobileDragState {
  pointerId: number;
  sourceRowId: string;
  targetRowId?: string;
  handle: HTMLElement;
}

export interface TagPickerDragKeyHandlers {
  keyDown: (event: KeyboardEvent) => void;
  keyUp: (event: KeyboardEvent) => void;
}

export interface TagPickerMobilePointerHandlers {
  move: (event: PointerEvent) => void;
  up: (event: PointerEvent) => void;
  cancel: (event: PointerEvent) => void;
}

/**
 * Per-picker mutable values that are not render state: timers, request
 * counters, DOM elements and window listeners. `TagPickerLogic` owns one
 * instance and hands it to the operation functions.
 */
export interface TagPickerRuntime {
  dragOpenTimeout?: ReturnType<typeof setTimeout>;
  isTypedSearchScheduled: boolean;
  serverSearch: LatestRequest;
  latestServerTagSearchRequestId: number;
  pendingServerTagSearchTimeout: ReturnType<typeof setTimeout> | null;
  serverTagsOffset: number;
  loadMoreSentinelElement: HTMLDivElement | null;
  loadMoreIntersectionObserver: IntersectionObserver | null;
  searchElement: HTMLInputElement | null;
  tagListElement: HTMLDivElement | null;
  dragPreviewElement: HTMLDivElement | null;
  dragPreviewTitleElement: HTMLSpanElement | null;
  dragPreviewHintElement: HTMLSpanElement | null;
  mobileDragState: TagPickerMobileDragState | null;
  dragKeyHandlers?: TagPickerDragKeyHandlers;
  mobilePointerHandlers?: TagPickerMobilePointerHandlers;
}

/** The user writes of the picker. The writes of one kind run one after the other. */
export type TagPickerSaveName =
  "mutateTree" | "persist" | "assignTags" | "mutateFolder" | "savePreferences";

/**
 * What the operation functions of the tag picker receive from
 * `TagPickerLogic`: its services, its state access and its save queues. The Logic
 * keeps the state and the lifetime. The operations read and write through
 * these members only.
 */
export interface TagPickerOperationContext {
  readonly deps: TagPickerLogicDependencies;
  readonly runtime: TagPickerRuntime;
  getSignal: () => AbortSignal;
  getState: () => TagPickerLogicState;
  setState: (updates: Partial<TagPickerLogicState>) => void;
  getInputs: () => TagPickerLogicProps;
  getSnapshot: () => TagPickerRenderSnapshot;
  /**
   * Saves after the earlier writes of the same kind, also when the picker closes.
   * Gives nothing when another account signs in before the turn of this write.
   */
  saveInOrder: <A>(
    name: TagPickerSaveName,
    save: Effect.Effect<A, unknown>,
  ) => Effect.Effect<A | undefined, unknown>;
  executeTask: (
    name: TaskName<TagPickerLogicState>,
    task: () => Promise<void> | Effect.Effect<void, unknown>,
  ) => Promise<void>;
}

/** Fixes the context of an operation function, so that the Logic exposes it as a method. */
export function bindOp<Args extends unknown[], Result>(
  ctx: TagPickerOperationContext,
  operation: (ctx: TagPickerOperationContext, ...args: Args) => Result,
): (...args: Args) => Result {
  return (...args) => operation(ctx, ...args);
}

export function createTagPickerRuntime(
  getSignal: () => AbortSignal,
): TagPickerRuntime {
  return {
    isTypedSearchScheduled: false,
    serverSearch: new LatestRequest(getSignal),
    latestServerTagSearchRequestId: 0,
    pendingServerTagSearchTimeout: null,
    serverTagsOffset: 0,
    loadMoreSentinelElement: null,
    loadMoreIntersectionObserver: null,
    searchElement: null,
    tagListElement: null,
    dragPreviewElement: null,
    dragPreviewTitleElement: null,
    dragPreviewHintElement: null,
    mobileDragState: null,
  };
}
