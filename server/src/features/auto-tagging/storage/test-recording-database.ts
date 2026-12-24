import type { BackendDatabaseClient } from "../../core/database/database";

/** One query: its table or function, then each call of the query builder. */
export interface RecordedQuery {
  source: string;
  calls: Array<{ method: string; args: unknown[] }>;
}

type Answer = (query: RecordedQuery) => unknown;

function formatArgument(argument: unknown): string {
  return typeof argument === "string" ? argument : JSON.stringify(argument);
}

/** `table | select(id) | eq(user_id, u1)`, without the signal of a read. */
function formatQuery(query: RecordedQuery): string {
  return [
    query.source,
    ...query.calls
      .filter(({ method }) => method !== "abortSignal")
      .map(
        ({ method, args }) =>
          `${method}(${args.map(formatArgument).join(", ")})`,
      ),
  ].join(" | ");
}

/** The arguments of the first call of a method, such as `range`. */
export function callArgs(query: RecordedQuery, method: string): unknown[] {
  return query.calls.find((call) => call.method === method)?.args ?? [];
}

/**
 * A database client that records each query and answers it from `answers`, by
 * table name, or `rpc:<name>` for a function. An answer that is an Error comes
 * back as the error of the query, as the real client does.
 */
export function createRecordingDatabase(
  answers: Record<string, unknown[] | Answer | Error> = {},
) {
  const queries: RecordedQuery[] = [];

  const run = (query: RecordedQuery) => {
    queries.push(query);
    const entry = answers[query.source];
    const answer = typeof entry === "function" ? entry(query) : (entry ?? []);
    if (answer instanceof Error) return { data: null, error: answer };
    const single = query.calls.some(({ method }) => method === "maybeSingle");
    return {
      data: single && Array.isArray(answer) ? (answer.at(0) ?? null) : answer,
      error: null,
    };
  };

  const builder = (query: RecordedQuery): object =>
    new Proxy(
      {},
      {
        get(_target, property) {
          if (property === "then") {
            // A query runs each time that it is awaited.
            return (
              resolve: (value: unknown) => void,
              reject: (error: unknown) => void,
            ) => Promise.resolve(run(query)).then(resolve, reject);
          }
          return (...args: unknown[]) =>
            builder({
              ...query,
              calls: [...query.calls, { method: String(property), args }],
            });
        },
      },
    );

  return {
    db: {
      from: (table: string) => builder({ source: table, calls: [] }),
      rpc: (name: string, args: unknown) =>
        builder({
          source: `rpc:${name}`,
          calls: [{ method: "args", args: [args] }],
        }),
    } as unknown as BackendDatabaseClient,
    /** Removes and gives the queries since the last call. */
    takeQueries: () => queries.splice(0).map(formatQuery),
  };
}

/** 1000 rows for the first page and `rest` rows for the second page. */
export function pages(rest: number, row: (index: number) => unknown) {
  return (query: RecordedQuery) => {
    const from = Number(callArgs(query, "range")[0]);
    return Array.from({ length: from === 0 ? 1000 : rest }, (_, index) =>
      row(from + index),
    );
  };
}
