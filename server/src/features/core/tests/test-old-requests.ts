import { randomUUID } from "node:crypto";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { Client } from "pg";
import { onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { ContentProcessingRequestRow } from "../../content-processing/types";
import { setupDatabaseDeps } from "../live/setup-deps";
import { PostgresWorkOwnershipService } from "../services/postgres-work-ownership-service";
import type { TestBackend } from "./api";
import { describeRequest } from "./stop-point";
import { createTestBackendServices } from "./test-services";

export const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

/**
 * Processing requests of a test, on the real database and with the real locks.
 * Other tests have requests in the same table, so a test must give the listing
 * of a recovery through `own`.
 */
export async function setUpOldRequests(backend: TestBackend) {
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const ids = new Set<string>();
  let beforeRequest = async (_request: string) => {};

  const createOwnership = () =>
    new PostgresWorkOwnershipService({
      createClient: async () =>
        new Client({ connectionString: backend.stack.databaseUrl }),
      onError: (error) => {
        throw error;
      },
      // At 0 the session can close while the unlock of another item still runs.
      idleCloseMs: 1_000,
    });
  const reported: string[] = [];
  const services = createTestBackendServices();
  const deps = {
    ...setupDatabaseDeps({
      services: {
        ...services,
        logger: new MemoryLoggerService(),
        workOwnership: createOwnership(),
        backendSentry: Object.assign(Object.create(services.backendSentry), {
          captureException: (error: Error) => reported.push(error.message),
        }),
      },
      fetch: async (input, init) => {
        await beforeRequest(describeRequest(input, init));
        return fetch(input, init);
      },
    }),
    userId: null,
    request: new Request(backend.stack.apiUrl),
    getApiUrl: () => backend.stack.apiUrl,
  };

  const adopt = (id: string) => {
    ids.add(id);
    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.content_processing_requests where id = $1",
        [id],
      );
    });
  };

  return {
    user,
    deps,
    reported,
    otherProcess: createOwnership(),
    own: <T>(rows: T[], idOf: (row: T) => string) =>
      rows.filter((row) => ids.has(idOf(row))),
    /** Counts a request that the code under test made as one of this test. */
    adopt,
    /** Runs before each request of the recovery to the database. */
    onRequest(action: (request: string) => Promise<void>) {
      beforeRequest = action;
    },
    async addRequest(values: Partial<ContentProcessingRequestRow>) {
      const id = randomUUID();
      const row: Record<string, unknown> = {
        id,
        user_id: user.id,
        // Pages of Wikipedia. The number gives each request its own address.
        original_payload: {
          data: {
            id,
            type: "web",
            url: `https://en.wikipedia.org/wiki/Sourdough?curid=${id}`,
          },
        },
        ...values,
      };
      const columns = Object.keys(row);
      await backend.db.query(
        `insert into public.content_processing_requests (${columns.join(",")})
         values (${columns.map((_, index) => `$${index + 1}`).join(",")})`,
        columns.map((column) => row[column]),
      );
      adopt(id);
      return id;
    },
    async read(id: string) {
      const { rows } = await backend.db.query<ContentProcessingRequestRow>(
        "select * from public.content_processing_requests where id = $1",
        [id],
      );
      return rows[0]!;
    },
  };
}
