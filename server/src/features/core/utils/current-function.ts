import type { AsyncLocalStorage } from "node:async_hooks";

/**
 * Where the functions server keeps the name of the running function. The
 * server and the functions are separate bundles in one process.
 */
export const CURRENT_FUNCTION_SYMBOL = Symbol.for(
  "memex.functions.currentFunction",
);

/** The cloud function whose request or background work runs now. */
export function getCurrentFunction(): string | undefined {
  const names = Reflect.get(globalThis, CURRENT_FUNCTION_SYMBOL) as
    Pick<AsyncLocalStorage<string>, "getStore"> | undefined;
  return names?.getStore();
}
