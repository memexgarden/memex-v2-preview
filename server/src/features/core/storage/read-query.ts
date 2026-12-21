// Projects can replace the database and its Storage types. Infer the strategy
// from the caller so this shared file needs no database package.
export function readQueryOptions<Strategy extends string>(
  deps: { readQueryAbortStrategy?: Strategy | undefined },
  signal: AbortSignal,
) {
  return {
    signal,
    inflightQueryAbortStrategy: deps.readQueryAbortStrategy ?? "ignore query",
  } as const;
}
