import { expect, it, onTestFinished } from "vitest";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { createViewsWorkflow } from "../../core/live/create-views-workflow";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { createTestBackendServices } from "../../core/tests/test-services";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { SharingStorage } from "../../sharing/storage/sharing-storage";
import { ViewReadAccessLogic } from "../logic/view-read-access-logic";
import { ViewsStorage } from "../storage/views-storage";
import {
  addContentToView,
  addContentToViewOptions,
  getView,
  getViewOptions,
  joinView,
  joinViewOptions,
  listViews,
  listViewsOptions,
} from "./index";

/** A view that its owner shares with a link that lets a guest add content. */
async function createSharedView() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const guest = await backend.createUser();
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
  expect(created.status).toBe(200);
  const viewId = created.body.view.id;
  const shared = await backend.callFunction<{ publicToken: string }>(
    "share-view",
    { as: owner, body: { viewId, accessMode: "public_link_contribute" } },
  );
  expect(shared.status).toBe(200);
  const token = shared.body.publicToken;

  const open = (userId: string | null) =>
    createCaller({
      backend,
      userId,
      buildDeps: (db) => {
        const services = createTestBackendServices({ db });
        const storage = {
          views: new ViewsStorage({ db }),
          sharing: new SharingStorage({ db }),
          user: new UsersStorage({ storage: db }),
        } as never;
        return {
          viewsWorkflow: createViewsWorkflow({
            db,
            storage,
            services,
            viewReadAccess: new ViewReadAccessLogic({
              storage,
              getInvalidationListener: () => ({ isHealthy: () => false }),
            }),
            resolveViewExpressionContentEntityIds: async () => [],
          }),
        };
      },
    });
  const grantsOf = async (userId: string) => {
    const { rows } = await backend.db.query(
      `select g.role from public.shared_resource_grants g
         join public.shared_resources r on r.id = g.shared_resource_id
        where r.view_id = $1 and g.grantee_user_id = $2`,
      [viewId, userId],
    );
    return rows;
  };
  return { backend, owner, guest, viewId, token, open, grantsOf };
}

type SharedView = Awaited<ReturnType<typeof createSharedView>>;
type Caller = ReturnType<SharedView["open"]>;

const reads: {
  name: string;
  reader: "owner" | "anonymous";
  run: (caller: Caller, view: SharedView) => Promise<unknown>;
  expected: (view: SharedView) => object;
}[] = [
  {
    name: "a view by its ID",
    reader: "owner",
    run: ({ call }, { viewId }) => call(getView, { viewId }, getViewOptions),
    expected: ({ viewId, owner }) => ({
      view: { id: viewId },
      accessRole: "owner",
      creator: { userId: owner.id },
    }),
  },
  {
    name: "a view by its link",
    reader: "anonymous",
    run: ({ call }, { token }) => call(getView, { token }, getViewOptions),
    expected: ({ viewId, owner }) => ({
      view: { id: viewId },
      accessRole: "writer",
      canJoinAsCollaborator: true,
      creator: { userId: owner.id },
    }),
  },
];

it.each(reads)(
  "stops the read of $name when the caller leaves, and answers a caller that stays",
  async ({ reader, run, expected }) => {
    const view = await createSharedView();
    const userId = reader === "owner" ? view.owner.id : null;

    const leaving = view.open(userId);
    const left = await leaving.leaveDuringFirstAnswer(() => run(leaving, view));
    expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
    expect(left.querySignal.aborted).toBe(true);
    left.release();

    // A complete run takes longer than the rest of the released one.
    const staying = view.open(userId);
    expect(await run(staying, view)).toMatchObject(expected(view));
    expect(staying.queries.length).toBeGreaterThan(1);
    expect(leaving.queries).toHaveLength(1);
  },
);

it("stops the view list when the caller leaves, and lists owned and joined views", async () => {
  const view = await createSharedView();
  const leaving = view.open(view.owner.id);
  const left = await leaving.leaveDuringFirstAnswer(() =>
    leaving.call(listViews, {}, listViewsOptions),
  );
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  expect(left.querySignal.aborted).toBe(true);
  left.release();

  const guest = view.open(view.guest.id);
  await guest.call(
    joinView,
    { token: view.token, role: "writer" },
    joinViewOptions,
  );
  expect(await guest.call(listViews, {}, listViewsOptions)).toMatchObject({
    views: [
      {
        id: view.viewId,
        accessRole: "writer",
        access: { ownerUserId: view.owner.id, writeUserIds: [view.guest.id] },
        sharing: { publicToken: undefined },
      },
    ],
  });
  const owner = view.open(view.owner.id);
  expect(await owner.call(listViews, {}, listViewsOptions)).toMatchObject({
    views: [
      {
        id: view.viewId,
        accessRole: "owner",
        sharing: {
          publicToken: view.token,
          grants: [{ userId: view.guest.id, role: "writer" }],
        },
      },
    ],
  });
  // The two parallel lists start together. No later step starts.
  expect(leaving.queries).toHaveLength(2);
});

it("creates no grant for a guest who only reads the link, and refuses a guest without one", async () => {
  const view = await createSharedView();
  const guest = view.open(view.guest.id);
  await guest.call(getView, { token: view.token }, getViewOptions);
  expect(await view.grantsOf(view.guest.id)).toEqual([]);
  await expect(
    guest.call(getView, { viewId: view.viewId }, getViewOptions),
  ).rejects.toThrow("View access not granted");
});

it.each(["join", "add content"])(
  "stores the grant of a guest who leaves during %s",
  async (action) => {
    const view = await createSharedView();
    const guest = view.open(view.guest.id);
    const left = await guest.leaveDuringFirstAnswer(() =>
      action === "join"
        ? guest.call(
            joinView,
            { token: view.token, role: "writer" },
            joinViewOptions,
          )
        : guest.call(
            addContentToView,
            // The view has no tags, so the add fails after it made the grant.
            {
              token: view.token,
              contentEntityId: crypto.randomUUID(),
              tagIds: [],
            },
            addContentToViewOptions,
          ),
    );
    expect(left.querySignal.aborted).toBe(false);
    left.release();

    const rows = await view.backend.waitFor(
      async () => {
        const grants = await view.grantsOf(view.guest.id);
        return grants.length ? grants : null;
      },
      { description: "grant after the guest left" },
    );
    expect(rows).toEqual([{ role: "writer" }]);
  },
);
