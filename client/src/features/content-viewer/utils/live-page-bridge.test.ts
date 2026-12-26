import { expect, it, vi } from "vitest";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type {
  MobileSidebarPageBridgeDependencies,
  ResolvedMobileSidebarPageScope,
} from "@/features/mobile-sidebar-page/types";
import { withDemoOverrides } from "@/features/demo-mode/utils/preview-modules";
import { MobileSidebarPageBridge } from "@/features/mobile-sidebar-page/utils/page-bridge/mobile-sidebar-page-bridge";
import * as pageScope from "@/features/mobile-sidebar-page/utils/page-bridge/page-scope";
import { ViewerLivePageBridge } from "./live-page-bridge";

const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";

/** The viewer of an unsaved page whose frame has just saved the page. */
async function openSavedPage({ demo = false } = {}) {
  const app = await setupSharedReadApp();
  const { globalLogic, sql, firstUser } = app;
  const { pageInteractions } = app.bgModules;
  // The landing demo wraps the RPC client, so its modules are not callable.
  const bgModules = demo
    ? withDemoOverrides(app.bgModules, {
        pageInteractions: withDemoOverrides(pageInteractions, {}),
      })
    : app.bgModules;
  const { externalId } = pageScope.getPageIdentity(PAGE_URL)!;
  const metadata = { url: PAGE_URL, normalized_url: normalizeUrl(PAGE_URL) };
  const { rows } = await sql.query<{ id: string }>(
    `insert into public.content_entities (user_id, type, external_id, metadata)
     values ($1, 'web', $2, $3::jsonb)
     on conflict do nothing returning id`,
    [firstUser.id, externalId, JSON.stringify({ title: "Memex", ...metadata })],
  );
  const savedId =
    rows[0]?.id ??
    (
      await sql.query<{ id: string }>(
        "select id from public.content_entities where external_id = $1",
        [externalId],
      )
    ).rows[0].id;
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [firstUser.id, savedId],
  );

  const unsavedPage = {
    id: crypto.randomUUID(),
    type: "web",
    title: "Memex",
    url: PAGE_URL,
    unsaved: true,
  } as unknown as ContentEntity;
  globalLogic.addContentEntitiesToCache([unsavedPage]);
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  let deps!: MobileSidebarPageBridgeDependencies;
  const bridge = new ViewerLivePageBridge({
    iframe,
    frameId: "frame-1",
    context: { bgModules, globalLogic, events: globalLogic.events },
    pageBridgeRuntime: {
      ...pageScope,
      createBridge: (bridgeDeps) => {
        deps = bridgeDeps;
        return new MobileSidebarPageBridge(bridgeDeps);
      },
    },
    page: { entity: unsavedPage, sourceUrl: PAGE_URL, title: "Memex" },
  });
  const scope = deps.scope.getScope() as ResolvedMobileSidebarPageScope;
  return {
    app,
    bridge,
    scope,
    savedId,
    reportPageSaved: () => deps.scope.onPageSaveSettled(scope),
    cachedPage: () => globalLogic.state.contentEntities[savedId],
  };
}

it.each([
  ["web app", false],
  ["landing demo", true],
])(
  "shows the saved page after the frame saved it in the %s",
  async (_, demo) => {
    const { reportPageSaved, cachedPage, scope, savedId, bridge } =
      await openSavedPage({ demo });

    reportPageSaved();

    await vi.waitFor(() => expect(scope.pageId).toBe(savedId), 10_000);
    expect(cachedPage()).toMatchObject({ id: savedId, unsaved: false });
    bridge.destroy();
  },
  30_000,
);

it("ignores the saved page after the viewer closes", async () => {
  const { app, reportPageSaved, cachedPage, bridge } = await openSavedPage();
  const read = app.holdNext("user_content_entities");
  reportPageSaved();
  await read.reached;

  bridge.destroy();
  read.release();
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(cachedPage()).toBeUndefined();
}, 30_000);

it("does not show the saved page to the next account", async () => {
  const { app, reportPageSaved, cachedPage, scope, savedId, bridge } =
    await openSavedPage();
  const pageId = scope.pageId;
  const read = app.holdNext("user_content_entities");
  reportPageSaved();
  await read.reached;

  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  read.release();
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(cachedPage()).toBeUndefined();
  expect(scope.pageId).toBe(pageId);
  expect(savedId).not.toBe(pageId);
  bridge.destroy();
}, 30_000);
