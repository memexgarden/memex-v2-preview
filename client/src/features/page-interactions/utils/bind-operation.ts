import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { OperationContext } from "./operation-context";

/**
 * Gives an operation function its context, so that a Logic can expose the
 * operation under the name and parameters that its remote interface has.
 *
 * The result is a regular function, not an arrow function: an RPC call runs
 * it with a receiver that carries that call's `rpcContext`. The function reads
 * the calling tab and call signal from that receiver when the call starts, and
 * never writes to the shared Logic, so concurrent calls from different tabs
 * stay apart.
 */
export function bindOperation<
  Context extends OperationContext,
  Args extends unknown[],
  Result,
>(
  context: Omit<Context, "getCallingTabId" | "withRpcReadSignal">,
  operation: (context: Context, ...args: Args) => Result,
): (...args: Args) => Result {
  return function (this: unknown, ...args: Args): Result {
    const receiver = this as
      | { rpcContext?: { callingTabId?: number; signal?: AbortSignal } }
      | null
      | undefined;
    const callingTabId = receiver?.rpcContext?.callingTabId;
    const rpcContextSignal = receiver?.rpcContext?.signal;
    const withRpcReadSignal = async <T>(
      read: (signal: AbortSignal) => Promise<T>,
    ): Promise<T> => {
      const runSignal = context.getRunSignal();
      if (!rpcContextSignal) {
        return read(runSignal);
      }
      const lifetime = new AbortController();
      try {
        return await read(
          combineSignals(runSignal, rpcContextSignal, lifetime.signal),
        );
      } finally {
        lifetime.abort();
      }
    };
    return operation(
      {
        ...context,
        getCallingTabId: () => callingTabId,
        withRpcReadSignal,
      } as Context,
      ...args,
    );
  };
}
