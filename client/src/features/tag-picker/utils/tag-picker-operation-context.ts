import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { Effect } from "effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { TaskQueue } from "@/features/core/utils/tasks";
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

export interface TagPickerQueues {
  /** Queue ONLY for tree structure mutations (move, reorder, create in folder, rename, delete). */
  treeMutation: {
    run: <Result>(task: () => Promise<Result>) => Promise<Result>;
  };
  persistence: {
    run: <Result>(task: () => Promise<Result>) => Promise<Result>;
  };
  assignment: TaskQueue;
  folderMutation: TaskQueue;
  preferencesSave: TaskQueue;
}

/**
 * What the operation functions of the tag picker receive from
 * `TagPickerLogic`: its services, its state access and its queues. The Logic
 * keeps the state and the lifetime. The operations read and write through
 * these members only.
 */
export interface TagPickerOperationContext {
  readonly deps: TagPickerLogicDependencies;
  readonly runtime: TagPickerRuntime;
  readonly queues: TagPickerQueues;
  getSignal: () => AbortSignal;
  getState: () => TagPickerLogicState;
  setState: (updates: Partial<TagPickerLogicState>) => void;
  getInputs: () => TagPickerLogicProps;
  getSnapshot: () => TagPickerRenderSnapshot;
  runQueuedTask: <Result>(
    queue: TaskQueue,
    name: TaskName<TagPickerLogicState>,
    task: () => Promise<Result>,
  ) => Promise<Result>;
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
