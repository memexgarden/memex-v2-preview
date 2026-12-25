import { createClient } from "@supabase/supabase-js";
import { onTestFinished } from "vitest";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type {
  BackendDatabase,
  BackendDatabaseClient,
} from "../database/database";
import {
  runFunctionHandler,
  type FunctionHandlerReturn,
} from "../handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../handlers/types";
import type { TestBackend } from "./api";

/**
 * One caller of real handlers over the real database. The caller can leave
 * while the database answer to its first query is on the way.
 */
export function createCaller({
  backend,
  userId,
  buildDeps,
}: {
  backend: Pick<TestBackend, "stack">;
  userId: string | null;
  buildDeps: (db: BackendDatabaseClient) => object;
}) {
  const { baseUrl, serviceRoleKey } = backend.stack;
  const controller = new AbortController();
  const queries: string[] = [];
  const held = Promise.withResolvers<Request>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());
  const gateway = withMemexApiRequests(fetch, [baseUrl]);
  let isHeld: ((path: string) => boolean) | null = null;
  const db = createClient<BackendDatabase>(baseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        // As in fetch, a query with an aborted signal is not sent.
        request.signal.throwIfAborted();
        const { pathname } = new URL(request.url);
        queries.push(`${request.method} ${pathname}`);
        if (!isHeld?.(pathname)) return gateway(input, init);
        isHeld = null;
        // The answer still arrives when the transport ignores the abort.
        const response = await gateway(input, { ...init, signal: null });
        held.resolve(request);
        await release.promise;
        return response;
      },
    },
  });
  const deps = {
    db,
    userId,
    request: new Request(baseUrl, {
      method: "POST",
      signal: controller.signal,
    }),
    ...buildDeps(db),
  } as unknown as FunctionHandlerDeps;

  const call = <Input, Output>(
    handler: (
      input: Input,
      deps: FunctionHandlerDeps,
    ) => FunctionHandlerReturn<Output>,
    input: Input,
    options: FunctionHandlerOptions,
  ) => runFunctionHandler({ handler, input, deps, options });

  /** Runs `operation` and leaves before the first database answer, or the one of `table`, arrives. */
  const leaveDuringFirstAnswer = async (
    operation: () => Promise<unknown>,
    table?: string,
  ) => {
    isHeld = (path) => !table || path === `/rest/v1/${table}`;
    const outcome = operation().then(
      () => "answered",
      (error: unknown) => error,
    );
    const { signal } = await held.promise;
    controller.abort();
    return { outcome, querySignal: signal, release: () => release.resolve() };
  };

  return { queries, call, leaveDuringFirstAnswer };
}
