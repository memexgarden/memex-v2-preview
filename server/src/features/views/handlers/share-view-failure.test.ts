/** A view share that fails or stops after its first write. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { failRequests } from "../../core/tests/failing-request";
import { holdRequests } from "../../core/tests/held-request";
import { createTestBackendServices } from "../../core/tests/test-services";
import { shareView } from "./index";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

async function setup() {
  const owner = await backend.createUser();
  const reader = await backend.createUser();
  const created = await backend.callFunction<{ view: { id: string } }>(
    "create-view",
    {
      as: owner,
      body: {
        title: "Web pages",
        scope: {
          version: 1,
          expression: { type: "contentType", contentType: "web" },
        },
      },
    },
  );
  const viewId = created.body.view.id;
  const reported: unknown[] = [];
  return {
    reader,
    reported,
    share: (
      granteeUserId: string,
      options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
    ) => {
      const services = createTestBackendServices();
      services.backendSentry.captureException = (error) => {
        reported.push(error);
      };
      return shareView(
        { viewId, accessMode: "granted", granteeUserIds: [granteeUserId] },
        {
          ...setupDatabaseDeps({ services, fetch: options.fetch }),
          userId: owner.id,
          isServiceRequest: false,
          request: new Request(backend.stack.apiUrl, {
            signal: options.signal,
          }),
          getApiUrl: () => backend.stack.apiUrl,
        },
      );
    },
    readShares: async () => {
      const { rows } = await backend.db.query(
        `select array_remove(array_agg(g.grantee_user_id), null) as readers
         from public.shared_resources r
         left join public.shared_resource_grants g on g.shared_resource_id = r.id
         where r.view_id = $1 group by r.id`,
        [viewId],
      );
      return rows;
    },
  };
}

it("removes a share whose grants fail", async () => {
  const { share, readShares, reported } = await setup();
  // No user has this ID, so the database refuses the grant.
  await expect(share(crypto.randomUUID())).rejects.toMatchObject({
    code: "23503",
  });
  expect(await readShares()).toEqual([]);
  expect(reported).toEqual([]);
});

it("reports a cleanup that fails and answers with the first error", async () => {
  const { share, readShares, reported } = await setup();
  await expect(
    share(crypto.randomUUID(), {
      fetch: failRequests(
        ({ url, method }) =>
          method === "DELETE" && url.includes("/shared_resources"),
      ),
    }),
  ).rejects.toMatchObject({ code: "23503" });
  expect(await readShares()).toEqual([{ readers: [] }]);
  expect(reported).toMatchObject([{ message: "The database is down" }]);
}, 30_000);

it("a stop after the first write still stores the grants", async () => {
  const { share, readShares, reader } = await setup();
  const grants = holdRequests(
    ({ url, method }) =>
      method === "POST" && url.includes("/shared_resource_grants"),
  );
  const controller = new AbortController();
  const shared = share(reader.id, {
    fetch: grants.fetch,
    signal: controller.signal,
  });
  const ended = expect(shared).rejects.toThrow("Request cancelled");
  await grants.reached;
  controller.abort();
  grants.release();
  await ended;
  expect(await readShares()).toEqual([{ readers: [reader.id] }]);
});
