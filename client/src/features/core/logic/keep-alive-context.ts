import { createContext } from "react";

/**
 * The route that `KeepAliveOutlet` keeps around a component. `useLogic` reads
 * it to hold the cleanup of a hidden route back until the outlet drops it.
 */
export interface KeepAliveScope {
  readonly state: { hidden: boolean };
  /** True after the outlet dropped the route. */
  readonly isDropped: boolean;
  /**
   * Runs `cleanup` when the outlet drops the route, or at once when it has
   * dropped it. Gives a function that cancels the cleanup, for a route that
   * shows again.
   */
  deferCleanup(cleanup: () => void): () => void;
}

/** The scope of the kept route around a component, or null outside one. */
export const KeepAliveContext = createContext<KeepAliveScope | null>(null);
