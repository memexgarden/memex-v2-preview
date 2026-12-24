import { expect, it, onTestFinished } from "vitest";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import type { BackendSentryServiceInterface } from "../../error-handling/types";

/** The inbox of the server with one stored page. */
async function createInbox({ failDelete = false } = {}) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const entityId = crypto.randomUUID();
  // Failures without a user share one list, so each test has its own address.
  const url = `https://en.wikipedia.org/wiki/Sourdough?curid=${entityId}`;
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'web', $2, $3::jsonb)`,
    [entityId, user.id, JSON.stringify({ title: "Sourdough", url })],
  );

  const reports: { error: unknown; context: string }[] = [];
  const backendSentry: BackendSentryServiceInterface = {
    captureException: (error, { context }) => {
      reports.push({ error, context });
    },
    captureExceptionAndFlush: async () => true,
  };
  const { failureInbox } = setupDatabaseDeps({
    services: { ...createTestBackendServices(), backendSentry },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      return failDelete && request.method === "DELETE"
        ? Response.json(
            { message: "The database is not available" },
            { status: 503 },
          )
        : fetch(request);
    },
  }).pageInteractionsRuntimeWorkflow;
  const entries = async () => {
    const { rows } = await backend.db.query(
      `select user_id, content_type, failure_code, failure_message
         from public.user_failed_url_inbox where normalized_url = $1
        order by user_id nulls first`,
      [normalizeUrl(url)],
    );
    return rows;
  };
  return { backend, user, entityId, failureInbox, entries, reports };
}

it.each(["a user", "no user"])(
  "keeps the last failure of an item for %s",
  async (owner) => {
    const { user, entityId, failureInbox, entries } = await createInbox();
    const userId = owner === "a user" ? user.id : null;
    for (const failureMessage of ["First failure", "Last failure"]) {
      await failureInbox.recordAsyncIngestionFailure({
        entityId,
        userId,
        failureCode: "index-content-failed",
        failureMessage,
      });
    }
    expect(await entries()).toEqual([
      {
        user_id: userId,
        content_type: "web",
        failure_code: "index-content-failed",
        failure_message: "Last failure",
      },
    ]);
  },
);

it("clears the failures of the user and of no user, but not of another user", async () => {
  const { backend, user, entityId, failureInbox, entries } =
    await createInbox();
  const other = await backend.createUser();
  for (const userId of [user.id, other.id, null]) {
    await failureInbox.recordAsyncIngestionFailure({
      entityId,
      userId,
      failureMessage: "Failure",
    });
  }
  await failureInbox.clearAsyncIngestionFailure({ entityId });
  expect(await entries()).toHaveLength(2);
  await failureInbox.clearAsyncIngestionFailure({ entityId, userId: user.id });
  expect(await entries()).toMatchObject([{ user_id: other.id }]);
});

it("reports a clear that fails one time and does not fail the finished save", async () => {
  const { entityId, failureInbox, entries, reports } = await createInbox({
    failDelete: true,
  });
  await failureInbox.recordAsyncIngestionFailure({
    entityId,
    failureMessage: "Failure",
  });
  await failureInbox.clearAsyncIngestionFailure({ entityId });
  expect(reports).toMatchObject([
    {
      error: { message: "The database is not available" },
      context: "failure-inbox:clear",
    },
  ]);
  expect(await entries()).toHaveLength(1);
});
