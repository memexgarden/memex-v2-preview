import { createServer } from "node:http";
import { Client } from "pg";
import { expect, it, onTestFinished } from "vitest";
import { createXHistoryImportRunner } from "../../background-workers/workers/runners/x-history-import";
import { createGate } from "../../background-workers/workers/test-background-workers-runtime";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import {
  createXSyncWorkflow,
  getLiveXSyncConfig,
} from "../../core/live/x-workflows";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { manageXSync } from "../handlers/index";
import {
  createXSyncWorld,
  post,
  postPage,
  setupXSyncTests,
} from "../utils/test-x-sync-world";

setupXSyncTests(createTestBackend);

it("saves the queued bookmark after the caller disconnects during worker dispatch", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    connection: { auth_mode: "own_keys" },
    answers: { "services.xSync.listBookmarks": postPage(post("saved")) },
  });
  const context = setupDatabaseDeps({ services: createTestBackendServices() });
  const errors: unknown[] = [];
  const runner = createXHistoryImportRunner({
    createDependencies: () => ({
      logic: {
        listUnfinishedImportUserIds: () =>
          world.syncLogic.listUnfinishedImportUserIds(),
        runImport: (input) => world.syncLogic.runImport(input, world.save),
      },
      workOwnership: new PostgresWorkOwnershipService({
        createClient: async () =>
          new Client({ connectionString: world.databaseUrl }),
        onError: (error) => void errors.push(error),
        idleCloseMs: 0,
      }),
      sentry: context.services.backendSentry,
    }),
  });
  const accepted = createGate();
  const resume = createGate();
  const server = createServer(async (request, response) => {
    if (request.url !== "/run/x-history-import" || request.method !== "POST") {
      response.writeHead(404).end();
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    accepted.open();
    await resume.opened;
    try {
      const result = await runner.run(JSON.parse(body));
      response.end(JSON.stringify(result));
    } catch (error) {
      errors.push(error);
      response.writeHead(400).end(String(error));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(async () => {
    resume.open();
    server.close();
    await runner.stop();
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Expected TCP listener");
  const serviceUrl = "http://127.0.0.1:" + address.port;
  const caller = new AbortController();
  const started = manageXSync(
    { action: "start-import", feeds: ["bookmark"] },
    {
      ...context,
      xSyncWorkflow: createXSyncWorkflow({
        ...getLiveXSyncConfig(),
        importRunner: { serviceUrl, authToken: "" },
      }),
      request: new Request(serviceUrl + "/manage-x-sync", {
        signal: caller.signal,
      }),
      userId: world.userId,
      getApiUrl: () => serviceUrl,
    },
  );
  await Promise.race([accepted.opened, started]);
  caller.abort();
  const queued = await world.connection();
  resume.open();
  await started;
  expect(queued?.import_state).toEqual({
    bookmark: { status: "queued", processedCount: 0 },
  });
  expect(errors).toEqual([]);
  expect((await world.connection())?.import_state).toEqual({
    bookmark: { status: "completed", processedCount: 1 },
  });
  expect(await world.library()).toEqual(["saved bookmark"]);
}, 30000);
