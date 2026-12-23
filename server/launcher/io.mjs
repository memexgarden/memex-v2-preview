import { Effect } from "effect";

// Keep Node errors intact. Callers use codes such as ENOENT and EADDRINUSE.
export function io(operation) {
  return Effect.tryPromise({ try: operation, catch: (error) => error });
}
