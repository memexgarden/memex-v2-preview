import type { Effect } from "effect";
import type {
  Logic,
  LogicInputs,
  TaskName,
} from "@app/common/features/core/logic/logic";
import type { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog";
import type { SearchFilterFoldingPlugin } from "./search-filter-folding-plugin";
import type { SearchPerformanceTracker } from "./search-performance-tracker";
import type {
  SearchLogicEvents,
  SearchLogicIdentityDependencies,
  SearchLogicProps,
  SearchLogicState,
} from "./search-logic-types";

export type SearchLogicDeps = SearchLogicIdentityDependencies & {
  initialInputs: SearchLogicProps;
};

export type SearchLogicPlugins = {
  confirmation: ConfirmationDialogPlugin;
  filterFolding: SearchFilterFoldingPlugin;
};

type SearchLogicBase = Logic<
  SearchLogicDeps,
  SearchLogicState,
  SearchLogicEvents,
  SearchLogicPlugins
>;
type Unsubscribe = ReturnType<SearchLogicBase["subscribe"]>;
/** The same shape as `EventListener` of the event emitter. */
type Listener<Event> = (event: Event) => void | Promise<void>;

/**
 * The parts of the SearchLogic that its modules use. The Logic owns the state,
 * the signal and the inputs; each module picks only the parts it calls.
 */
export interface SearchLogicCore {
  readonly deps: SearchLogicDeps;
  readonly events: SearchLogicBase["events"];
  readonly plugins: Readonly<SearchLogicPlugins>;
  readonly searchPerformance: SearchPerformanceTracker;
  getState(): Readonly<SearchLogicState>;
  setState(updates: Partial<SearchLogicState>): void;
  /** The signal of the current run. A restart replaces it. */
  getSignal(): AbortSignal;
  getInputs(): LogicInputs<SearchLogicDeps>;
  executeTask<E>(
    name: TaskName<SearchLogicState>,
    task: () => Promise<void> | Effect.Effect<void, E>,
  ): Promise<void>;
  listen<OtherEvent>(
    emitter: { listen(listener: Listener<OtherEvent>): Unsubscribe },
    listener: Listener<OtherEvent>,
  ): Unsubscribe;
  registerCleanup(cleanup: Unsubscribe): Unsubscribe;
  subscribe(listener: () => void): Unsubscribe;
}
