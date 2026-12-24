import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";

/** One finished query or RPC call, as the database receives it. */
export interface DatabaseCall {
  target: string;
  steps: unknown[][];
}

export interface DatabaseAnswer {
  data?: unknown;
  error?: unknown;
}

/**
 * A database client that records each awaited query. Like the real client, a
 * query runs once, when the code awaits it. `answer` gets the finished call.
 */
export function createUsersDatabase(
  answer: (
    call: DatabaseCall,
  ) => DatabaseAnswer | undefined | Promise<DatabaseAnswer>,
  { hasRpc = true } = {},
) {
  const calls: DatabaseCall[] = [];
  const run = async (call: DatabaseCall) => {
    calls.push(call);
    return { data: null, error: null, ...(await answer(call)) };
  };
  const query = (call: DatabaseCall): unknown =>
    new Proxy(
      {},
      {
        get(_target, method) {
          if (method === "then") {
            const result = run(call);
            return result.then.bind(result);
          }
          // The signal is not a part of the query.
          if (method === "abortSignal") return () => query(call);
          return (...args: unknown[]) =>
            query({
              ...call,
              // A later change of a row object must not change the record.
              steps: [...call.steps, structuredClone([method, ...args])],
            });
        },
      },
    );
  const storage = {
    from: (table: string) => query({ target: table, steps: [] }),
    ...(hasRpc
      ? {
          rpc: (name: string, args: unknown) =>
            query({ target: name, steps: [["rpc", args]] }),
        }
      : {}),
  };

  return { storage: storage as unknown as CommonDataClient, calls };
}

/** The name and the first argument of the write or read step of a call. */
export const operationOf = ({ target, steps }: DatabaseCall) =>
  `${String(steps[0]?.[0])} ${target}`;

export const writtenRow = (call: DatabaseCall | undefined) =>
  call?.steps[0]?.[1] as Record<string, unknown>;
