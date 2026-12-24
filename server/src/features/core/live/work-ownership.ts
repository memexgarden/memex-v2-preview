import type { BackendSentryServiceInterface } from "../../error-handling/types";
import {
  PostgresWorkOwnershipService,
  type WorkOwnershipClient,
} from "../services/postgres-work-ownership-service";
import type { WorkOwnershipServiceInterface } from "../services/types";
import { getEnv } from "../utils/env";

// Bundles in the same process share one session, so its locks count as one owner.
const slot = Symbol.for("memex.workOwnership");
const shared = globalThis as typeof globalThis & {
  [slot]?: WorkOwnershipServiceInterface;
};

async function createClient(): Promise<WorkOwnershipClient> {
  const connectionString =
    getEnv("MEMEX_DIRECT_DATABASE_URL") ||
    getEnv("BACKGROUND_WORKER_DATABASE_URL");
  if (!connectionString)
    throw new Error("Work ownership needs a direct database URL");
  // A literal lazy import lets the Railway packager include the driver.
  const { Client } = await import("pg");
  return new Client({
    connectionString,
    application_name: "memex-work-ownership",
  });
}

export function getSharedWorkOwnershipService(
  sentry: BackendSentryServiceInterface,
): WorkOwnershipServiceInterface {
  return (shared[slot] ??= new PostgresWorkOwnershipService({
    createClient,
    onError: (error) => {
      sentry.captureException(error, { context: "work-ownership" });
    },
  }));
}
