import { createClient } from "@supabase/supabase-js";
import { onTestFinished } from "vitest";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type {
  BackendDatabase,
  BackendDatabaseClient,
} from "../../core/database/database";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import {
  createBackendWorkflows,
  createConfiguredBackendStorage,
} from "../../core/live/workflows";
import type { TestBackend } from "../../core/tests/api";
import { createDataClient } from "../../core/tests/index";
import { createCaller } from "../../core/tests/leaving-caller";
import {
  createTestBackendServices,
  type TestBackendServiceOverrides,
} from "../../core/tests/test-services";

/** Sends a query to the real database, before or after another step. */
export type QueryStep = (
  query: string,
  send: () => Promise<Response>,
  request: Request,
) => Promise<Response>;

function createSteppedDatabase(
  { stack }: Pick<TestBackend, "stack">,
  step: QueryStep,
): BackendDatabaseClient {
  const gateway = withMemexApiRequests(fetch, [stack.baseUrl]);
  return createClient<BackendDatabase>(stack.baseUrl, stack.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const request = new Request(input, init);
        const table = new URL(request.url).pathname.split("/").at(-1);
        return step(
          `${request.method} ${table}`,
          () => gateway(input, init),
          request,
        );
      },
    },
  });
}

/** A real guest account, which has no email address. */
export async function createGuest({
  stack,
  serviceClient,
}: Pick<TestBackend, "stack" | "serviceClient">) {
  const { data, error } = await createDataClient(stack, {
    key: stack.publishableKey,
  }).auth.signInAnonymously();
  if (error || !data.user) {
    throw new Error("The guest sign-in failed", { cause: error });
  }
  const { id } = data.user;
  onTestFinished(async () => {
    await serviceClient.auth.admin.deleteUser(id);
  });
  return { id };
}

/** Calls the real sharing handlers as one user over the real database. */
export function createSharingCaller({
  backend,
  userId,
  step,
  signal,
  overrides,
  reported,
}: {
  backend: TestBackend;
  userId: string | null;
  step?: QueryStep;
  /** Aborts when the request ends. */
  signal?: AbortSignal;
  overrides?: TestBackendServiceOverrides;
  /** Receives each error that the backend reports. */
  reported?: unknown[];
}) {
  pointBackendCodeAtNamespace(backend);
  Object.assign(process.env, {
    MEMEX_AUTH_KEY: backend.stack.serviceRoleKey,
    MEMEX_ANON_KEY: backend.stack.publishableKey,
  });
  return createCaller({
    backend,
    userId,
    buildDeps: (callerDb) => {
      const db = step ? createSteppedDatabase(backend, step) : callerDb;
      const services = createTestBackendServices({ db, overrides });
      if (reported) {
        services.backendSentry.captureException = (error) => {
          reported.push(error);
        };
      }
      const storage = createConfiguredBackendStorage({
        initDb: () => {
          throw new Error("No direct database access");
        },
        db,
        ...createObjectStorageAccess({ logger: services.logger }),
        getServerTimestamp: Date.now,
      });
      return {
        ...(signal
          ? {
              request: new Request(backend.stack.baseUrl, {
                method: "POST",
                signal,
              }),
            }
          : {}),
        db,
        storage,
        services,
        ...createBackendWorkflows({
          db,
          storage,
          services,
          getServerTimestamp: Date.now,
        }),
      };
    },
  });
}

/**
 * Holds the answers of a query until `count` callers have one, so that all of
 * them read the same rows. Later queries pass.
 */
export function meetAfter(heldQuery: string, count: number): QueryStep {
  const everyone = Promise.withResolvers<void>();
  let arrived = 0;
  return async (query, send) => {
    const answer = await send();
    if (query === heldQuery) {
      arrived += 1;
      if (arrived === count) everyone.resolve();
      await everyone.promise;
    }
    return answer;
  };
}

/** The answer of PostgREST to a query that took too long. */
export const statementTimeout = () =>
  Response.json(
    {
      code: "57014",
      details: null,
      hint: null,
      message: "canceling statement due to statement timeout",
    },
    { status: 500 },
  );
